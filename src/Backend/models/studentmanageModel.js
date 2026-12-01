'use strict';

/**
 * StudentManageModel: data access for student records.
 * ...
 */

const bcrypt = require('bcrypt');
const db = require('../config/db');
const HttpError = require('../../utils/httpError');
const { withTransaction } = require('../../utils/transaction');

const BCRYPT_ROUNDS = 10;
const YEAR_LEVELS = ['1', '2', '3', '4', '5'];

// ---------------------------------------------------------------------------
// Input helpers
// ---------------------------------------------------------------------------

const hasKey = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isBlank = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/**
 * First non-blank value among the aliases.
 */
function pick(data, ...aliases) {
  let sent = false;
  for (const alias of aliases) {
    if (!hasKey(data, alias)) continue;
    sent = true;
    if (!isBlank(data[alias])) {
      const value = data[alias];
      return typeof value === 'string' ? value.trim() : value;
    }
  }
  return sent ? null : undefined;
}

// ---------------------------------------------------------------------------
// Sanitizers (Model-level gate)
// ---------------------------------------------------------------------------

const NAME_RE = /^[\p{L}\s.'-]*$/u; // Unicode letters, spaces, dots, apostrophes, hyphens
const ADDRESS_RE = /^[a-zA-Z0-9\s.,#-]*$/;
const NUMERIC_RE = /^\d*\.?\d*$/;

const cleanName = (label) => (value) => {
  if (value === null || value === undefined) return value;
  const s = String(value);
  if (!NAME_RE.test(s)) {
    return s.replace(/[^\p{L}\s.'-]/gu, '').replace(/\s{2,}/g, ' ');
  }
  return s.trim();
};

const cleanAddress = (label) => (value) => {
  if (value === null || value === undefined) return value;
  const s = String(value);
  if (!ADDRESS_RE.test(s)) {
    return s.replace(/[^a-zA-Z0-9\s.,#-]/g, '');
  }
  return s.trim();
};

const cleanMobile = (label) => (value) => {
  if (value === null || value === undefined) return value;
  return String(value).replace(/\D/g, '').slice(0, 11);
};

const cleanLandline = (value) => {
  if (value === null || value === undefined) return value;
  return String(value).replace(/[^0-9+\-\s()]/g, '');
};

const cleanNumeric = (label) => (value) => {
  if (value === null || value === undefined) return value;
  return String(value).replace(/[^0-9.]/g, '');
};

const cleanUsername = (value) => {
  if (value === null || value === undefined) return value;
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '');
};

const parseDecimal = (label) => (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new HttpError(400, `${label} must be a number.`);
  return n;
};

const parseWholeNumber = (label) => (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `${label} must be a whole number.`);
  return n;
};

function parseBoolean(value, label) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  throw new HttpError(400, `${label} must be true or false.`);
}

function parseYearLevel(value) {
  if (value === undefined || value === null) return null;
  const level = String(value);
  if (!YEAR_LEVELS.includes(level)) {
    throw new HttpError(400, `Year level must be one of: ${YEAR_LEVELS.join(', ')}.`);
  }
  return level;
}

/**
 * Read a table of [column, aliases, parser?, options?] into { column: value }.
 */
function readFields(data, fields) {
  const out = {};
  for (const [column, aliases, parse, options] of fields) {
    const value = pick(data, ...aliases);
    if (value === undefined) continue;
    if (value === null) {
      if (!options?.notNull) out[column] = null;
      continue;
    }
    out[column] = parse ? parse(value) : value;
  }
  return out;
}

const hasContent = (values) => Object.values(values).some((v) => v !== null && v !== undefined);

// ---------------------------------------------------------------------------
// Field tables: canonical column <- accepted request keys
// ---------------------------------------------------------------------------

const PII_FIELDS = [
  ['first_name', ['first_name', 'firstName'], cleanName('First name'), { notNull: true }],
  ['last_name', ['last_name', 'lastName'], cleanName('Last name'), { notNull: true }],
  ['middle_name', ['middle_name', 'middleName'], cleanName('Middle name')],
  ['suffix', ['suffix'], cleanName('Suffix')],
  ['sex', ['sex']],
  ['birth_place', ['birth_place', 'place_of_birth', 'placeOfBirth'], cleanName('Place of birth')],
  ['personal_email', ['personal_email', 'email']],
  ['mobile_no', ['mobile_no', 'phoneNumber'], cleanMobile('Mobile number')],
  ['landline', ['landline'], cleanLandline],
  ['religion', ['religion'], cleanName('Religion')],
  ['nationality', ['nationality'], cleanName('Nationality')],
  ['civil_status', ['civil_status', 'civilStatus']],
  ['height', ['height'], (v) => parseDecimal('Height')(cleanNumeric('Height')(v))],
  ['weight', ['weight'], (v) => parseDecimal('Weight')(cleanNumeric('Weight')(v))],
  ['language_dialects', ['language_dialect', 'language_dialects', 'language']],
  ['visual_problems', ['visual_problems', 'visualProblems']],
];

const ADDRESS_FIELDS = {
  Present: [
    ['house_no', ['present_houseno', 'perm_house_no', 'permHouseNo', 'house_no'], cleanAddress('House no.')],
    ['street', ['present_street', 'perm_street', 'permStreet', 'street'], cleanAddress('Street')],
    ['barangay', ['present_sbdvsn_brgy', 'perm_barangay', 'permBarangay', 'barangay'], cleanAddress('Barangay')],
    ['city_municipality', ['present_city_mncplty', 'perm_city', 'permCity', 'city_municipality'], cleanAddress('City')],
    ['province', ['perm_province', 'permProvince', 'province'], cleanAddress('Province')],
  ],
  Provincial: [
    ['house_no', ['provincial_houseno', 'prov_house_no', 'provHouseNo'], cleanAddress('House no.')],
    ['street', ['provincial_street', 'prov_street', 'provStreet'], cleanAddress('Street')],
    ['barangay', ['provincial_sbdvsn_brgy', 'prov_barangay', 'provBarangay'], cleanAddress('Barangay')],
    ['city_municipality', ['provincial_city_mncplty', 'prov_city', 'provCity'], cleanAddress('City')],
    ['province', ['prov_province', 'provProvince'], cleanAddress('Province')],
  ],
};

const HIGHSCHOOL_FIELDS = [
  ['highschool_graduated', ['highschool_graduated', 'highschoolGraduated'], cleanName('High school')],
  ['pubpriv_hs', ['pub_priv_hs', 'pubprivHS']],
  ['highschool_address', ['hs_school_address', 'schoolAddress'], cleanAddress('School address')],
  ['hs_final_gwa', ['hs_final_gwa', 'hsFinalGWA'], (v) => parseDecimal('High school GWA')(cleanNumeric('High school GWA')(v))],
];

const FAMILY_FIELDS = [
  ['support', ['support', 'supportSource']],
  ['parents_income', ['parents_income', 'parentsIncome']],
  ['living_in', ['living_in', 'livingIn']],
  ['daily_transpo_expense', ['daily_transpo_expense', 'dailyTranspoExpense']],
  ['no_siblings', ['no_siblings', 'noSiblings'], parseWholeNumber('Number of siblings')],
  ['ordinal_position', ['ordinal_position', 'ordinalPosition']],
];

const ACHIEVEMENT_FIELDS = [
  ['awards_honors', ['awards_honors', 'awardsHonors']],
  ['hobbies_interests', ['hobbies_interests', 'hobbiesInterests']],
  ['future_career', ['future_career', 'futureCareer']],
  ['acad_extracurr', ['acad_extracurr', 'acad_clubs_extracurr', 'academicClubsExtracurr']],
];

const FAMILY_MEMBERS = [
  { relation: 'Father', prefix: 'father', isGuardian: false },
  { relation: 'Mother', prefix: 'mother', isGuardian: false },
  { relation: 'Guardian', prefix: 'guardian', isGuardian: true },
];

/** Output keys for getById: response key -> student_addresses column. */
const ADDRESS_OUTPUT_KEYS = {
  Present: {
    present_houseno: 'house_no', present_street: 'street',
    present_sbdvsn_brgy: 'barangay', present_city_mncplty: 'city_municipality',
    perm_house_no: 'house_no', perm_street: 'street', perm_barangay: 'barangay',
    perm_city: 'city_municipality', perm_province: 'province',
  },
  Provincial: {
    provincial_houseno: 'house_no', provincial_street: 'street',
    provincial_sbdvsn_brgy: 'barangay', provincial_city_mncplty: 'city_municipality',
    prov_house_no: 'house_no', prov_street: 'street', prov_barangay: 'barangay',
    prov_city: 'city_municipality', prov_province: 'province',
  },
};

/**
 * Read a request body into normalised, validated sections.
 */
function readStudentInput(data) {
  const accountStatus = pick(data, 'account_status', 'accountStatus');
  const studentNumber = pick(data, 'student_number', 'studentNumber');
  const schoolEmail = pick(data, 'school_email', 'email', 'personal_email');
  const standing = pick(data, 'standing'); // <-- ADDED THIS

  const members = [];
  for (const { relation, prefix, isGuardian } of FAMILY_MEMBERS) {
    const first = pick(data, `${prefix}_firstname`, `${prefix}FirstName`, `${prefix}_name`);
    if (isBlank(first)) continue;
    members.push({
      relation,
      isGuardian,
      first_name: cleanName(`${relation} first name`)(first),
      middle_name: cleanName(`${relation} middle name`)(pick(data, `${prefix}_middlename`, `${prefix}MiddleName`) ?? null),
      last_name: cleanName(`${relation} last name`)(pick(data, `${prefix}_lastname`, `${prefix}LastName`) ?? null),
      suffix: cleanName(`${relation} suffix`)(pick(data, `${prefix}_suffix`, `${prefix}Suffix`) ?? null),
      occupation: pick(data, `${prefix}_occupation`, `${prefix}Occupation`) ?? null,
      contact_no: cleanMobile(`${relation} contact`)(pick(data, `${prefix}_contact`, `${prefix}Contact`, `${prefix}_contact_no`) ?? null),
      status: isGuardian ? 'Living' : pick(data, `${prefix}_status`, `${prefix}Status`),
    });
  }

  return {
    studentNumber: studentNumber ? cleanUsername(studentNumber) : null,
    schoolEmail: schoolEmail,
    accountStatus: isBlank(accountStatus) ? undefined : parseBoolean(accountStatus, 'Account status'),
    birthDate: pick(data, 'birth_date', 'birthDate'),
    standing: standing, // <-- ADDED THIS
    pii: readFields(data, PII_FIELDS),
    addresses: {
      Present: readFields(data, ADDRESS_FIELDS.Present),
      Provincial: readFields(data, ADDRESS_FIELDS.Provincial),
    },
    highschool: readFields(data, HIGHSCHOOL_FIELDS),
    family: readFields(data, FAMILY_FIELDS),
    achievements: readFields(data, ACHIEVEMENT_FIELDS),
    members,
  };
}

// ---------------------------------------------------------------------------
// SQL helpers
// ---------------------------------------------------------------------------

async function upsertPartial(client, table, conflictColumns, keyValues, values) {
  const valueColumns = Object.keys(values);
  const columns = [...Object.keys(keyValues), ...valueColumns];
  const params = [...Object.values(keyValues), ...valueColumns.map((c) => values[c])];
  const placeholders = params.map((_, i) => `$${i + 1}`);
  const updates = [...valueColumns.map((c) => `${c} = EXCLUDED.${c}`), 'updated_at = NOW()'];

  await client.query(
    `INSERT INTO ${table} (${columns.join(', ')}, updated_at)
     VALUES (${placeholders.join(', ')}, NOW())
     ON CONFLICT (${conflictColumns.join(', ')}) DO UPDATE SET ${updates.join(', ')}`,
    params
  );
}

const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

class StudentManageModel {
  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  static async getActiveAcademicTerm(client = db) {
    const { rows } = await client.query(
      `SELECT ay.year_id, ay.current_sem
         FROM academic_year ay
        WHERE ay.is_active = true
        LIMIT 1`
    );
    return rows[0] || { year_id: null, current_sem: null };
  }

  static async getMasterlist({
    search = '', programId = null, includeArchived = false, limit = 100, offset = 0,
  } = {}) {
    const conditions = [];
    const values = [];

    if (!includeArchived) conditions.push('s.archived_at IS NULL');

    if (search) {
      values.push(`%${escapeLike(search)}%`);
      const p = `$${values.length}`;
      conditions.push(`(p.first_name ILIKE ${p} OR p.last_name ILIKE ${p} OR u.username ILIKE ${p})`);
    }

    if (programId) {
      values.push(programId);
      conditions.push(`prog.program_id = $${values.length}`);
    }

    values.push(limit, offset);
    const limitParam = `$${values.length - 1}`;
    const offsetParam = `$${values.length}`;

    const { rows } = await db.query(
      `SELECT
         s.student_id,
         u.user_id,
         u.username AS student_number,
         s.account_status,
         s.archived_at,
         s.archive_reason,
         s.standing,
         p.last_name,
         p.first_name,
         p.middle_name,
         p.suffix,
         CONCAT_WS(' ',
           p.first_name,
           NULLIF(p.middle_name, ''),
           p.last_name,
           NULLIF(p.suffix, '')
         ) AS full_name,
         p.personal_email,
         se.year_level,
         se.classification,
         se.enrollment_status,
         sec.section_name,
         prog.program_id,
         prog.program_code,
         prog.program_abbr,
         prog.program_name,
         -- ADDED: Fetch the latest probation status for the active year
         (SELECT COALESCE(ss.probation_status, 'None')
            FROM student_status ss
           WHERE ss.student_id = s.student_id
             AND ss.year_id = (SELECT year_id FROM academic_year WHERE is_active = true)
           ORDER BY ss.semester_id NULLS LAST, ss.status_id DESC
           LIMIT 1) AS academic_status
       FROM students s
       LEFT JOIN users u ON s.user_id = u.user_id
       LEFT JOIN student_pii p ON s.student_id = p.student_id
       LEFT JOIN student_education se ON s.student_id = se.student_id AND se.is_current = true
       LEFT JOIN section_assignments sa ON se.assignment_id = sa.assignment_id
       LEFT JOIN sections sec ON sa.section_id = sec.section_id
       LEFT JOIN curricula c ON se.curriculum_id = c.curriculum_id
       LEFT JOIN programs prog ON c.program_id = prog.program_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY p.last_name ASC NULLS LAST
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      values
    );
    return rows;
}

  static async getById(studentId) {
    const [main, addresses, members] = await Promise.all([
      db.query(
        `SELECT
           s.student_id,
           s.birth_date,
           s.account_status,
           s.standing,
           u.user_id,
           u.username AS student_number,
           u.school_email,
           u.is_active AS user_active,

           pii.first_name AS firstname,
           pii.middle_name AS middlename,
           pii.last_name AS lastname,
           pii.suffix,
           pii.sex,
           pii.birth_place AS place_of_birth,
           pii.personal_email AS email,
           pii.mobile_no,
           pii.landline AS landline_no,
           pii.religion,
           pii.nationality,
           pii.civil_status,
           pii.height,
           pii.weight,
           pii.language_dialects AS language_dialect,
           pii.visual_problems,

           hs.highschool_graduated,
           hs.pubpriv_hs AS pub_priv_hs,
           hs.highschool_address AS hs_school_address,
           hs.hs_final_gwa,

           fam.support,
           fam.parents_income,
           fam.living_in,
           fam.daily_transpo_expense,
           fam.no_siblings,
           fam.ordinal_position,

           ach.awards_honors,
           ach.hobbies_interests,
           ach.future_career,
           ach.acad_extracurr AS acad_clubs_extracurr,

           edu.education_id,
           edu.curriculum_id,
           edu.assignment_id,
           edu.year_id,
           edu.semester_id,
           edu.year_level,
           edu.classification,
           edu.enrollment_status,
           p.program_id,
           p.program_name AS program,
           p.program_abbr,
           p.program_code,
           sa.section_id,
           sec.section_name AS section

         FROM students s
         JOIN users u ON u.user_id = s.user_id
         LEFT JOIN student_pii pii ON pii.student_id = s.student_id
         LEFT JOIN student_highschool hs ON hs.student_id = s.student_id
         LEFT JOIN student_family fam ON fam.student_id = s.student_id
         LEFT JOIN student_achievements ach ON ach.student_id = s.student_id
         LEFT JOIN student_education edu ON edu.student_id = s.student_id AND edu.is_current = true
         LEFT JOIN section_assignments sa ON edu.assignment_id = sa.assignment_id
         LEFT JOIN sections sec ON sa.section_id = sec.section_id
         LEFT JOIN curricula c ON c.curriculum_id = edu.curriculum_id
         LEFT JOIN programs p ON p.program_id = c.program_id
         WHERE s.student_id = $1`,
        [studentId]
      ),
      db.query('SELECT * FROM student_addresses WHERE student_id = $1', [studentId]),
      db.query('SELECT * FROM student_family_members WHERE student_id = $1', [studentId]),
    ]);

    if (main.rows.length === 0) return null;
    const student = main.rows[0];

    for (const address of addresses.rows) {
      const outputKeys = ADDRESS_OUTPUT_KEYS[address.address_type];
      if (!outputKeys) continue;
      for (const [key, column] of Object.entries(outputKeys)) student[key] = address[column];
    }

    for (const member of members.rows) {
      const relation = (member.relation_type || '').toLowerCase();
      if (!['father', 'mother', 'guardian'].includes(relation)) continue;

      student[`${relation}_firstname`] = member.first_name;
      student[`${relation}_middlename`] = member.middle_name;
      student[`${relation}_lastname`] = member.last_name;
      student[`${relation}_suffix`] = member.suffix;
      student[`${relation}_name`] = [member.first_name, member.middle_name, member.last_name, member.suffix]
        .filter(Boolean).join(' ');
      student[`${relation}_occupation`] = member.occupation;
      student[`${relation}_contact_no`] = member.contact_no;
      student[`${relation}_contact`] = member.contact_no;
      if (relation !== 'guardian') {
        student[`${relation}_status`] = member.is_alive ? 'Living' : 'Deceased';
      }
    }

    student.first_name = student.firstname;
    student.last_name = student.lastname;
    student.middle_name = student.middlename;

    return student;
  }

  // -------------------------------------------------------------------------
  // Create and update
  // -------------------------------------------------------------------------

  static async create(data) {
    const input = readStudentInput(data);
    if (!input.studentNumber || !input.pii.first_name || !input.pii.last_name) {
      throw new HttpError(400, 'Student number, first name, and last name are required.');
    }

    const lastNamePart = input.pii.last_name.toLowerCase().replace(/\s+/g, '');
    const initialPassword = data.password_hash || `axis-cpt-${lastNamePart}`;
    const passwordHash = await bcrypt.hash(initialPassword, BCRYPT_ROUNDS);
    const isActive = input.accountStatus ?? true;

    let created;
    await withTransaction(async (client) => {
      const { rows: [user] } = await client.query(
        `INSERT INTO users (username, password_hash, school_email, is_active, changed_pass)
         VALUES ($1, $2, $3, $4, false)
         RETURNING user_id`,
        [input.studentNumber, passwordHash, input.schoolEmail ?? null, isActive]
      );

      await client.query(
        `INSERT INTO user_roles (user_id, role_id)
         VALUES ($1, (SELECT role_id FROM roles WHERE UPPER(role_name) = 'STUDENT' LIMIT 1))
         ON CONFLICT DO NOTHING`,
        [user.user_id]
      );

      const { rows: [student] } = await client.query(
        `INSERT INTO students (user_id, birth_date, account_status)
         VALUES ($1, $2, $3)
         RETURNING student_id`,
        [user.user_id, input.birthDate ?? null, isActive]
      );

      await this._saveProfileSections(client, student.student_id, input, { isNew: true });
      await this._createEducation(client, student.student_id, data);

      created = { student_id: student.student_id, user_id: user.user_id };
    });

    return created;
  }

  static async update(studentId, data) {
    const input = readStudentInput(data);

    let userId;
    await withTransaction(async (client) => {
      const { rows } = await client.query(
        'SELECT user_id FROM students WHERE student_id = $1 FOR UPDATE',
        [studentId]
      );
      if (rows.length === 0) throw new HttpError(404, 'Student not found.');
      userId = rows[0].user_id;

      if (input.studentNumber || input.schoolEmail || input.accountStatus !== undefined) {
        await client.query(
          `UPDATE users
              SET username = COALESCE($1, username),
                  school_email = COALESCE($2, school_email),
                  is_active = COALESCE($3, is_active),
                  updated_at = NOW()
            WHERE user_id = $4`,
          [input.studentNumber ?? null, input.schoolEmail ?? null, input.accountStatus ?? null, userId]
        );
      }

      // ADDED STANDING TO THIS UPDATE QUERY
      let cleanStanding = null;
      if (input.standing) {
        cleanStanding = input.standing === 'Irregular' ? 'Irregular' : 'Regular';
      }

      await client.query(
        `UPDATE students
            SET birth_date = COALESCE($1, birth_date),
                account_status = COALESCE($2, account_status),
                standing = COALESCE($3::standing_type, standing),
                updated_at = NOW()
          WHERE student_id = $4`,
        [input.birthDate ?? null, input.accountStatus ?? null, cleanStanding, studentId]
      );

      await this._saveProfileSections(client, studentId, input, { isNew: false });
      await this._updateEducation(client, studentId, data);
    });

    return { userId };
  }

  static async _saveProfileSections(client, studentId, input, { isNew }) {
    if (Object.keys(input.pii).length > 0) {
      await upsertPartial(client, 'student_pii', ['student_id'], { student_id: studentId }, input.pii);
    }

    for (const [type, values] of Object.entries(input.addresses)) {
      if (!hasContent(values)) continue;
      await upsertPartial(
        client, 'student_addresses', ['student_id', 'address_type'],
        { student_id: studentId, address_type: type }, values
      );
    }

    const groups = [
      ['student_highschool', input.highschool],
      ['student_family', input.family],
      ['student_achievements', input.achievements],
    ];
    for (const [table, values] of groups) {
      if (!hasContent(values)) continue;
      await upsertPartial(client, table, ['student_id'], { student_id: studentId }, values);
    }

    for (const member of input.members) {
      await this._replaceFamilyMember(client, studentId, member, { isNew });
    }
  }

  static async _replaceFamilyMember(client, studentId, member, { isNew }) {
    let isAlive = true;
    if (member.status === 'Living') isAlive = true;
    else if (member.status === 'Deceased') isAlive = false;
    else if (!isNew) {
      const { rows } = await client.query(
        'SELECT is_alive FROM student_family_members WHERE student_id = $1 AND relation_type = $2 LIMIT 1',
        [studentId, member.relation]
      );
      isAlive = rows[0]?.is_alive ?? true;
    }

    await client.query(
      'DELETE FROM student_family_members WHERE student_id = $1 AND relation_type = $2',
      [studentId, member.relation]
    );
    await client.query(
      `INSERT INTO student_family_members
         (student_id, relation_type, first_name, middle_name, last_name, suffix,
          occupation, contact_no, is_alive, is_guardian)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        studentId, member.relation, member.first_name, member.middle_name, member.last_name,
        member.suffix, member.occupation, member.contact_no, isAlive, member.isGuardian,
      ]
    );
  }

  // -------------------------------------------------------------------------
  // Education (curriculum, year level, section)
  // -------------------------------------------------------------------------

  static async _resolveCurriculumId(client, curriculumId, programId, studentId) {
    if (curriculumId) return curriculumId;
    if (!programId) return null;

    const { rows } = await client.query(
      `SELECT COALESCE(
         (SELECT se.curriculum_id
            FROM student_education se
            JOIN curricula c ON c.curriculum_id = se.curriculum_id
           WHERE se.student_id = $2 AND se.is_current = true AND c.program_id = $1
           LIMIT 1),
         (SELECT c.curriculum_id
            FROM curricula c
           WHERE c.program_id = $1
           ORDER BY EXISTS (
             SELECT 1 FROM curriculum_courses cc WHERE cc.curriculum_id = c.curriculum_id
           ) DESC, c.curriculum_id DESC
           LIMIT 1)
       ) AS curriculum_id`,
      [programId, studentId]
    );
    return rows[0]?.curriculum_id || null;
  }

  static async _findAssignmentForSection(client, sectionId, yearId, semesterId) {
    const { rows } = await client.query(
      `SELECT assignment_id, year_id, semester_id
         FROM section_assignments
        WHERE section_id = $1 AND year_id = $2 AND semester_id = $3
        LIMIT 1`,
      [sectionId, yearId, semesterId]
    );
    return rows[0] || null;
  }

  static async findSectionIdByName(name, programId = null) {
    const { rows } = await db.query(
      `SELECT section_id FROM sections
        WHERE LOWER(section_name) = LOWER($1)
          AND ($2::int IS NULL OR program_id = $2)
        LIMIT 1`,
      [name, programId]
    );
    return rows[0]?.section_id ?? null;
  }

  static async _assertSectionMatchesYearLevel(client, assignmentId, yearLevel) {
    if (!assignmentId || !yearLevel) return;
    const { rows } = await client.query(
      'SELECT year_level::text AS yl FROM section_assignments WHERE assignment_id = $1',
      [assignmentId]
    );
    const section = rows[0];
    if (section && String(section.yl) !== String(yearLevel)) {
      throw new HttpError(
        400,
        `Section year level (${section.yl}) does not match student year level (${yearLevel}).`
      );
    }
  }

  static async _createEducation(client, studentId, data) {
    const term = await this.getActiveAcademicTerm(client);
    const curriculumId = await this._resolveCurriculumId(
      client, data.curriculum_id, data.program_id, studentId
    );
    const yearLevel = parseYearLevel(pick(data, 'year_level', 'yearLevel')) || '1';
    const yearId = data.year_id || term.year_id;
    const semesterId = data.semester_id || term.current_sem;

    let assignmentId = data.assignment_id || null;
    if (!assignmentId && data.section_id) {
      const assignment = await this._findAssignmentForSection(client, data.section_id, yearId, semesterId);
      assignmentId = assignment?.assignment_id || null;
    }
    if (data.section_id && !assignmentId) {
      throw new HttpError(400, 'That section has no assignment in the active academic term.');
    }
    await this._assertSectionMatchesYearLevel(client, assignmentId, yearLevel);

    await client.query(
      `INSERT INTO student_education
         (student_id, curriculum_id, assignment_id, year_id, semester_id, year_level,
          classification, enrollment_status, is_current)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)`,
      [
        studentId, curriculumId, assignmentId, yearId, semesterId, yearLevel,
        data.classification || 'New', data.enrollment_status || 'Enrolled',
      ]
    );
  }

  static async _updateEducation(client, studentId, data) {
    const yearLevel = parseYearLevel(pick(data, 'year_level', 'yearLevel'));
    const classification = pick(data, 'classification') ?? null;
    const curriculumId = await this._resolveCurriculumId(
      client, data.curriculum_id, data.program_id, studentId
    );

    const sectionWasSent = hasKey(data, 'section_id') || hasKey(data, 'assignment_id');
    let assignmentId = null;
    let sectionYearId = null;
    let sectionSemesterId = null;

    if (sectionWasSent) {
      if (data.assignment_id) {
        assignmentId = Number(data.assignment_id);
        if (!Number.isInteger(assignmentId) || assignmentId < 1) {
          throw new HttpError(400, 'Invalid assignment id.');
        }
        const { rows } = await client.query(
          'SELECT year_id, semester_id FROM section_assignments WHERE assignment_id = $1',
          [assignmentId]
        );
        sectionYearId = rows[0]?.year_id ?? null;
        sectionSemesterId = rows[0]?.semester_id ?? null;
      } else if (data.section_id) {
        const term = await this.getActiveAcademicTerm(client);
        const assignment = await this._findAssignmentForSection(
          client, data.section_id, data.year_id || term.year_id, data.semester_id || term.current_sem
        );
        if (!assignment) {
          throw new HttpError(400, 'That section has no assignment in the active academic term.');
        }
        assignmentId = assignment.assignment_id;
        sectionYearId = assignment.year_id;
        sectionSemesterId = assignment.semester_id;
      }
    }

    const effectiveYearLevel = yearLevel || (await client.query(
      `SELECT year_level::text AS yl FROM student_education
        WHERE student_id = $1 AND is_current = true LIMIT 1`,
      [studentId]
    )).rows[0]?.yl || null;
    await this._assertSectionMatchesYearLevel(client, assignmentId, effectiveYearLevel);

    if (!(curriculumId || yearLevel || classification || sectionWasSent)) return;

    const assignments = `
      curriculum_id = COALESCE($1, curriculum_id),
      year_level = COALESCE($2, year_level),
      classification = COALESCE($3, classification),
      year_id = COALESCE($4, year_id),
      semester_id = COALESCE($5, semester_id),
      assignment_id = CASE WHEN $6 THEN $7 ELSE assignment_id END,
      updated_at = NOW()`;
    const values = [
      curriculumId, yearLevel, classification, sectionYearId, sectionSemesterId,
      sectionWasSent, assignmentId, studentId,
    ];

    const updated = await client.query(
      `UPDATE student_education SET ${assignments}
        WHERE student_id = $8 AND is_current = true
        RETURNING education_id`,
      values
    );
    if (updated.rowCount > 0) return;

    const revived = await client.query(
      `UPDATE student_education SET ${assignments}, is_current = true
        WHERE education_id = (
          SELECT education_id FROM student_education
           WHERE student_id = $8
           ORDER BY education_id DESC
           LIMIT 1
        )
        RETURNING education_id`,
      values
    );
    if (revived.rowCount === 0) {
      throw new HttpError(400, 'No enrollment row found for this student.');
    }
  }

    static async bulkUpdateEducation(studentIds, { yearLevel = null, sectionId = null } = {}) {
    let assignmentId = null;

    // If they picked a section, we need to find the assignment for it
    if (sectionId) {
      const term = await this.getActiveAcademicTerm(db);
      const { rows } = await db.query(
        `SELECT assignment_id, year_level::text AS yl
           FROM section_assignments
          WHERE section_id = $1 AND year_id = $2 AND semester_id = $3
          LIMIT 1`,
        [sectionId, term.year_id, term.current_sem]
      );
      if (rows.length === 0) {
        throw new HttpError(400, 'That section has no assignment in the active academic term.');
      }
      if (yearLevel && String(rows[0].yl) !== String(yearLevel)) {
        throw new HttpError(
          400,
          `Section year level (${rows[0].yl}) does not match the requested year level (${yearLevel}).`
        );
      }
      assignmentId = rows[0].assignment_id;
    }

    // This update handles both scenarios:
    // 1. Just changing the year level (assignment_id stays as is)
    // 2. Assigning to a new section (assignment_id gets replaced)
    const { rows } = await db.query(
      `UPDATE student_education
          SET year_level = COALESCE($1::year_level, year_level),
              assignment_id = COALESCE($2, assignment_id),
              updated_at = NOW()
        WHERE student_id = ANY($3::int[]) AND is_current = true
        RETURNING student_id`,
      [yearLevel || null, assignmentId, studentIds]
    );
    return rows.map((r) => r.student_id);
  }

  // -------------------------------------------------------------------------
  // Status, archive, delete
  // -------------------------------------------------------------------------

   static async updateStatus(studentId, { probationStatus, standing, facultyId = null }) {
    let result;

    await withTransaction(async (client) => {
      const { rows } = await client.query(
        'SELECT user_id, standing FROM students WHERE student_id = $1 FOR UPDATE',
        [studentId]
      );
      if (rows.length === 0) throw new HttpError(404, 'Student not found.');
      const { user_id: studentUserId, standing: currentStanding } = rows[0];

      const term = await this.getActiveAcademicTerm(client);
      const termKnown = term.year_id != null && term.current_sem != null;

      // 1. READ FIX: Find the exact semester row, or fall back to the year-level (NULL) row
      let currentProbation = 'Automatic';
      if (termKnown) {
        const { rows: statusRows } = await client.query(
          `SELECT probation_status, verified_by_id FROM student_status
            WHERE student_id = $1 AND year_id = $2 
              AND (semester_id = $3 OR semester_id IS NULL)
            ORDER BY semester_id NULLS LAST
            LIMIT 1`,
          [studentId, term.year_id, term.current_sem]
        );
        const row = statusRows[0];
        // verified_by_id != null means it was manually set (not the 'Automatic' default)
        if (row && row.verified_by_id != null) currentProbation = row.probation_status || 'None';
      }

      let newProbation = currentProbation;
      if (probationStatus !== undefined) {
        if (!termKnown) throw new HttpError(400, 'There is no active academic term.');

        if (probationStatus === 'Automatic') {
          // 2. CLEAR FIX: Clear the specific semester row OR the year-level (NULL) row
          await client.query(
            `UPDATE student_status
                SET probation_status = NULL, verified_by_id = NULL,
                    verification_date = NULL, updated_at = NOW()
              WHERE student_id = $1 AND year_id = $2 
                AND (semester_id = $3 OR semester_id IS NULL)`,
            [studentId, term.year_id, term.current_sem]
          );
        } else {
          // 3. WRITE FIX: Try updating the existing row (whether semester or NULL) first
          const updated = await client.query(
            `UPDATE student_status
                SET probation_status  = $3::probation_status_type,
                    verified_by_id    = $4,
                    verification_date = CURRENT_DATE,
                    updated_at        = NOW()
              WHERE student_id = $1 AND year_id = $2
              RETURNING status_id`,
            [studentId, term.year_id, probationStatus, facultyId]
          );

          // If no row existed at all for this year, insert a new one for the current semester
          if (updated.rowCount === 0) {
            await client.query(
              `INSERT INTO student_status
                 (student_id, year_id, semester_id, probation_status, verified_by_id, verification_date)
               VALUES ($1, $2, $3, $4::probation_status_type, $5, CURRENT_DATE)`,
              [studentId, term.year_id, term.current_sem, probationStatus, facultyId]
            );
          }
        }
        newProbation = probationStatus;
      }

      let newStanding = currentStanding;
      if (standing !== undefined) {
        await client.query(
          'UPDATE students SET standing = $1::standing_type, updated_at = NOW() WHERE student_id = $2',
          [standing, studentId]
        );
        newStanding = standing;
      }

      result = {
        studentUserId,
        before: { probation: currentProbation, standing: currentStanding },
        after: { probation: newProbation, standing: newStanding },
      };
    });

    return result;
  }

  static async archive(studentId, { reason = null } = {}) {
    let userId;

    await withTransaction(async (client) => {
      const { rows } = await client.query(
        'SELECT user_id, archived_at FROM students WHERE student_id = $1 FOR UPDATE',
        [studentId]
      );
      if (rows.length === 0) throw new HttpError(404, 'Student not found.');
      if (rows[0].archived_at) throw new HttpError(400, 'Student is already archived.');
      userId = rows[0].user_id;

      await client.query(
        `UPDATE students
            SET archived_at = NOW(), archive_reason = $1, updated_at = NOW()
          WHERE student_id = $2`,
        [reason || null, studentId]
      );

      if (userId) {
        await client.query(
          'UPDATE users SET is_active = false, updated_at = NOW() WHERE user_id = $1',
          [userId]
        );
      }
    });

    return { userId };
  }

  static async unarchive(studentId) {
    let userId;

    await withTransaction(async (client) => {
      const { rows } = await client.query(
        'SELECT user_id, archived_at FROM students WHERE student_id = $1 FOR UPDATE',
        [studentId]
      );
      if (rows.length === 0) throw new HttpError(404, 'Student not found.');
      if (!rows[0].archived_at) throw new HttpError(400, 'Student is not archived.');
      userId = rows[0].user_id;

      await client.query(
        `UPDATE students
            SET archived_at = NULL, archive_reason = NULL, updated_at = NOW()
          WHERE student_id = $1`,
        [studentId]
      );

      if (userId) {
        await client.query(
          'UPDATE users SET is_active = true, updated_at = NOW() WHERE user_id = $1',
          [userId]
        );
      }
    });

    return { userId };
  }

  static async delete(studentId) {
    let deleted = false;

    await withTransaction(async (client) => {
      const { rows } = await client.query(
        'SELECT user_id FROM students WHERE student_id = $1',
        [studentId]
      );
      if (rows.length === 0) return;
      const userId = rows[0].user_id;

      await client.query(
        'DELETE FROM grade_components WHERE grade_id IN (SELECT grade_id FROM grades WHERE student_id = $1)',
        [studentId]
      );
      for (const table of [
        'grades', 'student_status', 'student_achievements', 'student_family_members',
        'student_family', 'student_highschool', 'student_addresses', 'student_education',
        'student_pii', 'students',
      ]) {
        await client.query(`DELETE FROM ${table} WHERE student_id = $1`, [studentId]);
      }

      if (userId) {
        await client.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
        await client.query('DELETE FROM users WHERE user_id = $1', [userId]);
      }
      deleted = true;
    });

    return deleted;
  }

  // -------------------------------------------------------------------------
  // Rollover Helpers
  // -------------------------------------------------------------------------

  static async getRolloverCandidates(currentYearId, client = db) {
    const { rows } = await client.query(`
      SELECT 
        s.student_id, 
        p.first_name, 
        p.last_name,
        edu.year_level,
        edu.enrollment_status,
        COALESCE(st.probation_status, 'None') AS probation_status,
        s.standing
      FROM student_education edu
      JOIN students s ON s.student_id = edu.student_id
      JOIN student_pii p ON p.student_id = s.student_id
      LEFT JOIN LATERAL (
        SELECT probation_status 
        FROM student_status ss
        WHERE ss.student_id = s.student_id
        ORDER BY ss.status_id DESC
        LIMIT 1
      ) st ON true
      WHERE edu.is_current = true 
        AND edu.year_id = $1
        AND s.archived_at IS NULL
        AND s.account_status = true
    `, [currentYearId]);

    const regular = [];
    const review = [];

    for (const row of rows) {
      // Auto-promote if Regular, no probation, and not a 4th year
      if (row.standing === 'Regular' && row.probation_status === 'None' && parseInt(row.year_level) < 4) {
        regular.push(row);
      } else {
        review.push(row);
      }
    }

    return { regular, review };
  }
    static async executeRollover(studentIds, newYearId, newYearLevel = null, keepLevel = false, targetSemesterId = null, client = db) {
    if (studentIds.length === 0) return 0;

    const { rowCount } = await client.query(`
      WITH InputStudents AS (
        SELECT unnest($1::int[]) AS student_id
      ),
      OldEnrollments AS (
        UPDATE student_education
           SET is_current = false, updated_at = NOW()
         WHERE student_id IN (SELECT student_id FROM InputStudents)
           AND is_current = true
        RETURNING student_id, curriculum_id, classification, year_id, assignment_id, semester_id, year_level
      ),
      StudentStarts AS (
        SELECT 
          se.student_id,
          MIN(SPLIT_PART(ay_start.year_label, '-', 1)::int) AS start_year
        FROM student_education se
        JOIN academic_year ay_start ON ay_start.year_id = se.year_id
        WHERE se.student_id IN (SELECT student_id FROM InputStudents)
        GROUP BY se.student_id
      ),
      NewEnrollments AS (
        INSERT INTO student_education (
          student_id, curriculum_id, year_id, semester_id, year_level, 
          classification, enrollment_status, is_current, assignment_id
        )
        SELECT 
          ins.student_id,
          COALESCE(oe.curriculum_id, 1), 
          $2, 
          COALESCE($5::integer, (SELECT current_sem FROM academic_year WHERE year_id = $2)), 
          CASE 
            WHEN $4::boolean THEN COALESCE(oe.year_level, '1')
            ELSE COALESCE(
              $3::year_level, 
              LEAST(5, SPLIT_PART(ay_new.year_label, '-', 1)::int - ss.start_year + 1)::text::year_level
            )
          END,
          COALESCE(oe.classification, 'New'), 
          'Enrolled', 
          true, 
          (
            SELECT prev.assignment_id
            FROM student_education prev
            JOIN section_assignments sa ON sa.assignment_id = prev.assignment_id
            WHERE prev.student_id = ins.student_id
              AND prev.assignment_id IS NOT NULL
              AND sa.year_id = $2
              AND sa.semester_id = COALESCE($5::integer, (SELECT current_sem FROM academic_year WHERE year_id = $2))
            ORDER BY prev.education_id DESC
            LIMIT 1
          ) AS assignment_id
        FROM InputStudents ins
        LEFT JOIN OldEnrollments oe ON oe.student_id = ins.student_id
        LEFT JOIN StudentStarts ss ON ss.student_id = ins.student_id
        CROSS JOIN academic_year ay_new
        WHERE ay_new.year_id = $2
        RETURNING student_id
      ),
      LatestStatuses AS (
        SELECT DISTINCT ON (ss.student_id)
          ss.student_id, 
          ss.probation_status, 
          ss.residency_status, 
          ss.residency_year, 
          ss.verified_by_id, 
          ss.verification_date
        FROM student_status ss
        WHERE ss.student_id IN (SELECT student_id FROM InputStudents)
          AND ss.probation_status IS NOT NULL AND ss.probation_status <> 'None'
        ORDER BY ss.student_id, ss.status_id DESC
      ),
      FallbackStatuses AS (
        SELECT 
          s.student_id,
          CASE 
            WHEN s.standing = 'Irregular' THEN 'Warning'::probation_status_type 
            ELSE 'None'::probation_status_type 
          END AS probation_status
        FROM students s
        WHERE s.student_id IN (SELECT student_id FROM InputStudents)
          AND NOT EXISTS (
            SELECT 1 FROM LatestStatuses ls WHERE ls.student_id = s.student_id
          )
      )
      INSERT INTO student_status (
        student_id, year_id, semester_id, probation_status, residency_status, residency_year, verified_by_id, verification_date
      )
      SELECT 
        ls.student_id, 
        $2, 
        NULL::integer, 
        ls.probation_status, 
        ls.residency_status, 
        ls.residency_year, 
        ls.verified_by_id, 
        ls.verification_date
      FROM LatestStatuses ls
      WHERE NOT EXISTS (
        SELECT 1 FROM student_status ss2 
        WHERE ss2.student_id = ls.student_id 
          AND ss2.year_id = $2 
          AND ss2.semester_id IS NULL
      )
      
      UNION ALL
      
      SELECT 
        fs.student_id, 
        $2, 
        NULL::integer, 
        fs.probation_status, 
        NULL::residency_status_type, 
        NULL::integer, 
        NULL::integer, 
        NULL::date
      FROM FallbackStatuses fs
      WHERE NOT EXISTS (
        SELECT 1 FROM student_status ss2 
        WHERE ss2.student_id = fs.student_id 
          AND ss2.year_id = $2 
          AND ss2.semester_id IS NULL
      )
    `, [studentIds, newYearId, newYearLevel, keepLevel, targetSemesterId]);

    return rowCount;
  }
}

module.exports = StudentManageModel;
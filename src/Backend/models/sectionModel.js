'use strict';

const db = require('../config/db');

/** Columns that updateAssignment() may touch. Used as a whitelist when building SQL. */
const UPDATABLE_ASSIGNMENT_COLUMNS = [
  'year_id',
  'semester_id',
  'year_level',
  'adviser_id',
  'is_active',
];

class SectionModel {
  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  /**
   * Sections of a program with their assignment, term and student count.
   *
   * Without `yearId` the active academic year and its current semester are used.
   * Archived assignments are excluded unless `includeArchived` is true.
   *
   * @param {number} programId
   * @param {number|null} [yearId]
   * @param {number|null} [semesterId]
   * @param {string|null} [yearLevel]
   * @param {boolean} [includeArchived=false]
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<object[]>}
   */
  static async getByProgramAndTerm(
    programId,
    yearId = null,
    semesterId = null,
    yearLevel = null,
    includeArchived = false,
    client = db
  ) {
    const conditions = ['s.program_id = $1'];
    const params = [programId];

    if (yearId) {
      params.push(yearId);
      conditions.push(`ay.year_id = $${params.length}`);
    } else {
      conditions.push('ay.is_active = true');
    }

    if (semesterId) {
      params.push(semesterId);
      conditions.push(`sa.semester_id = $${params.length}`);
    } else if (!yearId) {
      conditions.push('sa.semester_id = ay.current_sem');
    }

    if (yearLevel) {
      params.push(String(yearLevel));
      conditions.push(`sa.year_level::text = $${params.length}`);
    }

    if (!includeArchived) {
      conditions.push('sa.is_active = true');
    }

    const { rows } = await client.query(
      `SELECT
         s.section_id, s.section_name, s.program_id,
         sa.assignment_id, sa.year_level, sa.semester_id, sem.semester_label,
         sa.is_active, sa.adviser_id,
         CASE WHEN adv.faculty_id IS NULL THEN NULL
              ELSE adv.last_name || ', ' || adv.first_name END AS adviser_name,
         ay.year_id, ay.year_label,
         COUNT(DISTINCT se.student_id)::int AS student_count
       FROM sections s
       INNER JOIN section_assignments sa ON s.section_id = sa.section_id
       INNER JOIN semester sem ON sa.semester_id = sem.semester_id
       INNER JOIN academic_year ay ON sa.year_id = ay.year_id
       LEFT JOIN faculties adv ON adv.faculty_id = sa.adviser_id
       LEFT JOIN student_education se ON sa.assignment_id = se.assignment_id AND se.is_current = true
       WHERE ${conditions.join(' AND ')}
       GROUP BY
         s.section_id, s.section_name, s.program_id,
         sa.assignment_id, sa.year_level, sa.semester_id, sa.is_active, sa.adviser_id,
         adv.faculty_id, adv.last_name, adv.first_name,
         sem.semester_label, ay.year_id, ay.year_label
       ORDER BY ay.year_label DESC, sa.year_level ASC, sa.semester_id ASC, s.section_name ASC`,
      params
    );
    return rows;
  }

  /**
   * Every archived assignment across all programs.
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<object[]>}
   */
  static async getAllArchived(client = db) {
    const { rows } = await client.query(
      `SELECT
         s.section_id, s.section_name,
         p.program_id, p.program_abbr, p.program_name,
         sa.assignment_id, sa.year_level, sa.semester_id, sem.semester_label,
         sa.is_active,
         ay.year_id, ay.year_label,
         COUNT(DISTINCT se.student_id)::int AS student_count
       FROM sections s
       INNER JOIN section_assignments sa ON s.section_id = sa.section_id
       INNER JOIN semester sem ON sa.semester_id = sem.semester_id
       INNER JOIN academic_year ay ON sa.year_id = ay.year_id
       INNER JOIN programs p ON s.program_id = p.program_id
       LEFT JOIN student_education se ON sa.assignment_id = se.assignment_id AND se.is_current = true
       WHERE sa.is_active = false
       GROUP BY
         s.section_id, s.section_name,
         p.program_id, p.program_abbr, p.program_name,
         sa.assignment_id, sa.year_level, sa.semester_id, sa.is_active,
         sem.semester_label, ay.year_id, ay.year_label
       ORDER BY p.program_abbr ASC, sa.year_level ASC, sa.semester_id ASC, s.section_name ASC`
    );
    return rows;
  }

  /**
   * @param {number} assignmentId
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<object|null>}
   */
  static async getById(assignmentId, client = db) {
    const { rows } = await client.query(
      'SELECT * FROM section_assignments WHERE assignment_id = $1',
      [assignmentId]
    );
    return rows[0] ?? null;
  }

  /**
   * The most recently created assignment of a section, used to carry its term
   * over when the section is assigned again.
   * @param {number} sectionId
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<{ year_level: string, semester_id: number, year_id: number }|null>}
   */
  static async getLatestAssignmentBySectionId(sectionId, client = db) {
    const { rows } = await client.query(
      `SELECT year_level, semester_id, year_id
         FROM section_assignments
        WHERE section_id = $1
        ORDER BY created_at DESC, assignment_id DESC
        LIMIT 1`,
      [sectionId]
    );
    return rows[0] ?? null;
  }

  /** Instructors assigned to each course of one section assignment. */
  static async getFacultyAssignments(assignmentId, client = db) {
    const { rows } = await client.query(
      `SELECT scf.course_id, c.course_code, c.course_name, scf.role,
              f.faculty_id, f.last_name, f.first_name, f.middle_name, f.suffix, f.is_external
         FROM section_course_faculty scf
         JOIN courses c ON c.course_id = scf.course_id
         JOIN faculties f ON f.faculty_id = scf.faculty_id
        WHERE scf.assignment_id = $1
        ORDER BY c.course_code, scf.role, f.last_name`,
      [assignmentId]
    );
    return rows;
  }

  static async getCourseUnits(courseId, client = db) {
    const { rows } = await client.query(
      'SELECT course_id, lab_units, is_archived FROM courses WHERE course_id = $1',
      [courseId]
    );
    return rows[0] ?? null;
  }

  static async findActiveFacultyIds(facultyIds, client = db) {
    if (facultyIds.length === 0) return [];
    const { rows } = await client.query(
      'SELECT faculty_id FROM faculties WHERE faculty_id = ANY($1::int[]) AND account_status = true',
      [facultyIds]
    );
    return rows.map((r) => r.faculty_id);
  }

  /**
   * Grade slots an instructor may edit for one student right now: courses they teach
   * in a current-term section the student is enrolled in.
   */
    static async getInstructorSlots(facultyId, studentId, client = db) {
    const { rows } = await client.query(
      `WITH current_assignments AS (
         SELECT sa.assignment_id, sa.year_id, sa.semester_id, sa.year_level
           FROM section_assignments sa
           JOIN academic_year ay ON ay.year_id = sa.year_id AND ay.is_active = true
                                AND sa.semester_id = ay.current_sem
          WHERE sa.is_active = true
       )
       SELECT scf.course_id, ca.year_level, ca.semester_id
         FROM section_course_faculty scf
         JOIN current_assignments ca ON ca.assignment_id = scf.assignment_id
         JOIN student_education se ON se.assignment_id = ca.assignment_id AND se.student_id = $2
        WHERE scf.faculty_id = $1
          AND NOT EXISTS (SELECT 1 FROM grades g
                           WHERE g.student_id = $2 AND g.course_id = scf.course_id
                             AND g.archived_at IS NULL AND g.year_id = ca.year_id
                             AND g.semester_id = ca.semester_id
                             AND g.section_assignment_id IS NOT NULL
                             AND g.section_assignment_id <> ca.assignment_id)
       UNION
       SELECT scf.course_id, ca.year_level, ca.semester_id
         FROM grades g
         JOIN section_course_faculty scf ON scf.assignment_id = g.section_assignment_id
                                        AND scf.course_id = g.course_id AND scf.faculty_id = $1
         JOIN current_assignments ca ON ca.assignment_id = scf.assignment_id
        WHERE g.student_id = $2 AND g.archived_at IS NULL`,
      [facultyId, studentId]
    );
    return rows;
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  /**
   * Insert a section, or return the existing one with the same name in the program.
   * @param {string} sectionName
   * @param {number} programId
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<number>} section_id
   */
  static async createOrGetSection(sectionName, programId, client = db) {
    const { rows } = await client.query(
      `INSERT INTO sections (section_name, program_id)
       VALUES ($1, $2)
       ON CONFLICT (section_name, program_id)
       DO UPDATE SET section_name = EXCLUDED.section_name
       RETURNING section_id`,
      [sectionName, programId]
    );
    return rows[0].section_id;
  }

  /**
   * @param {{ section_id: number, year_id: number, semester_id: number,
   *           year_level: string, adviser_id?: number|null, is_active?: boolean }} data
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<object>} the created row
   * @throws pg error 23505 if the section already has an assignment for that year and semester
   */
  static async createAssignment(data, client = db) {
    const { rows } = await client.query(
      `INSERT INTO section_assignments
         (section_id, year_id, semester_id, year_level, adviser_id, is_active)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6, true))
       RETURNING *`,
      [
        data.section_id,
        data.year_id,
        data.semester_id,
        String(data.year_level),
        data.adviser_id ?? null,
        data.is_active ?? null,
      ]
    );
    return rows[0];
  }

  /**
   * Partial update: only keys present (not `undefined`) in `changes` are written.
   * `null` is written as NULL, so an adviser can be cleared deliberately.
   * @param {number} assignmentId
   * @param {Partial<Record<'year_id'|'semester_id'|'year_level'|'adviser_id'|'is_active', *>>} changes
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<object|null>} the updated row, or null if it does not exist
   */
  static async updateAssignment(assignmentId, changes, client = db) {
    const columns = UPDATABLE_ASSIGNMENT_COLUMNS.filter((column) => changes[column] !== undefined);
    if (columns.length === 0) return this.getById(assignmentId, client);

    const assignments = columns.map((column, i) => `${column} = $${i + 1}`);
    const values = columns.map((column) => changes[column]);

    const { rows } = await client.query(
      `UPDATE section_assignments
          SET ${assignments.join(', ')}, updated_at = NOW()
        WHERE assignment_id = $${columns.length + 1}
        RETURNING *`,
      [...values, assignmentId]
    );
    return rows[0] ?? null;
  }

  /**
   * Archive (active = false) or restore (active = true) an assignment.
   * @param {number} assignmentId
   * @param {boolean} active
   * @param {import('pg').PoolClient} [client]
   * @returns {Promise<object|null>}
   */
  static async setAssignmentActive(assignmentId, active, client = db) {
    const { rows } = await client.query(
      `UPDATE section_assignments
          SET is_active = $1, updated_at = NOW()
        WHERE assignment_id = $2
        RETURNING *`,
      [active, assignmentId]
    );
    return rows[0] ?? null;
  }
  /** Make the instructors of one course in one section exactly `lecture` and `laboratory`. */
  static async replaceCourseFaculty(assignmentId, courseId, { lecture = [], laboratory = [] }, client = db) {
    await client.query(
      'DELETE FROM section_course_faculty WHERE assignment_id = $1 AND course_id = $2',
      [assignmentId, courseId]
    );
    for (const [role, ids] of [['lecture', lecture], ['laboratory', laboratory]]) {
      if (ids.length === 0) continue;
      await client.query(
        `INSERT INTO section_course_faculty (assignment_id, course_id, faculty_id, role)
         SELECT $1, $2, UNNEST($3::int[]), $4::course_role`,
        [assignmentId, courseId, ids, role]
      );
    }
  }

    /** Current-term sections an instructor teaches in: only their courses, with co-instructors and the adviser. */
  static async getByInstructor(facultyId, client = db) {
    const { rows } = await client.query(
      `SELECT s.section_id, s.section_name,
              p.program_id, p.program_abbr, p.program_name,
              sa.assignment_id, sa.year_level, sem.semester_label, ay.year_label,
              CASE WHEN adv.faculty_id IS NULL THEN NULL
                   ELSE adv.last_name || ', ' || adv.first_name END AS adviser_name,
              (SELECT COUNT(DISTINCT se.student_id)::int FROM student_education se
                WHERE se.assignment_id = sa.assignment_id AND se.is_current = true) AS student_count,
              (SELECT json_agg(json_build_object(
                        'course_id', c2.course_id, 'course_code', c2.course_code,
                        'course_name', c2.course_name, 'role', scf2.role,
                        'instructor', f2.last_name || ', ' || f2.first_name,
                        'mine', scf2.faculty_id = $1)
                      ORDER BY c2.course_code, scf2.role, f2.last_name)
                 FROM section_course_faculty scf2
                 JOIN courses c2 ON c2.course_id = scf2.course_id
                 JOIN faculties f2 ON f2.faculty_id = scf2.faculty_id
                WHERE scf2.assignment_id = sa.assignment_id
                  AND scf2.course_id IN (SELECT scf3.course_id FROM section_course_faculty scf3
                                          WHERE scf3.assignment_id = sa.assignment_id
                                            AND scf3.faculty_id = $1)) AS courses
         FROM section_assignments sa
         JOIN sections s ON s.section_id = sa.section_id
         JOIN programs p ON p.program_id = s.program_id
         JOIN semester sem ON sem.semester_id = sa.semester_id
         JOIN academic_year ay ON ay.year_id = sa.year_id
         LEFT JOIN faculties adv ON adv.faculty_id = sa.adviser_id
        WHERE sa.is_active = true AND ay.is_active = true AND sa.semester_id = ay.current_sem
          AND EXISTS (SELECT 1 FROM section_course_faculty scf
                       WHERE scf.assignment_id = sa.assignment_id AND scf.faculty_id = $1)
        ORDER BY p.program_abbr, sa.year_level, s.section_name`,
      [facultyId]
    );
    return rows;
  }

    /** Courses a section offers this term, with their current lecture and laboratory instructors. */
  static async getSectionCourses(assignmentId, client = db) {
    const instructors = (role) => `
      COALESCE((SELECT json_agg(json_build_object(
                  'faculty_id', f.faculty_id,
                  'name', f.last_name || ', ' || f.first_name,
                  'is_external', f.is_external) ORDER BY f.last_name, f.first_name)
                  FROM section_course_faculty scf
                  JOIN faculties f ON f.faculty_id = scf.faculty_id
                 WHERE scf.assignment_id = $1 AND scf.course_id = co.course_id
                   AND scf.role = '${role}'), '[]'::json)`;

    const { rows } = await client.query(
      `WITH a AS (
         SELECT sa.year_level::text::int AS year_level, sa.semester_id, s.program_id
           FROM section_assignments sa JOIN sections s ON s.section_id = sa.section_id
          WHERE sa.assignment_id = $1
       ), enrolled AS (
         SELECT DISTINCT curriculum_id FROM student_education
          WHERE assignment_id = $1 AND curriculum_id IS NOT NULL
       ), curricula_in_use AS (
         SELECT curriculum_id FROM enrolled
         UNION
         SELECT c.curriculum_id FROM curricula c JOIN a ON a.program_id = c.program_id
          WHERE c.is_active = true AND NOT EXISTS (SELECT 1 FROM enrolled)
       )
        SELECT co.course_id, co.course_code, co.course_name, co.lec_units, co.lab_units,
          COALESCE((SELECT json_agg(json_build_object(
            'faculty_id', f.faculty_id,
            'name', f.last_name || ', ' || f.first_name,
            'is_external', f.is_external) ORDER BY f.last_name, f.first_name)
            FROM course_instructors ci
            JOIN faculties f ON f.faculty_id = ci.faculty_id
            WHERE ci.course_id = co.course_id AND f.account_status = true), '[]'::json) AS eligible,
              ${instructors('lecture')} AS lecture,
              ${instructors('laboratory')} AS laboratory
         FROM courses co
        WHERE co.is_archived IS NOT TRUE
          AND co.course_id IN (
                SELECT cc.course_id FROM curriculum_courses cc
                  JOIN a ON cc.year_level = a.year_level AND cc.semester_id = a.semester_id
                  JOIN curricula_in_use ciu ON ciu.curriculum_id = cc.curriculum_id)
        ORDER BY co.course_code`,
      [assignmentId]
    );
    return rows;
  }
}

module.exports = SectionModel;
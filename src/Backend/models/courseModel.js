const db = require('../config/db');

// Every method that writes takes an optional `client` so it can join a transaction.
class CourseModel {
  static async getAll(includeArchived = false) {
    const { rows } = await db.query(`
      SELECT
        c.course_id, c.course_code, c.course_name, c.lec_units, c.lab_units, c.total_units,
        c.course_desc, c.is_active, c.is_archived, c.archived_at, c.created_at, c.updated_at,
        (SELECT string_agg(cp.prerequisite_course_id::text, ',' ORDER BY cp.prerequisite_course_id)
           FROM course_prerequisites cp WHERE cp.course_id = c.course_id) AS prerequisites,
        (SELECT string_agg(pc.course_code, ', ' ORDER BY pc.course_code)
           FROM course_prerequisites cp
           JOIN courses pc ON pc.course_id = cp.prerequisite_course_id
          WHERE cp.course_id = c.course_id) AS prerequisite_codes,
        c.grading_scheme,
        array_agg(DISTINCT p.program_abbr) FILTER (WHERE p.program_abbr IS NOT NULL) AS program_abbrs,
        (
          SELECT json_agg(json_build_object(
            'curriculum_id', cc2.curriculum_id,
            'program_abbr', p2.program_abbr,
            'year_level', cc2.year_level,
            'semester_label', s2.semester_label
          ) ORDER BY cc2.year_level, s2.semester_label)
          FROM curriculum_courses cc2
          LEFT JOIN curricula cur2 ON cc2.curriculum_id = cur2.curriculum_id
          LEFT JOIN programs p2 ON cur2.program_id = p2.program_id
          LEFT JOIN semester s2 ON cc2.semester_id = s2.semester_id
          WHERE cc2.course_id = c.course_id
        ) AS assignments
      FROM courses c
      LEFT JOIN curriculum_courses cc ON c.course_id = cc.course_id
      LEFT JOIN curricula cur ON cc.curriculum_id = cur.curriculum_id
      LEFT JOIN programs p ON cur.program_id = p.program_id
      ${includeArchived ? '' : 'WHERE c.is_archived = false OR c.is_archived IS NULL'}
      GROUP BY c.course_id
      ORDER BY c.course_code ASC
    `);

    return rows;
  }

  static async getById(courseId) {
    const { rows } = await db.query('SELECT * FROM courses WHERE course_id = $1', [courseId]);
    const course = rows[0];
    if (!course) return null;

    const [prerequisites, assignments, instructors] = await Promise.all([
      CourseModel.getPrerequisiteIds(courseId),
      CourseModel.getAssignments(courseId),
      CourseModel.getInstructorIds(courseId),
    ]);
    return { ...course, prerequisites, assignments, instructors };
  }

  static async getAssignments(courseId) {
    const { rows } = await db.query(`
      SELECT
        cc.curriculum_id, cc.year_level, cc.semester_id,
        cur.program_id, p.program_name, p.program_abbr,
        cur.version_name, cur.start_year, s.semester_label
      FROM curriculum_courses cc
      LEFT JOIN curricula cur ON cc.curriculum_id = cur.curriculum_id
      LEFT JOIN programs p ON cur.program_id = p.program_id
      LEFT JOIN semester s ON cc.semester_id = s.semester_id
      WHERE cc.course_id = $1
    `, [courseId]);
    return rows;
  }

  static async getByCode(courseCode) {
    const { rows } = await db.query('SELECT * FROM courses WHERE course_code = $1', [courseCode]);
    return rows[0];
  }

  static async getPrerequisiteIds(courseId, client = db) {
    const { rows } = await client.query(
      'SELECT prerequisite_course_id FROM course_prerequisites WHERE course_id = $1 ORDER BY prerequisite_course_id',
      [courseId]
    );
    return rows.map((r) => r.prerequisite_course_id);
  }

  static async replacePrerequisites(courseId, prerequisiteIds, client = db) {
    const ids = [
      ...new Set(
        (Array.isArray(prerequisiteIds) ? prerequisiteIds : [])
          .map((v) => Number(v))
          .filter(Number.isInteger)
      ),
    ].filter((id) => id !== Number(courseId));

    await client.query('DELETE FROM course_prerequisites WHERE course_id = $1', [courseId]);
    if (ids.length > 0) {
      await client.query(
        'INSERT INTO course_prerequisites (course_id, prerequisite_course_id) SELECT $1, UNNEST($2::int[])',
        [courseId, ids]
      );
    }
  }

  // total_units used to be left NULL on every course; it is now lec + lab.
  
    // total_units used to be left NULL on every course; it is now lec + lab.
  static async create(data, client = db) {
    const { course_code, course_name, lec_units, lab_units, course_desc, is_active } = data;
    const { rows } = await client.query(`
      INSERT INTO courses
        (course_code, course_name, lec_units, lab_units, total_units, course_desc, is_active)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `, [course_code, course_name, lec_units, lab_units, (lec_units || 0) + (lab_units || 0),
        course_desc, is_active]);
    return rows[0];
  }

  static async update(courseId, data, client = db) {
    const { course_code, course_name, lec_units, lab_units, course_desc, grading_scheme } = data;
    const { rows } = await client.query(`
      UPDATE courses
         SET course_code = $1, course_name = $2, lec_units = $3, lab_units = $4,
             total_units = $5, course_desc = $6, grading_scheme = $7,
             updated_at = NOW()
       WHERE course_id = $8
       RETURNING *
    `, [course_code, course_name, lec_units, lab_units, (lec_units || 0) + (lab_units || 0),
        course_desc, grading_scheme || null, courseId]);
    return rows[0] || null;
  }
  
  // Soft delete: the row stays, so grades and curricula that point to it keep working.
  static async archive(courseId, client = db) {
    const { rows } = await client.query(`
      UPDATE courses SET is_archived = true, archived_at = NOW(), updated_at = NOW()
       WHERE course_id = $1 RETURNING *
    `, [courseId]);
    return rows[0] || null;
  }

  static async restore(courseId, client = db) {
    const { rows } = await client.query(`
      UPDATE courses SET is_archived = false, archived_at = NULL, updated_at = NOW()
       WHERE course_id = $1 RETURNING *
    `, [courseId]);
    return rows[0] || null;
  }

  static async addToCurriculum(curriculumId, courseId, yearLevel, semesterId, client = db) {
    const { rows } = await client.query(`
      INSERT INTO curriculum_courses (curriculum_id, course_id, year_level, semester_id)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (curriculum_id, course_id) DO UPDATE
        SET year_level = EXCLUDED.year_level, semester_id = EXCLUDED.semester_id, updated_at = NOW()
      RETURNING id
    `, [curriculumId, courseId, yearLevel, semesterId]);
    return rows[0];
  }

  /**
   * Make the course's curriculum assignments exactly `assignments`.
   * Removes only the ones no longer listed and upserts the rest, instead of
   * deleting everything and re-inserting, so existing rows keep their ids.
   */
  static async replaceAssignments(courseId, assignments, client = db) {
    const keep = assignments.map((a) => a.curriculum_id);
    await client.query(
      'DELETE FROM curriculum_courses WHERE course_id = $1 AND curriculum_id <> ALL($2::int[])',
      [courseId, keep]
    );
    for (const a of assignments) {
      await CourseModel.addToCurriculum(a.curriculum_id, courseId, a.year_level, a.semester_id, client);
    }
  }

    static async getInstructorIds(courseId, client = db) {
    const { rows } = await client.query(
      'SELECT faculty_id FROM course_instructors WHERE course_id = $1 ORDER BY faculty_id',
      [courseId]
    );
    return rows.map((r) => r.faculty_id);
  }

  static async replaceInstructors(courseId, facultyIds, client = db) {
    const ids = [...new Set(facultyIds.map(Number))].filter(Number.isInteger);
    await client.query('DELETE FROM course_instructors WHERE course_id = $1', [courseId]);
    if (ids.length > 0) {
      await client.query(
        'INSERT INTO course_instructors (course_id, faculty_id) SELECT $1, UNNEST($2::int[])',
        [courseId, ids]
      );
    }
  }

  /** Current-term sections where these instructors still teach this course. */
  static async findCurrentAssignmentsOf(courseId, facultyIds, client = db) {
    const { rows } = await client.query(
      `SELECT s.section_name, f.last_name || ', ' || f.first_name AS instructor
         FROM section_course_faculty scf
         JOIN section_assignments sa ON sa.assignment_id = scf.assignment_id AND sa.is_active = true
         JOIN academic_year ay ON ay.year_id = sa.year_id AND ay.is_active = true
                              AND sa.semester_id = ay.current_sem
         JOIN sections s ON s.section_id = sa.section_id
         JOIN faculties f ON f.faculty_id = scf.faculty_id
        WHERE scf.course_id = $1 AND scf.faculty_id = ANY($2::int[])`,
      [courseId, facultyIds]
    );
    return rows;
  }
}

module.exports = CourseModel;
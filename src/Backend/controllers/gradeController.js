'use strict';

/**
 * Grade controller: HTTP layer for student grades.
 *
 * Conventions (shared with the rest of the cleaned backend):
 *  - Success: { success: true, data } or { success: true, message }.
 *  - Failures are thrown as HttpError; Express 5 forwards rejected promises to
 *    the global error handler, so handlers have no try/catch.
 *  - The model owns transactions; audit entries are written here, after commit.
 *
 * Grades are archived (archived_at set), never deleted, except for empty
 * assignments that have no scores.
 */

const GradeManageModel = require('../models/grademanageModel');
const HttpError = require('../../utils/httpError');
const { parseId } = require('../../utils/request');
const { audit } = require('../../utils/audit');
const { notifyGradesPosted } = require('../services/notification/notificationEvents');
const { checkStudentStanding } = require('../services/notification/standingWatcher');
const SectionModel = require('../models/sectionModel');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Turn known Postgres constraint errors into client errors; rethrow anything else. */
function translateDbError(error) {
  if (error?.code === '23514') {
    throw new HttpError(400, 'A grade value is outside the allowed range (Raw and Transmuted must be 60-100).');
  }
  if (error?.code === '23503') {
    throw new HttpError(400, 'The selected student, course, academic year, or semester does not exist.');
  }
  throw error;
}

/**
 * faculties.faculty_id of the signed-in user, or null (admins have no faculty
 * record). grades.faculty_id references faculty_id, so a user id must not be
 * used in its place.
 */
async function resolveFacultyId(req) {
  if (req.user?.faculty_id) return req.user.faculty_id;
  if (!req.user?.id) return null;
  return GradeManageModel.findFacultyIdByUserId(req.user.id);
}

const isExternal = (req) => req.user?.role === 'external';
const slotKey = (courseId, yearLevel, semesterId) =>
  `${Number(courseId)}-${Number(yearLevel)}-${Number(semesterId)}`;

/** The grade slots an external instructor may use for this student, or a 403. */
async function externalAllowedSlots(req, studentId) {
  const facultyId = req.user.faculty_id;
  if (!facultyId) throw new HttpError(403, 'No instructor record is linked to this account.');
  const slots = await SectionModel.getInstructorSlots(facultyId, studentId);
  if (slots.length === 0) throw new HttpError(403, 'You are not assigned to this student in the current term.');
  return new Set(slots.map((s) => slotKey(s.course_id, s.year_level, s.semester_id)));
}

/** Keeps only the allowed courses of a grade sheet, dropping empty semesters and years. */
function restrictGradeSheet(sheet, allowed) {
  const years = sheet.years
    .map((y) => ({
      ...y,
      semesters: y.semesters
        .map((s) => ({
          ...s,
          courses: s.courses.filter((c) => allowed.has(slotKey(c.courseId, y.yearLevel, s.semesterId))),
        }))
        .filter((s) => s.courses.length > 0),
    }))
    .filter((y) => y.semesters.length > 0);
  return { ...sheet, years };
}

/** One history entry per grade that actually changed, with old and new values. */
async function auditGradeChanges(req, studentId, before, after) {
  const strip = ({ grade_id, ...rest }) => rest;
  const beforeByKey = new Map(before.map((r) => [`${r.course_id}-${r.year_level}`, r]));

  for (const row of after) {
    const old = beforeByKey.get(`${row.course_id}-${row.year_level}`) ?? null;
    const oldValues = old ? strip(old) : null;
    const newValues = strip(row);
    if (oldValues && JSON.stringify(oldValues) === JSON.stringify(newValues)) continue;

    await audit(req, {
      tableName: 'grades',
      recordId: row.grade_id,
      action: old ? 'GRADE_UPDATED' : 'GRADE_CREATED',
      oldValues,
      newValues: { student_id: studentId, by_role: req.user.role, ...newValues },
    });
  }
}

/** Checks each chosen section offers the course this term. null/'' means the home section. */
async function normalizeSectionChoices(grades) {
  const offers = new Map();
  for (const g of grades) {
    if (g.sectionAssignmentId === undefined) continue; // not sent: leave as is
    if (g.sectionAssignmentId === null || g.sectionAssignmentId === '') { g.sectionAssignmentId = null; continue; }
    const courseId = Number(g.courseId);
    if (!offers.has(courseId)) offers.set(courseId, await SectionModel.getSectionsOfferingCourse(courseId));
    const match = offers.get(courseId).find((s) => Number(s.assignment_id) === Number(g.sectionAssignmentId));
    if (!match || Number(match.semester_id) !== Number(g.semesterId)) {
      throw new HttpError(400, 'The selected section does not offer this course in this semester.');
    }
    g.sectionAssignmentId = match.assignment_id;
  }
}

// ---------------------------------------------------------------------------
// Handlers: reading
// ---------------------------------------------------------------------------

/** GET /courses/gradable */
exports.getGradableCourses = async (req, res) => {
  const courses = await GradeManageModel.getGradableCourses();
  res.status(200).json({ success: true, data: courses });
};

/** GET /students/:id/grades */
exports.getStudentGrades = async (req, res) => {
  const studentId = parseId(req.params.id);
  const allowed = isExternal(req) ? await externalAllowedSlots(req, studentId) : null;

  const gradeSheet = await GradeManageModel.getGradeSheet(studentId);
  if (!gradeSheet) {
    throw new HttpError(
      404,
      'No curriculum/enrollment record found for this student, so a grade sheet could not be built.'
    );
  }

  res.status(200).json({ success: true, data: allowed ? restrictGradeSheet(gradeSheet, allowed) : gradeSheet });
};

/** GET /students/:id/gradable-courses  Curriculum courses with prerequisite and pass status. */
exports.getGradableCoursesForStudent = async (req, res) => {
  const studentId = parseId(req.params.id);

  const [courses, curriculumYearMap, passedMap] = await Promise.all([
    GradeManageModel.getGradableCourses(),
    GradeManageModel.getCurriculumYearLevelMap(studentId),
    GradeManageModel.getCoursePassedMap(studentId),
  ]);

  const inCurriculum = courses.filter((c) => curriculumYearMap.has(c.courseId));
  const eligibility = await GradeManageModel.checkPrerequisiteEligibility(
    studentId,
    inCurriculum.map((c) => c.courseId)
  );

  const data = inCurriculum.map((course) => {
    const e = eligibility.get(course.courseId) || { eligible: true, missing: [], missingIds: [] };
    return {
      ...course,
      curriculumYearLevel: curriculumYearMap.get(course.courseId),
      alreadyPassed: passedMap.get(course.courseId) === true,
      prereqEligible: e.eligible,
      prereqMissing: e.missing,
      prereqMissingIds: e.missingIds,
    };
  });

  res.status(200).json({ success: true, data });
};

/** GET /students/:id/grades/archived */
exports.getArchivedStudentGrades = async (req, res) => {
  const studentId = parseId(req.params.id);
  const archived = await GradeManageModel.getArchivedGradesForStudent(studentId);
  res.status(200).json({ success: true, data: archived });
};

// ---------------------------------------------------------------------------
// Handlers: writing
// ---------------------------------------------------------------------------

/** PUT /students/:id/grades  Body: { semester_id, grades: [...] }. All entries save, or none. */
exports.updateStudentGrades = async (req, res) => {
  const studentId = parseId(req.params.id);
  const { semester_id: semesterId, grades } = req.body ?? {};

  if (!Array.isArray(grades) || grades.length === 0) {
    throw new HttpError(400, 'At least one grade entry is required.');
  }
  if (!semesterId) {
    throw new HttpError(400, 'semester_id is required.');
  }
  if (grades.some((g) => Number(g?.semesterId) !== Number(semesterId))) {
    throw new HttpError(400, 'All grade entries must belong to the supplied semester_id.');
  }

  if (isExternal(req)) {
    const allowed = await externalAllowedSlots(req, studentId);
    if (grades.some((g) => !allowed.has(slotKey(g?.courseId, g?.yearLevel, g?.semesterId)))) {
      throw new HttpError(403, 'You can only grade courses you are assigned to in your current sections.');
    }
    const eligibility = await GradeManageModel.checkPrerequisiteEligibility(
      studentId, grades.map((g) => Number(g.courseId))
    );
    if ([...eligibility.values()].some((e) => !e.eligible)) {
      throw new HttpError(403, 'A prerequisite for one of these courses has not been passed. Ask a CPT administrator.');
    }
    grades.forEach((g) => { delete g.sectionAssignmentId; }); 
  }

    else {
    await normalizeSectionChoices(grades);
  }

  const courseIds = [...new Set(grades.map((g) => Number(g.courseId)))];
  const before = await GradeManageModel.getGradeSnapshots(studentId, Number(semesterId), courseIds);

  const facultyId = await resolveFacultyId(req);
  const saved = await GradeManageModel.saveGrades(studentId, facultyId, grades).catch(translateDbError);

  const after = await GradeManageModel.getGradeSnapshots(studentId, Number(semesterId), courseIds);
  await auditGradeChanges(req, studentId, before, after);

  // Waiving a prerequisite is an exception worth a permanent record.
  for (const entry of saved.filter((s) => s.missingPrereqIds.length > 0)) {
    await audit(req, {
      tableName: 'grades',
      recordId: entry.gradeId,
      action: 'PREREQ_OVERRIDE',
      oldValues: null,
      newValues: {
        student_id: studentId,
        course_id: entry.courseId,
        course_code: entry.courseCode,
        year_level: entry.yearLevel,
        semester_id: entry.semesterId,
        missing_prereq_ids: entry.missingPrereqIds,
        missing_prereqs: entry.missingPrereqCodes,
      },
    });
  }

  notifyGradesPosted(studentId); // background; never throws; one per student per day
  checkStudentStanding(studentId); // background; tells staff/student if standing changed

  res.status(200).json({ success: true, message: 'Student grades updated successfully.' });
};

/**
 * DELETE /students/:id/grades/:courseId/empty?yearLevel=&semesterId=
 * Removes an assignment that has no grades saved. Succeeds even if it was already
 * gone. A course with saved grades is kept (409): it has to be archived instead.
 */
exports.deleteEmptyStudentGrade = async (req, res) => {
  const studentId = parseId(req.params.id);
  const courseId = parseId(req.params.courseId);
  const { yearLevel, semesterId } = req.query;

  if (!yearLevel || !semesterId) {
    throw new HttpError(400, 'yearLevel and semesterId are required.');
  }

  const { deleted, hasGrades } = await GradeManageModel.deleteEmptyAssignment(
    studentId, courseId, parseId(yearLevel), parseId(semesterId)
  );

  if (!deleted && hasGrades) {
    throw new HttpError(
      409,
      'This course still has saved grades. Save your changes first if you cleared them, or archive it instead.'
    );
  }

  res.status(200).json({ success: true, message: deleted ? 'Course deleted.' : 'Course already empty.' });
};

/** POST /students/:id/grades/:courseId/archive?gradeId=  Body: { reason } */
exports.archiveStudentGrade = async (req, res) => {
  const studentId = parseId(req.params.id);
  const { gradeId } = req.query;
  const reason = String(req.body?.reason ?? '').trim();

  if (!gradeId) throw new HttpError(400, 'gradeId is required.');
  if (!reason) throw new HttpError(400, 'A reason is required to archive a grade.');

  const archived = await GradeManageModel.archiveGradeById(parseId(gradeId), { reason, studentId });
  if (!archived) throw new HttpError(400, 'Grade not found or already archived.');

  await audit(req, {
    tableName: 'grades',
    recordId: archived.grade_id,
    action: 'GRADE_ARCHIVED',
    oldValues: null,
    newValues: {
      student_id: archived.student_id,
      course_id: archived.course_id,
      course_code: archived.course_code,
      year_level: archived.year_level,
      semester_id: archived.semester_id,
      reason,
    },
  });

  res.status(200).json({ success: true, message: 'Grade archived successfully.' });
};

/** POST /students/:id/grades/:courseId/restore?gradeId= */
exports.restoreStudentGrade = async (req, res) => {
  const studentId = parseId(req.params.id);
  const { gradeId } = req.query;

  if (!gradeId) throw new HttpError(400, 'gradeId is required.');

  const restored = await GradeManageModel.restoreGradeById(parseId(gradeId), { studentId });
  if (!restored) throw new HttpError(400, 'Grade not found or is not archived.');

  await audit(req, {
    tableName: 'grades',
    recordId: restored.grade_id,
    action: 'GRADE_RESTORED',
    oldValues: null,
    newValues: {
      student_id: restored.student_id,
      course_id: restored.course_id,
      course_code: restored.course_code,
      year_level: restored.year_level,
      semester_id: restored.semester_id,
    },
  });

  res.status(200).json({ success: true, message: 'Grade restored successfully.' });
};

  /** GET /courses/:courseId/sections  Current-term sections offering this course. */
exports.getCourseSections = async (req, res) => {
    const data = await SectionModel.getSectionsOfferingCourse(parseId(req.params.courseId));
    res.status(200).json({ success: true, data });
};
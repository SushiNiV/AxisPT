import React, { useState, useEffect } from 'react';
import { BiUserCheck } from 'react-icons/bi';
import Dropdown from '../../../Components/shared/Dropdown';
import ConfirmationModal from '../../../Components/shared/ConfirmationModal';
import Modal from '../../../Components/ui/Modal';
import Button from '../../../Components/ui/Button';

const API = process.env.REACT_APP_API_URL;

/**
 * Options for one course: its instructor list (set on the Courses page), plus anyone
 * already assigned who is no longer on that list, so their name still shows.
 * Saving keeps that second group out: the server only accepts listed instructors.
 * Dropdown hides options whose value is '', so "None" uses the value 'none'.
 */
const NONE = 'none';

const optionsFor = (course) => {
  const seen = new Set();
  const options = [{ value: NONE, label: 'None' }];
  (course.eligible || []).forEach((f) => {
    seen.add(f.faculty_id);
    options.push({ value: String(f.faculty_id), label: `${f.name}${f.is_external ? ' (External)' : ''}` });
  });
  [...(course.lecture || []), ...(course.laboratory || [])].forEach((f) => {
    if (seen.has(f.faculty_id)) return;
    seen.add(f.faculty_id);
    options.push({ value: String(f.faculty_id), label: `${f.name} (not on course list)` });
  });
  return options;
};

const toPick = (val) => (val === NONE || val === '' ? [] : [Number(val)]);

/**
 * One modal per section: one lecture instructor per course and, when the course has
 * lab units, one laboratory instructor. One save for the whole section.
 * Props: section (row with assignment_id, section_name), onClose, onSuccess.
 */
function AddInstructor({ section, onClose, onSuccess }) {
  const [courses, setCourses] = useState([]);
  const [picks, setPicks] = useState({}); // { [course_id]: { lecture: [id?], laboratory: [id?] } }
  const [same, setSame] = useState({}); // { [course_id]: true } = lab instructor is the lecture instructor
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [alertState, setAlertState] = useState({ isOpen: false });
  const [successOpen, setSuccessOpen] = useState(false);

  const openAlert = (title, message, variant = 'danger') =>
    setAlertState({ isOpen: true, title, message, variant });
  const closeAlert = () => setAlertState({ isOpen: false });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API}/portal/section-assignments/${section.assignment_id}/courses`);
        const data = await res.json();
        if (cancelled) return;
        if (!data.success) throw new Error(data.message || 'Could not load courses.');

        setCourses(data.data);
        const initial = {};
        data.data.forEach((c) => {
          initial[c.course_id] = {
            lecture: c.lecture.map((i) => i.faculty_id).slice(0, 1),
            laboratory: c.laboratory.map((i) => i.faculty_id).slice(0, 1),
          };
        });
        setPicks(initial);
        // Start ticked when lecture and lab already match (or both are empty).
        const sameInit = {};
        data.data.forEach((c) => {
          const lec = initial[c.course_id].lecture[0];
          const lab = initial[c.course_id].laboratory[0];
          sameInit[c.course_id] = lec === lab;
        });
        setSame(sameInit);
      } catch (err) {
        if (!cancelled) openAlert('Load Failed', err.message || 'Could not load this section.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [section.assignment_id]);

  const setRole = (courseId, role, ids) => {
    setIsDirty(true);
    setPicks((p) => ({ ...p, [courseId]: { ...p[courseId], [role]: ids } }));
  };

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      const res = await fetch(`${API}/portal/section-assignments/${section.assignment_id}/faculty`, {
        method: 'PUT',
        body: JSON.stringify({
          courses: courses.map((c) => ({
            courseId: c.course_id,
            lecture: picks[c.course_id]?.lecture ?? [],
            // Server rejects lab instructors on courses with no lab units.
            laboratory: Number(c.lab_units) > 0
              ? (same[c.course_id] ? (picks[c.course_id]?.lecture ?? []) : (picks[c.course_id]?.laboratory ?? []))
              : [],
          })),
        }),
      });
      const data = await res.json();
      if (data.success) { setIsDirty(false); setSuccessOpen(true); }
      else openAlert('Save Failed', data.message || 'Failed to save instructors.');
    } catch (err) {
      console.error('Error saving instructors:', err);
      openAlert('Connection Error', 'An unexpected error occurred. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={true}
        onClose={onClose}
        title="Assign Instructors"
        description={`Instructors for ${section.section_name}.`}
        icon={<BiUserCheck className="text-2xl" />}
        loading={isSubmitting}
        isDirty={isDirty}
        footer={({ requestClose }) => (
          <>
            <Button type="button" variant="secondary" onClick={requestClose} disabled={isSubmitting}>Cancel</Button>
            <Button
              type="button"
              variant="primary"
              onClick={handleSubmit}
              loading={isSubmitting}
              disabled={!isDirty || courses.length === 0}
            >
              {isSubmitting ? 'Saving...' : 'Save Instructors'}
            </Button>
          </>
        )}
      >
        {loading ? (
          <p className="text-sm text-ink-2">Loading...</p>
        ) : courses.length === 0 ? (
          <p className="text-sm text-ink-2">
            No courses match this section's year level and semester in its curriculum.
          </p>
        ) : (
          <div className="space-y-6">
            {courses.map((c) => {
              const options = optionsFor(c);
              return (
                <div key={c.course_id} className="space-y-3 rounded-ctl p-3 ring-1 ring-line">
                  <div>
                    <div className="text-sm font-semibold text-ink">{c.course_code}</div>
                    <div className="text-xs text-ink-2">{c.course_name}</div>
                  </div>
                  {options.length <= 1 && (
                    <p className="text-xs text-ink-3">
                      No instructors are set for this course yet. Add them on the Courses page.
                    </p>
                  )}
                  <div className="space-y-1.5">
                    <label className="block text-sm font-medium text-ink">Lecture</label>
                    <Dropdown
                      options={options}
                      value={String(picks[c.course_id]?.lecture?.[0] ?? '')}
                      onChange={(val) => setRole(c.course_id, 'lecture', toPick(val))}
                      placeholder="Select lecture instructor"
                      disabled={options.length <= 1}
                    />
                  </div>
                  {Number(c.lab_units) > 0 && (
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand"
                        checked={!!same[c.course_id]}
                        disabled={options.length <= 1}
                        onChange={(e) => { setIsDirty(true); setSame((m) => ({ ...m, [c.course_id]: e.target.checked })); }}
                      />
                      Same instructor for laboratory
                    </label>
                  )}
                  {Number(c.lab_units) > 0 && !same[c.course_id] && (
                    <div className="space-y-1.5">
                      <label className="block text-sm font-medium text-ink">Laboratory</label>
                      <Dropdown
                        options={options}
                        value={String(picks[c.course_id]?.laboratory?.[0] ?? '')}
                        onChange={(val) => setRole(c.course_id, 'laboratory', toPick(val))}
                        placeholder="Select laboratory instructor"
                        disabled={options.length <= 1}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <ConfirmationModal
        isOpen={successOpen}
        title="Instructors Updated"
        summary="The section's instructors have been saved."
        variant="success"
        isAlert={true}
        onConfirm={() => { setSuccessOpen(false); onSuccess(); }}
        onCancel={() => { setSuccessOpen(false); onSuccess(); }}
      />
      <ConfirmationModal
        isOpen={alertState.isOpen}
        title={alertState.title}
        message={alertState.message}
        variant={alertState.variant}
        isAlert={true}
        onConfirm={closeAlert}
        onCancel={closeAlert}
      />
    </>
  );
}

export default AddInstructor;
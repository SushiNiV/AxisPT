import React, { useState, useEffect, useMemo } from 'react';
import { BiUserCheck } from 'react-icons/bi';
import MultiSelect from '../../../Components/shared/MultiSelect';
import ConfirmationModal from '../../../Components/shared/ConfirmationModal';
import Modal from '../../../Components/ui/Modal';
import Button from '../../../Components/ui/Button';

const API = process.env.REACT_APP_API_URL;

const facultyLabel = (f) =>
  `${f.last_name}, ${f.first_name}${f.middle_name ? ` ${f.middle_name.charAt(0)}.` : ''}`;

/**
 * Who may teach this course. Sections can only pick from this list.
 * Props: course (row with course_id, course_code, course_name), onClose, onSuccess.
 */
function AddCourseInstructor({ course, onClose, onSuccess }) {
  const [detail, setDetail] = useState(null);
  const [ids, setIds] = useState([]);
  const [faculties, setFaculties] = useState([]);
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
        const [cRes, fRes] = await Promise.all([
          fetch(`${API}/portal/courses/${course.course_id}`),
          fetch(`${API}/portal/faculties/assignable`),
        ]);
        const [cData, fData] = await Promise.all([cRes.json(), fRes.json()]);
        if (cancelled) return;
        if (!cData.success) throw new Error(cData.message || 'Could not load the course.');
        if (!fData.success) throw new Error(fData.message || 'Could not load instructors.');
        setDetail(cData.data);
        setIds(cData.data.instructors || []);
        setFaculties(fData.data);
      } catch (err) {
        if (!cancelled) openAlert('Load Failed', err.message || 'Could not load this course.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [course.course_id]);

  const options = useMemo(
    () => faculties.map((f) => ({
      value: f.faculty_id,
      label: facultyLabel(f),
      group: f.is_external ? 'External' : 'Staff',
    })),
    [faculties]
  );

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      // Fields left out of the body keep their current value on the server.
      const res = await fetch(`${API}/portal/courses/${course.course_id}`, {
        method: 'PUT',
        body: JSON.stringify({
          course_code: detail.course_code,
          course_name: detail.course_name,
          instructors: ids,
        }),
      });
      const data = await res.json();
      if (data.success) { setIsDirty(false); setSuccessOpen(true); }
      else openAlert('Save Failed', data.message || 'Failed to save instructors.');
    } catch (err) {
      console.error('Error saving course instructors:', err);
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
        title="Course Instructors"
        description={`${course.course_code} — ${course.course_name}`}
        icon={<BiUserCheck className="text-2xl" />}
        loading={isSubmitting}
        isDirty={isDirty}
        footer={({ requestClose }) => (
          <>
            <Button type="button" variant="secondary" onClick={requestClose} disabled={isSubmitting}>Cancel</Button>
            <Button type="button" variant="primary" onClick={handleSubmit} loading={isSubmitting} disabled={!isDirty || !detail}>
              {isSubmitting ? 'Saving...' : 'Save Instructors'}
            </Button>
          </>
        )}
      >
        {loading ? (
          <p className="text-sm text-ink-2">Loading...</p>
        ) : !detail ? null : (
          <div className="space-y-2">
            <label className="block text-sm font-medium text-ink">Instructors who can teach this course</label>
            <MultiSelect
              options={options}
              value={ids}
              onChange={(next) => { setIsDirty(true); setIds(next); }}
              placeholder="Select instructors"
            />
            <p className="text-xs text-ink-3">
              Sections can only assign instructors from this list. An instructor can't be removed
              while a current-term section still uses them.
            </p>
          </div>
        )}
      </Modal>

      <ConfirmationModal
        isOpen={successOpen}
        title="Instructors Updated"
        summary="The course's instructors have been saved."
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

export default AddCourseInstructor;
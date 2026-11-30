import React, { useEffect, useState } from 'react';

const YEAR = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', 5: '5th' };

function EDashboard() {
  const [state, setState] = useState({ data: null, error: null, loading: true });

  useEffect(() => {
    const token = sessionStorage.getItem('token') || localStorage.getItem('token');
    fetch(`${process.env.REACT_APP_API_URL}/portal/external/sections`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) throw new Error(json?.message || 'Could not load your sections.');
        setState({ data: json.data, error: null, loading: false });
      })
      .catch((e) => setState({ data: null, error: e.message, loading: false }));
  }, []);

  const { data, error, loading } = state;

  return (
    <div className="space-y-4 p-4">
      <h1 className="font-display text-xl font-semibold text-ink">My sections</h1>
      {loading && <p className="text-sm text-ink-3">Loading…</p>}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      {data && data.length === 0 && (
        <p className="text-sm text-ink-3">You are not assigned to any section this term.</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {(data || []).map((s) => (
          <section key={s.assignment_id} className="rounded-panel border !border-line bg-surface p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold text-ink">{s.section_name}</h2>
              <span className="text-xs text-ink-3">{s.student_count} students</span>
            </div>
            <p className="text-sm text-ink-2">
              {s.program_abbr} · {YEAR[s.year_level] ?? s.year_level} year · {s.semester_label} · {s.year_label}
            </p>
            <p className="text-xs text-ink-3">Adviser: {s.adviser_name || 'None'}</p>
            <ul className="mt-2 space-y-1 text-sm">
              {(s.courses || []).map((c) => (
                <li key={`${c.course_id}-${c.role}-${c.instructor}`} className="flex justify-between gap-2">
                  <span className="text-ink">
                    {c.course_code} <span className="text-ink-3">({c.role === 'laboratory' ? 'Lab' : 'Lec'})</span>
                  </span>
                  <span className={c.mine ? 'font-medium text-brand-ink' : 'text-ink-2'}>
                    {c.mine ? 'You' : c.instructor}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

export default EDashboard;
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { BiChevronDown, BiCheck, BiX } from 'react-icons/bi';
import cx from '../ui/Cx';

/**
 * Chip-based multi-select. The list opens inline (no portal), so it is safe
 * inside a scrolling modal.
 * options: [{ value, label, group? }]   value: array of values
 */
function MultiSelect({ options = [], value = [], onChange, placeholder = 'Select instructors', disabled = false }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const panelRef = useRef(null);

  // Scroll the open list into view so it is never hidden below the modal edge.
  useEffect(() => {
    if (open) panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open, value.length]);

  const selected = useMemo(() => new Set(value.map(String)), [value]);
  const byValue = useMemo(() => new Map(options.map((o) => [String(o.value), o])), [options]);

  const toggle = (v) => {
    const key = String(v);
    onChange(selected.has(key) ? value.filter((x) => String(x) !== key) : [...value, v]);
  };

  const q = query.trim().toLowerCase();
  const visible = options.filter((o) => !q || o.label.toLowerCase().includes(q));
  const groups = [...new Set(visible.map((o) => o.group || ''))];

  return (
    <div className="w-full">
      <div
        className={cx(
          'flex min-h-12 w-full flex-wrap items-center gap-1.5 rounded-ctl bg-surface-2 px-2.5 py-1.5 ring-1 ring-line-strong',
          open && 'bg-surface ring-2 ring-brand/40',
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
        )}
        onClick={() => !disabled && setOpen((o) => !o)}
      >
        {value.length === 0 && <span className="px-1 text-base text-ink-3">{placeholder}</span>}
        {value.map((v) => (
          <span key={v} className="flex items-center gap-1 rounded-md bg-brand/10 px-2 py-1 text-sm text-brand-ink">
            <span className="truncate">{byValue.get(String(v))?.label ?? `#${v}`}</span>
            {!disabled && (
              <button
                type="button"
                aria-label="Remove"
                onClick={(e) => { e.stopPropagation(); toggle(v); }}
              >
                <BiX className="text-base" />
              </button>
            )}
          </span>
        ))}
        <BiChevronDown className={cx('ml-auto shrink-0 text-xl text-ink-3 transition-transform', open && 'rotate-180')} />
      </div>

      {open && !disabled && (
        <div ref={panelRef} className="mb-2 mt-1 scroll-mb-4 rounded-ctl bg-surface p-1 shadow-xl ring-1 ring-line-strong">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search..."
            className="mb-1 h-9 w-full rounded-md bg-surface-2 px-3 text-sm text-ink outline-none"
          />
          <div className="max-h-52 overflow-y-auto">
            {visible.length === 0 && <div className="px-3 py-2 text-sm text-ink-3">No matches</div>}
            {groups.map((g) => (
              <div key={g}>
                {g && <div className="px-3 pb-1 pt-2 text-xs font-semibold text-ink-3">{g}</div>}
                {visible.filter((o) => (o.group || '') === g).map((o) => {
                  const on = selected.has(String(o.value));
                  return (
                    <div
                      key={o.value}
                      role="option"
                      aria-selected={on}
                      onClick={() => toggle(o.value)}
                      className={cx(
                        'flex cursor-pointer items-center justify-between rounded-md px-3 py-2 text-sm',
                        on ? 'bg-brand text-brand-on' : 'text-ink hover:bg-surface-2'
                      )}
                    >
                      <span className="truncate">{o.label}</span>
                      {on && <BiCheck className="shrink-0 text-lg" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default MultiSelect;
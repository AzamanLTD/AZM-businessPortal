import React from 'react';
import { Button } from '@/components/instrument';
import { DAYS, DAY_CHOICES, DAY_LABELS } from '@/lib/weekHours';

/** The seven days of a branch, one row each. `value` is a week from parseWeek(). */
export default function WeekHoursFields({ value, onChange }) {
  const setDay = (d, patch) => onChange({ ...value, [d]: { ...value[d], ...patch } });
  const monday = JSON.stringify(value.mon);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, minHeight: 36 }}>
        <span className="i-label">Opening hours</span>
        {value.mon.mode !== 'unsaid' && DAYS.some((d) => JSON.stringify(value[d]) !== monday) && (
          <Button size="sm" variant="ghost" onClick={() => onChange(Object.fromEntries(DAYS.map((d) => [d, { ...value.mon }])))}>Same as Monday, every day</Button>
        )}
      </div>
      {DAYS.map((d) => (
        <div key={d} className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minHeight: 40 }}>
          <span style={{ width: 88, color: 'var(--text-2)' }}>{DAY_LABELS[d]}</span>
          <select className="i-input" style={{ width: 160, cursor: 'pointer', appearance: 'auto' }} aria-label={`${DAY_LABELS[d]} hours`} value={value[d].mode} onChange={(e) => setDay(d, { mode: e.target.value })}>
            {DAY_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          {value[d].mode === 'times' && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <input type="time" className="i-input i-num" style={{ width: 128, padding: '0 8px' }} aria-label={`${DAY_LABELS[d]} opens`} value={value[d].open} onChange={(e) => setDay(d, { open: e.target.value })} />
              <span className="i-small">to</span>
              <input type="time" className="i-input i-num" style={{ width: 128, padding: '0 8px' }} aria-label={`${DAY_LABELS[d]} closes`} value={value[d].close} onChange={(e) => setDay(d, { close: e.target.value })} />
            </span>
          )}
        </div>
      ))}
      <span className="i-small">A day marked "Not said" shows customers no hours for it. A closing time earlier than the opening time runs past midnight.</span>
    </div>
  );
}

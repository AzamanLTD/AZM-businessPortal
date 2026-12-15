/**
 * The 2D and 3D choice every twin offers. 3D is disabled, with the reason on
 * hover, when the twin's blocker says it may not show; 2D is always there.
 */
import { TWIN_BLOCKER_TEXT } from './twinBlocker';

const chip = (on) => ({
  display: 'inline-flex', alignItems: 'center', height: 'var(--h-sm)', padding: '0 14px', borderRadius: 'var(--rp)', cursor: 'pointer',
  whiteSpace: 'nowrap', font: '500 13px/1 var(--font)', border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});

export default function TwinViewToggle({ label, view, blocker, onChange, what = 'See this in 3D' }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 6 }}>
      <button type="button" style={chip(view === '2d')} aria-pressed={view === '2d'} onClick={() => onChange('2d')}>2D</button>
      <button
        type="button"
        style={{ ...chip(view === '3d' && !blocker), opacity: blocker ? 0.55 : 1, cursor: blocker ? 'not-allowed' : 'pointer' }}
        aria-pressed={view === '3d' && !blocker}
        disabled={Boolean(blocker)}
        title={blocker ? TWIN_BLOCKER_TEXT[blocker] : what}
        onClick={() => onChange('3d')}
      >
        3D
      </button>
    </div>
  );
}

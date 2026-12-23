/**
 * The keyboard and screen-reader way into a 3D twin: the same things the scene
 * shows, as a plain list of buttons. The canvas is a picture; this is the
 * control. Each twin passes what it draws (`items`: id, label, and `spoken`,
 * the sentence a screen reader hears, with an unknown state said as unknown).
 * It stays closed until opened, so the picture is not crowded, but it is
 * always in the page while the 3D view is on.
 */
import { useId } from 'react';

export default function TwinList({ label, items, selectedId = null, onSelect, testId = 'twin-list' }) {
  const id = useId();
  if (!items || items.length === 0) return null;
  return (
    <details data-testid={testId} style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer', font: '500 13px/1.4 var(--font)', color: 'var(--text-2)' }}>
        {label} as a list ({items.length})
      </summary>
      <ul aria-labelledby={id} style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <li id={id} hidden>{label}</li>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={item.id === selectedId}
              aria-label={item.spoken}
              data-known={item.known === false ? 'false' : 'true'}
              onClick={() => onSelect?.(item.id)}
              style={{
                font: '500 13px/1 var(--font)', padding: '6px 10px', borderRadius: 'var(--rp)', cursor: 'pointer',
                border: `1px solid ${item.id === selectedId ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
                background: item.id === selectedId ? 'var(--accent-soft)' : 'var(--surface)',
                color: item.known === false ? 'var(--text-3)' : 'var(--text)',
              }}
            >
              {item.label}{item.known === false ? ' —' : ''}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

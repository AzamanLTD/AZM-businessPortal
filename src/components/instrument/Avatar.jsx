import { safeImageUrl } from '@/lib/safeUrl';

// `squircle` draws it house-shaped, as people are drawn on newer pages.
// The photo is server data: only a source an image may safely load is used.
export function Avatar({ name, size = 32, src: given, squircle = false }) {
  const borderRadius = squircle ? '32%' : '50%';
  const initial = (name?.[0] || '?').toUpperCase();
  const src = safeImageUrl(given);
  return src ? (
    <img src={src} alt={name || ''} style={{ width: size, height: size, flex: 'none', borderRadius, objectFit: 'cover' }} />
  ) : (
    <div aria-hidden={name ? undefined : true} style={{
      width: size, height: size, flex: 'none', borderRadius, display: 'grid', placeItems: 'center',
      background: 'var(--surface-sunk)', color: 'var(--text-2)', fontWeight: 600, fontSize: Math.max(13, Math.round(size * 0.4)),
    }}>{initial}</div>
  );
}

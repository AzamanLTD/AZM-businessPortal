import { safeImageUrl } from '@/lib/safeUrl';

// The photo is server data: only a source an image may safely load is used.
export function Avatar({ name, size = 32, src: given }) {
  const initial = (name?.[0] || '?').toUpperCase();
  const src = safeImageUrl(given);
  return src ? (
    <img src={src} alt={name || ''} style={{ width: size, height: size, flex: 'none', borderRadius: '50%', objectFit: 'cover' }} />
  ) : (
    <div aria-hidden={name ? undefined : true} style={{
      width: size, height: size, flex: 'none', borderRadius: '50%', display: 'grid', placeItems: 'center',
      background: 'var(--surface-sunk)', color: 'var(--text-2)', fontWeight: 600, fontSize: Math.max(13, Math.round(size * 0.4)),
    }}>{initial}</div>
  );
}

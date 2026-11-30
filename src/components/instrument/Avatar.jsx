import { safeImageUrl } from '@/lib/safeUrl';

// The photo is server data: only a source an image may safely load is used.
export function Avatar({ name, size = 32, src: given }) {
  const initial = name?.[0] || '?';
  const src = safeImageUrl(given);
  return src ? (
    <img src={src} alt={name || ''} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover' }} />
  ) : (
    <div style={{
      width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center',
      background: 'var(--accent)', color: 'var(--accent-text)', fontWeight: 700, fontSize: size * 0.4,
    }}>{initial}</div>
  );
}

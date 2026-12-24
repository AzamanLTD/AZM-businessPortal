/**
 * A product as it will hang on the story in the app: the shop's own swing tag,
 * with the product's picture on white between two bands of the shop's colour,
 * its name and its cedi price. Several products choose between themselves with
 * the small pictures below, as they do in the app.
 */
import { useState } from 'react';
import { Image as ImageIcon, ShoppingBag } from '@/components/icons';
import { ghs } from '@/lib/growthShared';
import { safeImageUrl } from '@/lib/safeUrl';
import { storyTones } from '@/lib/storyFrame';

const squircle = (radius) => ({ borderRadius: radius, cornerShape: 'squircle' });
const cover = { width: '100%', height: '100%', objectFit: 'cover', display: 'block' };

/** `photo` is the shop's own (an object URL). It leads the first product's pictures. */
export default function StoryProductPreview({ business, items, picture, photo }) {
  const [looking, setLooking] = useState(null);
  const item = items.find((i) => i.id === looking) ?? (photo ? null : items.find((i) => i.pictures.includes(picture))) ?? items[0];
  const own = photo && item === items[0] ? photo : null;
  const src = own ?? safeImageUrl(item.pictures.includes(picture) ? picture : item.pictures[0]);
  const pictures = item.pictures.length + (own ? 1 : 0);
  const { ground, shop, ink } = storyTones(business);

  return (
    <div data-testid="story-frame" style={{ width: '100%', maxWidth: 320, margin: '0 auto', padding: '14px 18px 18px', background: ground, ...squircle(32) }}>
      <svg aria-hidden="true" viewBox="0 0 40 26" width="40" height="26" style={{ display: 'block', margin: '0 auto' }}>
        <circle cx="20" cy="4" r="3" fill="#ffffff" />
        <path d="M20 4 16 26M20 4l4 22" stroke="#ffffff" strokeWidth="1.5" />
      </svg>
      <div style={{ background: shop, color: ink, overflow: 'hidden', boxShadow: '0 10px 24px rgb(0 0 0 / .28)', ...squircle(34) }}>
        <div aria-hidden="true" style={{ height: 30, display: 'grid', placeItems: 'center' }}>
          <span style={{ width: 12, height: 12, borderRadius: '50%', background: ground }} />
        </div>
        <div style={{ position: 'relative', height: 220, padding: 8, background: '#ffffff' }}>
          <div style={{ height: '100%', overflow: 'hidden', opacity: item.note === 'Sold out' ? 0.45 : 1, ...squircle(24) }}>
            {src
              ? <img src={src} alt={item.name} referrerPolicy="no-referrer" style={cover} />
              : <span style={{ ...cover, display: 'grid', placeItems: 'center', color: '#5c5c60' }}><ImageIcon size={32} strokeWidth={1.75} /></span>}
          </div>
          {item.note && <span style={{ position: 'absolute', left: 18, top: 18, padding: '6px 12px', background: '#000000', color: '#ffffff', fontSize: 13, fontWeight: 700, ...squircle(14) }}>{item.note}</span>}
          {pictures > 1 && (
            <span aria-hidden="true" style={{ position: 'absolute', left: '50%', bottom: 18, transform: 'translateX(-50%)', display: 'flex', gap: 5, padding: '6px 9px', borderRadius: 99, background: 'rgb(0 0 0 / .55)' }}>
              {Array.from({ length: pictures }, (_, i) => <span key={i} style={{ width: i ? 6 : 14, height: 6, borderRadius: 99, background: i ? 'rgb(255 255 255 / .55)' : '#ffffff' }} />)}
            </span>
          )}
        </div>
        <div style={{ position: 'relative', padding: '14px 74px 18px 18px' }}>
          <div style={{ fontSize: 18, lineHeight: 1.2, fontWeight: 700, overflowWrap: 'anywhere' }}>{item.name}</div>
          <div style={{ fontSize: 26, lineHeight: 1.25, fontWeight: 800 }}>{ghs(item.priceGhs)}</div>
          <div style={{ marginTop: 6, fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{business.businessName}</div>
          <span aria-hidden="true" style={{ position: 'absolute', right: 16, bottom: 18, width: 44, height: 44, display: 'grid', placeItems: 'center', background: ink, color: shop, ...squircle(14) }}>
            <ShoppingBag size={22} strokeWidth={1.75} />
          </span>
        </div>
      </div>
      {items.length > 1 && (
        <div role="group" aria-label="Products on the story" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 12 }}>
          {items.map((one) => (
            <button
              key={`${one.kind}-${one.id}`} type="button" aria-label={`Show ${one.name}`} aria-pressed={one === item} onClick={() => setLooking(one.id)}
              style={{ width: 48, height: 48, padding: 3, border: `2px solid ${one === item ? '#ffffff' : 'transparent'}`, background: 'none', cursor: 'pointer', ...squircle(16) }}
            >
              {safeImageUrl(one.pictures[0])
                ? <img src={safeImageUrl(one.pictures[0])} alt="" referrerPolicy="no-referrer" style={{ ...cover, ...squircle(12) }} />
                : <span style={{ ...cover, display: 'grid', placeItems: 'center', color: '#ffffff' }}><ImageIcon size={18} strokeWidth={1.75} /></span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

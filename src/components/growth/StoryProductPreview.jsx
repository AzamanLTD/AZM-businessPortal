/**
 * What the shop is about to post, as people will see it in the app. A product
 * stands in one plain, square box on a calm ground, its name and price at the
 * bottom of the box, so nobody takes it for a photo. The choices and Buy come
 * when somebody taps the box. The shop's own words stand under it. Several
 * products follow each other within the story, as photos do.
 */
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Image as ImageIcon } from '@/components/icons';
import { ghs } from '@/lib/growthShared';
import { safeImageUrl } from '@/lib/safeUrl';
import { storySteps } from '@/lib/storiesApi';
import { useAzTier } from '@/stage/useAzTier';

const squircle = (size) => ({ borderRadius: size, cornerShape: 'squircle' });
const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
const arrow = { width: 44, height: 44, padding: 0, border: 0, display: 'grid', placeItems: 'center', background: 'none', color: 'inherit', cursor: 'pointer' };

/** The price as the app says it: a room is a night, a trip starts from. */
const priceWords = ({ kind, priceGhs }) => {
  if (priceGhs == null) return ghs(null);
  return kind === 'ROOM' ? `${ghs(priceGhs)} a night` : kind === 'TRIP' ? `from ${ghs(priceGhs)}` : ghs(priceGhs);
};

/** One calm colour out of the picture: so soft that nothing of it can be made out. */
function Ground({ src }) {
  return (
    <div aria-hidden="true" style={{ ...fill, overflow: 'hidden', background: '#3a3d42' }}>
      {src && <img src={src} alt="" referrerPolicy="no-referrer" style={{ ...fill, objectFit: 'cover', transform: 'scale(4)', filter: 'blur(40px) saturate(.8) brightness(.5)' }} />}
    </div>
  );
}

/** The product: its picture or video, square, and two lines. */
function Box({ item, children }) {
  return (
    <div data-testid="story-box" style={{ width: '82%', overflow: 'hidden', background: '#ffffff', color: '#111113', boxShadow: '0 12px 28px rgb(0 0 0 / .28)', ...squircle(30) }}>
      <div style={{ position: 'relative', aspectRatio: '1 / 1', display: 'grid', placeItems: 'center', background: '#f1f2f4', color: 'rgb(17 17 19 / .35)' }}>{children}</div>
      <div style={{ padding: '10px 16px 14px', lineHeight: 1.3, overflowWrap: 'anywhere' }}>
        <span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontSize: 15, fontWeight: 700 }}>{item.name}</span>
        <span style={{ display: 'block', fontSize: 14, opacity: 0.72 }}>{priceWords(item)}</span>
      </div>
    </div>
  );
}

/** `own` is the shop's own photo or video: { url, video }. `items` is empty for an ordinary story. */
export default function StoryProductPreview({ business, items, picture, own, words }) {
  const [tier] = useAzTier();
  const [at, setAt] = useState(0);
  const steps = storySteps(items, picture, own?.url);
  const index = Math.min(at, steps.length - 1);
  const { item, url } = steps[index];
  const isVideo = Boolean(own?.video) && index === 0;
  const src = url === own?.url ? url : safeImageUrl(url);
  const name = item?.name ?? 'Your story';
  const text = words.trim();
  const logo = safeImageUrl(business.logoUrl);
  // Square inside the box; an ordinary photo or video is shown whole on black in the app.
  const seen = { ...fill, objectFit: item ? 'cover' : 'contain', background: item ? undefined : '#000000' };
  const media = isVideo
    ? <video key={src} src={src} aria-label={name} muted loop playsInline autoPlay={tier !== 'still'} style={seen} />
    : src
      ? <img key={src} src={src} alt={name} referrerPolicy="no-referrer" style={seen} />
      : <span role="img" aria-label={`${name}, no picture`} style={{ display: 'grid', placeItems: 'center' }}><ImageIcon size={40} strokeWidth={1.5} /></span>;

  return (
    <div style={{ display: 'grid', justifyItems: 'center', gap: 8 }}>
      {/* The arrows stand beside the picture of the phone, not on it. */}
      <div data-testid="story-preview" style={{ width: '100%', display: 'grid', gridTemplateColumns: steps.length > 1 ? '44px minmax(0, 270px) 44px' : 'minmax(0, 270px)', alignItems: 'center', justifyContent: 'center' }}>
      {steps.length > 1 && (index > 0 ? <button type="button" aria-label="Product before" onClick={() => setAt(index - 1)} style={arrow}><ChevronLeft size={24} strokeWidth={1.75} /></button> : <span />)}
      <div style={{ position: 'relative', aspectRatio: '9 / 16', overflow: 'hidden', isolation: 'isolate', background: '#1c1c1e', color: '#ffffff', borderRadius: 30, cornerShape: 'squircle' }}>
        {item ? (
          <>
            <Ground key={src} src={isVideo ? safeImageUrl(item.pictures[0]) : src} />
            <div style={{ position: 'absolute', inset: '66px 0 64px', display: 'grid', placeItems: 'center' }}>
              <Box item={item}>{media}</Box>
            </div>
          </>
        ) : media}
        {/* A photo needs a shade for the words on it; the ground of a product is dark enough. */}
        {!item && <div aria-hidden="true" style={{ ...fill, pointerEvents: 'none', background: 'linear-gradient(to bottom, rgb(0 0 0 / .55), transparent 20%, transparent 58%, rgb(0 0 0 / .78))' }} />}

        <div style={{ position: 'absolute', left: 14, right: 14, top: 14 }}>
          <div aria-hidden="true" style={{ display: 'flex', gap: 3 }}>
            {steps.map((step, i) => <span key={i} style={{ flex: 1, height: 2.5, borderRadius: 9, background: i <= index ? '#ffffff' : 'rgb(255 255 255 / .4)' }} />)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <span aria-hidden="true" style={{ width: 30, height: 30, flex: 'none', overflow: 'hidden', display: 'grid', placeItems: 'center', background: '#3a3a3c', fontSize: 13, fontWeight: 700, borderRadius: 11, cornerShape: 'squircle' }}>
              {logo ? <img src={logo} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (business.businessName || '').charAt(0).toUpperCase()}
            </span>
            <span style={{ minWidth: 0, fontSize: 13, lineHeight: 1.25 }}>
              <span style={{ display: 'block', fontWeight: 700, overflowWrap: 'anywhere' }}>{business.businessName}</span>
              {item?.left && <span style={{ opacity: 0.85 }}>{item.left}</span>}
            </span>
          </div>
        </div>

        {text && (
          <div style={{ position: 'absolute', left: 18, right: 18, bottom: 16, maxHeight: item ? 40 : '38%', overflow: 'hidden', fontSize: item ? 14 : 15, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{text}</div>
        )}
      </div>
      {steps.length > 1 && (index < steps.length - 1 ? <button type="button" aria-label="Next product" onClick={() => setAt(index + 1)} style={arrow}><ChevronRight size={24} strokeWidth={1.75} /></button> : <span />)}
      </div>
      {item && <p className="i-small" style={{ margin: 0, textAlign: 'center', maxWidth: 300 }}>Tapping the box opens the choices and Buy.{steps.length > 1 ? ` Product ${index + 1} of ${steps.length}.` : ''}</p>}
    </div>
  );
}

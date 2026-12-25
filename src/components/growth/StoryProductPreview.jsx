/**
 * What the shop is about to post, as people will see it in the app: the picture
 * itself, whole and softly over a blurred copy of it, with the shop's words (or
 * the product's name and one line) over the lower shade. Nothing on it is
 * for buying: the price and the choices come when somebody taps the picture.
 * Several products follow each other within the story, as photos do.
 */
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Image as ImageIcon } from '@/components/icons';
import { safeImageUrl } from '@/lib/safeUrl';
import { storySteps } from '@/lib/storiesApi';
import { useAzTier } from '@/stage/useAzTier';

const FRAME = 9 / 16;
const CROP = 0.75; // a picture keeps at least this much when it fills the story
const SOFT = 'linear-gradient(to bottom, transparent, #000 7%, #000 93%, transparent)';
const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%' };
const arrow = { position: 'absolute', top: '50%', width: 44, height: 44, marginTop: -22, padding: 0, border: 0, display: 'grid', placeItems: 'center', background: 'none', color: '#ffffff', cursor: 'pointer', filter: 'drop-shadow(0 1px 3px rgb(0 0 0 / .7))' };

/** The picture over its own blurred ground; it fills the story when little is lost. */
function Photo({ src, name }) {
  const [shape, setShape] = useState(null);
  const fills = shape && Math.min(shape / FRAME, FRAME / shape) >= CROP;
  const soft = fills ? undefined : SOFT;
  return (
    <>
      <img src={src} alt="" aria-hidden="true" referrerPolicy="no-referrer" style={{ ...fill, objectFit: 'cover', transform: 'scale(1.25)', filter: 'blur(26px) brightness(.62)' }} />
      <div style={{ ...fill, display: 'grid', placeItems: 'center' }}>
        <img
          src={src} alt={name} referrerPolicy="no-referrer" data-fills={Boolean(fills)}
          onLoad={(e) => setShape(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || null)}
          style={fills ? { ...fill, objectFit: 'cover' } : { display: 'block', maxWidth: '100%', maxHeight: '100%', minWidth: shape > FRAME ? '100%' : undefined, WebkitMaskImage: soft, maskImage: soft }}
        />
      </div>
    </>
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

  return (
    <div style={{ display: 'grid', justifyItems: 'center', gap: 8 }}>
      <div data-testid="story-preview" style={{ position: 'relative', width: '100%', maxWidth: 270, aspectRatio: '9 / 16', overflow: 'hidden', isolation: 'isolate', background: '#1c1c1e', color: '#ffffff', borderRadius: 30, cornerShape: 'squircle' }}>
        {isVideo
          ? <video key={src} src={src} aria-label={name} muted loop playsInline autoPlay={tier !== 'still'} style={{ ...fill, objectFit: 'contain' }} />
          : src
            ? item
              ? <Photo key={src} src={src} name={name} />
              // An ordinary photo is shown whole on black in the app.
              : <img key={src} src={src} alt={name} referrerPolicy="no-referrer" style={{ ...fill, objectFit: 'contain', background: '#000000' }} />
            : <span role="img" aria-label={`${name}, no picture`} style={{ ...fill, display: 'grid', placeItems: 'center', color: 'rgb(255 255 255 / .6)' }}><ImageIcon size={40} strokeWidth={1.5} /></span>}
        <div aria-hidden="true" style={{ ...fill, pointerEvents: 'none', background: 'linear-gradient(to bottom, rgb(0 0 0 / .55), transparent 20%, transparent 58%, rgb(0 0 0 / .78))' }} />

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

        {(text || item) && (
          <div style={{ position: 'absolute', left: 18, right: 18, bottom: 22, maxHeight: '38%', overflow: 'hidden', fontSize: 15, lineHeight: 1.35, overflowWrap: 'anywhere' }}>
            {text || (
              <>
                <span style={{ display: 'block', fontWeight: 700 }}>{item.name}</span>
                {item.about && <span style={{ display: 'block', fontSize: 13, opacity: 0.88 }}>{item.about}</span>}
              </>
            )}
          </div>
        )}

        {steps.length > 1 && (
          <>
            {index > 0 && <button type="button" aria-label="Product before" onClick={() => setAt(index - 1)} style={{ ...arrow, left: 2 }}><ChevronLeft size={22} strokeWidth={1.75} /></button>}
            {index < steps.length - 1 && <button type="button" aria-label="Next product" onClick={() => setAt(index + 1)} style={{ ...arrow, right: 2 }}><ChevronRight size={22} strokeWidth={1.75} /></button>}
          </>
        )}
      </div>
      {item && <p className="i-small" style={{ margin: 0, textAlign: 'center', maxWidth: 300 }}>Tapping the picture opens the price, the choices and Buy.{steps.length > 1 ? ` Product ${index + 1} of ${steps.length}.` : ''}</p>}
    </div>
  );
}

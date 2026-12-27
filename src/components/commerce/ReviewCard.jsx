/**
 * One customer review as the server sends it
 * (GET /api/business-os/marketing/reviews):
 *   { id, rating, comment, photoUrls, createdAt, source, verified, hasOrderRef,
 *     customerName, customerAzamanId, location, ownerResponse, ownerResponseAt }
 *
 * `verified` is true for every review (each is tied to an order, invoice, stay
 * or trip), so it says nothing and is not shown; `source` says which.
 *
 * Replying and reporting are shown only to someone who holds
 * marketing.publish or reviews.respond (`canAnswer`).
 */
import { Flag, MessageSquare, Star } from '@/components/icons';

import { Button, Card, CardBody, Tag } from '@/components/instrument';
import { safeUrl } from '@/lib/safeUrl';

/** The source values the server sends, as words for the person. */
export const SOURCES = {
  order: 'Order',
  invoice: 'Invoice',
  reservation: 'Reservation',
  transit: 'Trip',
};

export const when = (value) => {
  if (!value) return '';
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

/** A rating as five stars: the given ones filled in ink, the rest outlined. */
export function Stars({ rating, size = 14 }) {
  const stars = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return (
    <span role="img" aria-label={`${stars} out of 5 stars`} style={{ display: 'inline-flex', gap: 2 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n} size={size} strokeWidth={1.75} aria-hidden
          style={{ color: n <= stars ? 'var(--text-2)' : 'var(--line-firm)', fill: n <= stars ? 'var(--text-2)' : 'none' }}
        />
      ))}
    </span>
  );
}

/** The reviewer's initial in a quiet circle (the server sends no photo of them). */
function Initial({ name }) {
  return (
    <span
      aria-hidden
      style={{
        width: 36, height: 36, flex: 'none', borderRadius: '50%', display: 'grid', placeItems: 'center',
        background: 'var(--surface-sunk)', color: 'var(--text-2)', font: '600 14px/1 var(--font)',
      }}
    >
      {(name?.[0] || '?').toUpperCase()}
    </span>
  );
}

export default function ReviewCard({ review, canAnswer, reported, onReply, onReport }) {
  const name = review.customerName || 'A customer';
  const source = review.source ? (SOURCES[review.source] || review.source) : null;
  const meta = [when(review.createdAt), review.location].filter(Boolean).join(' · ');
  // Only http(s) photos are shown: each is a link too, and a link from a review is the customer's text.
  const photos = (Array.isArray(review.photoUrls) ? review.photoUrls.filter(Boolean) : []).map(safeUrl).filter(Boolean);
  return (
    <Card data-testid="review-card" data-review={review.id}>
      <CardBody>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', gap: 12, minWidth: 0 }}>
            <Initial name={review.customerName} />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <span className="i-h3" style={{ overflowWrap: 'anywhere' }}>{name}</span>
                {review.customerAzamanId && <span className="i-code" style={{ fontSize: 13, color: 'var(--text-2)' }}>{review.customerAzamanId}</span>}
                {source && <Tag tone="neutral">{source}</Tag>}
                {reported && <Tag tone="hold">Reported to Azaman</Tag>}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <Stars rating={review.rating} />
                {meta && <span className="i-small">{meta}</span>}
              </div>
            </div>
          </div>
          {canAnswer && (
            <div style={{ display: 'flex', gap: 8 }}>
              <Button size="sm" icon={MessageSquare} onClick={() => onReply(review)} data-testid="review-reply-open">
                {review.ownerResponse ? 'Edit the reply' : 'Reply'}
              </Button>
              {!reported && (
                <Button size="sm" variant="ghost" icon={Flag} onClick={() => onReport(review)} data-testid="review-report-open">Report</Button>
              )}
            </div>
          )}
        </div>

        <p style={{
          margin: '12px 0 0', font: '400 14px/1.55 var(--font)', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap',
          color: review.comment ? 'var(--text)' : 'var(--text-3)',
        }}>
          {review.comment || 'They left a rating and no comment.'}
        </p>

        {photos.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            {photos.slice(0, 6).map((url, i) => (
              <a key={`${url}-${i}`} href={url} target="_blank" rel="noopener noreferrer" data-testid="review-photo">
                <img
                  src={url} alt={`Photo ${i + 1} from ${name}`} loading="lazy"
                  style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 'var(--r2)', border: '1px solid var(--line)', display: 'block' }}
                />
              </a>
            ))}
          </div>
        )}

        {review.ownerResponse && (
          <div data-testid="review-reply" className="i-well" style={{ marginTop: 12, padding: '12px 14px', display: 'grid', gap: 4 }}>
            <div className="i-caption">
              Your reply{review.ownerResponseAt ? ` · ${when(review.ownerResponseAt)}` : ''}
            </div>
            <p className="i-text" style={{ margin: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
              {review.ownerResponse}
            </p>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

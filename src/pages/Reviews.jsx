/**
 * Reviews: what customers said about the business, and its replies.
 *
 * Built on what the server sends:
 *   - The headline figures (how many reviews, the average, how many of each
 *     star) are the server's own count of EVERY review:
 *     GET /api/business/reviews/stats => { total, average, distribution }
 *     (read through `reviews.stats()`). They do not move when the list is
 *     filtered, and they are never worked out from the part of the list that
 *     happens to be loaded.
 *   - The list is GET /api/business-os/marketing/reviews?rating=&source=,
 *     newest first, up to 100 a page: the page walks the cursor to a bound and
 *     says so when it stopped before the end.
 *   - Rights (the server's keys): reading needs marketing.view, reviews.view or
 *     reviews.respond (both routes); replying and reporting need
 *     marketing.publish or reviews.respond.
 *   - Reporting a review only writes an entry for Azaman's admins to look at;
 *     the review stays up and nothing about the report is kept on the review,
 *     so the page says that, and marks a review as reported only for this visit.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, MessageSquare, RefreshCw, Search, Star, ThumbsDown } from '@/components/icons';

import { reviews as reviewsApi } from '@/lib/marketplaceApi';
import { usePermission } from '@/hooks/usePermission';
import { toast } from '@/lib/toast';
import { fmtCount } from '@/lib/commerceMoney';
import {
  Button, Card, CardBody, CardHead, Dialog, Empty, PageHead, Select, Skel, StatCard, Tabs, Textarea, Well,
} from '@/components/instrument';
import QueryFailed, { isRefused, rightWords } from '@/components/commerce/QueryFailed';
import ReviewCard, { SOURCES, Stars } from '@/components/commerce/ReviewCard';

// The server's keys (businessOSRoutes.js /marketing/reviews, businessRoutes.js REVIEW_READ).
const READ = ['marketing.view', 'reviews.view', 'reviews.respond'];
const ANSWER = ['marketing.publish', 'reviews.respond'];

const PAGE_SIZE = 100; // the most the server gives at a time
const MAX_PAGES = 10;  // so at most 1,000 reviews are loaded
const SHOW_STEP = 20;

const LEDE = 'What your customers said about you, and your replies.';
const STARS = [5, 4, 3, 2, 1];
const SOURCE_OPTIONS = [
  { value: 'all', label: 'Every source' },
  { value: 'order', label: 'Orders' },
  { value: 'invoice', label: 'Invoices' },
  { value: 'reservation', label: 'Reservations' },
  { value: 'transit', label: 'Trips' },
];

/** Every review the filters ask for, newest first, walking the cursor to a bound. */
async function everyReview({ rating, source }) {
  const rows = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await reviewsApi.feed({ rating, source, limit: PAGE_SIZE, cursor });
    rows.push(...(Array.isArray(answer?.reviews) ? answer.reviews : []));
    if (!answer?.hasMore || !answer?.nextCursor) return { rows, partial: false };
    cursor = answer.nextCursor;
  }
  return { rows, partial: true };
}

/** What the server said when it refused a change, as one line for the person. */
function refusalText(error, fallback) {
  if (isRefused(error)) return `You do not have the right to do this. The server needs ${rightWords(ANSWER)}.`;
  const said = String(error?.message || '').trim();
  return said && !/\n|invocation:/i.test(said) ? `${fallback} ${said}` : fallback;
}

const countOf = (stats, star) => Number(stats?.distribution?.[star]) || 0;
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

// ── The page ────────────────────────────────────────────────────────────────

export default function Reviews() {
  const qc = useQueryClient();
  const { hasPermission, status } = usePermission();
  // 'unresolved' is still finding out (loading, never "Access Denied");
  // 'unavailable' is unknown, so the server is asked and decides.
  const resolving = status === 'unresolved';
  const allow = (keys) => status === 'unavailable' || hasPermission(keys);
  const canRead = allow(READ);
  const canAnswer = allow(ANSWER);
  const live = !resolving && canRead;

  const [rating, setRating] = useState('all');
  const [source, setSource] = useState('all');
  const [shown, setShown] = useState(SHOW_STEP);
  const [replying, setReplying] = useState(null);
  const [reporting, setReporting] = useState(null);
  const [reported, setReported] = useState(() => new Set());

  const statsQuery = useQuery({
    queryKey: ['reviews', 'stats'],
    queryFn: () => reviewsApi.stats(),
    enabled: live,
  });
  const feedQuery = useQuery({
    queryKey: ['reviews', 'feed', rating, source],
    queryFn: () => everyReview({ rating, source }),
    enabled: live,
  });

  const stats = statsQuery.data?.stats;
  const rows = feedQuery.data?.rows || [];
  const partial = Boolean(feedQuery.data?.partial);
  const filtering = rating !== 'all' || source !== 'all';

  const pickRating = (value) => { setRating(value); setShown(SHOW_STEP); };
  const pickSource = (value) => { setSource(value); setShown(SHOW_STEP); };
  const clearFilters = () => { setRating('all'); setSource('all'); setShown(SHOW_STEP); };
  const refresh = () => qc.invalidateQueries({ queryKey: ['reviews'] });

  if (!resolving && !canRead) {
    return (
      <div data-testid="reviews-page" style={{ display: 'grid', gap: 20 }}>
        <PageHead title="Reviews" lede={LEDE} />
        <Card>
          <QueryFailed error={{ statusCode: 403 }} what="the reviews" right={READ} testId="reviews-no-right" />
        </Card>
      </div>
    );
  }

  const figure = { loading: statsQuery.isPending, failed: statsQuery.isError };
  const total = stats?.total ?? 0;
  const low = countOf(stats, 1) + countOf(stats, 2);
  const replied = rows.filter((r) => r.ownerResponse).length;

  return (
    <div data-testid="reviews-page" style={{ display: 'grid', gap: 20 }}>
      <PageHead
        title="Reviews"
        lede={LEDE}
        actions={live && (
          <Button size="sm" variant="ghost" icon={RefreshCw} busy={statsQuery.isFetching || feedQuery.isFetching} onClick={refresh}>
            Refresh
          </Button>
        )}
      />

      <div className="i-stat-row" data-testid="reviews-stats">
        <StatCard
          testId="reviews-stat-average" label="Average rating" icon={Star} {...figure}
          value={total > 0 ? `${stats.avgRating.toFixed(1)} / 5` : '—'}
          hint={total > 0 ? `Across all ${fmtCount(total)} reviews` : 'Not rated yet'}
        />
        <StatCard
          testId="reviews-stat-total" label="Reviews" icon={MessageSquare} {...figure}
          value={fmtCount(total)} hint="Every review, whatever the filter"
        />
        <StatCard
          testId="reviews-stat-low" label="1 or 2 stars" icon={ThumbsDown} {...figure}
          value={fmtCount(low)} hint={total > 0 ? `${share(low, total)}% of all reviews` : undefined}
        />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 260px', maxWidth: 380, minWidth: 0 }}>
          <Distribution query={statsQuery} picked={rating} onPick={pickRating} />
        </div>

        <section className="i-section" aria-label="What customers said" style={{ flex: '3 1 460px', minWidth: 0 }}>
          <div className="i-section__head">
            <div>
              <h2 className="i-h2">What customers said</h2>
              <p className="i-section__lede" data-testid="reviews-list-lede">
                {feedQuery.isSuccess && rows.length > 0
                  ? `Newest first. ${fmtCount(replied)} of the ${fmtCount(rows.length)} loaded here have your reply.`
                  : 'Newest first.'}
              </p>
            </div>
            <div style={{ width: 180 }}>
              <Select aria-label="Source" value={source} onChange={(e) => pickSource(e.target.value)} data-testid="reviews-source">
                {SOURCE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </div>
          </div>

          <Tabs
            value={rating} onValueChange={pickRating} label="Rating"
            options={[
              { value: 'all', label: 'All' },
              ...STARS.map((n) => ({ value: String(n), label: `${n} star${n === 1 ? '' : 's'}` })),
            ]}
          />

          {feedQuery.isPending ? (
            <div style={{ display: 'grid', gap: 12 }}>
              {[0, 1, 2].map((i) => <Card key={i}><CardBody><div style={{ display: 'grid', gap: 10 }}><Skel h={16} w="40%" /><Skel h={14} w="25%" /><Skel h={40} /></div></CardBody></Card>)}
            </div>
          ) : feedQuery.isError ? (
            <Card><QueryFailed query={feedQuery} what="the reviews" right={READ} testId="reviews-list-failed" /></Card>
          ) : rows.length === 0 ? (
            <Card>
              {filtering ? (
                <Empty
                  icon={Search} title="No reviews match"
                  body="None of your reviews has this rating and source."
                  action={<Button size="sm" onClick={clearFilters}>Show every review</Button>}
                />
              ) : (
                <Empty
                  icon={Star} title="No reviews yet"
                  body="Customers can review you after an order, a paid invoice, a stay or a trip. Their reviews show here."
                />
              )}
            </Card>
          ) : (
            <>
              {partial && (
                <div className="i-banner" data-testid="reviews-partial">
                  <Info size={16} strokeWidth={1.75} aria-hidden />
                  <div className="i-banner__body">
                    {`Only the newest ${fmtCount(rows.length)} are loaded here. The figures above still count every review.`}
                  </div>
                </div>
              )}
              <div style={{ display: 'grid', gap: 12 }} data-testid="reviews-list">
                {rows.slice(0, shown).map((review) => (
                  <ReviewCard
                    key={review.id} review={review} canAnswer={canAnswer} reported={reported.has(review.id)}
                    onReply={setReplying} onReport={setReporting}
                  />
                ))}
              </div>
              {rows.length > shown && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span className="i-small" data-testid="reviews-shown-count">
                    {`Showing ${fmtCount(shown)} of ${fmtCount(rows.length)}`}
                  </span>
                  <Button size="sm" onClick={() => setShown((n) => n + SHOW_STEP)}>Show more reviews</Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <Dialog open={replying !== null} onClose={() => setReplying(null)} width={520}
        title={replying?.ownerResponse ? 'Edit your reply' : 'Reply to this review'}>
        {replying && <ReplyForm key={replying.id} review={replying} onClose={() => setReplying(null)} />}
      </Dialog>

      <Dialog open={reporting !== null} onClose={() => setReporting(null)} width={480} title="Report this review to Azaman">
        {reporting && (
          <ReportForm
            key={reporting.id} review={reporting} onClose={() => setReporting(null)}
            onReported={(id) => setReported((was) => new Set(was).add(id))}
          />
        )}
      </Dialog>
    </div>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

/** How many reviews have each number of stars: the server's count of every review. */
function Distribution({ query, picked, onPick }) {
  const stats = query.data?.stats;
  let body;
  if (query.isPending) {
    body = <div style={{ display: 'grid', gap: 14 }}>{STARS.map((n) => <Skel key={n} h={16} />)}</div>;
  } else if (query.isError) {
    body = <QueryFailed query={query} what="the rating totals" right={READ} inline testId="reviews-distribution-failed" />;
  } else if (!stats || stats.total === 0) {
    body = <p className="i-muted" style={{ margin: 0 }}>No ratings yet.</p>;
  } else {
    const most = STARS.reduce((best, n) => (countOf(stats, n) > countOf(stats, best) ? n : best), STARS[0]);
    body = (
      <div style={{ display: 'grid', gap: 12 }}>
        <p className="i-small" style={{ margin: 0 }} data-testid="reviews-distribution-summary">
          {`Most reviews give ${most} star${most === 1 ? '' : 's'}: ${fmtCount(countOf(stats, most))} of ${fmtCount(stats.total)}.`}
        </p>
        <div style={{ display: 'grid', gap: 2, margin: '0 -8px' }}>
          {STARS.map((n) => {
            const count = countOf(stats, n);
            const on = picked === String(n);
            return (
              <button
                key={n} type="button" onClick={() => onPick(on ? 'all' : String(n))} aria-pressed={on}
                data-testid={`reviews-distribution-${n}`}
                aria-label={`${n} star${n === 1 ? '' : 's'}: ${count} review${count === 1 ? '' : 's'}. ${on ? 'Show every rating' : 'Show only these'}`}
                style={{
                  display: 'grid', gridTemplateColumns: '44px 1fr 84px', alignItems: 'center', gap: 12,
                  minHeight: 36, padding: '6px 8px', border: `1px solid ${on ? 'var(--accent-edge)' : 'transparent'}`, borderRadius: 'var(--r2)',
                  background: on ? 'var(--accent-soft)' : 'transparent', cursor: 'pointer', textAlign: 'left',
                  font: '500 14px/1.2 var(--font)', color: 'var(--text)', transition: 'background-color var(--t-hover) var(--ease), border-color var(--t-hover) var(--ease)',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {n}<Star size={14} strokeWidth={1.75} aria-hidden style={{ color: 'var(--text-2)', fill: 'var(--text-2)' }} />
                </span>
                <span style={{ height: 8, borderRadius: 2, background: 'var(--surface-sunk)', overflow: 'hidden' }}>
                  <span style={{ display: 'block', height: '100%', width: `${share(count, stats.total)}%`, background: 'var(--accent)' }} />
                </span>
                <span className="i-num" style={{ textAlign: 'right', color: 'var(--text)' }}>
                  {fmtCount(count)} <span style={{ font: '400 13px/1.2 var(--font)', color: 'var(--text-3)' }}>{share(count, stats.total)}%</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  return (
    <Card data-testid="reviews-distribution">
      <CardHead>
        <h2 className="i-h3">How customers rate you</h2>
        {stats && query.isSuccess && <span className="i-count" aria-label={`${fmtCount(stats.total)} reviews in all`}>{fmtCount(stats.total)}</span>}
      </CardHead>
      <CardBody>{body}</CardBody>
    </Card>
  );
}

/** The review being answered, as a reminder above the form. */
function Quoted({ review }) {
  return (
    <Well style={{ padding: '12px 14px', display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span className="i-strong" style={{ fontSize: 14 }}>{review.customerName || 'A customer'}</span>
        <Stars rating={review.rating} size={14} />
        {review.source && <span className="i-small">{SOURCES[review.source] || review.source}</span>}
      </div>
      <p className={review.comment ? 'i-text' : 'i-muted'} style={{ margin: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
        {review.comment || 'They left a rating and no comment.'}
      </p>
    </Well>
  );
}

function ReplyForm({ review, onClose }) {
  const qc = useQueryClient();
  const [text, setText] = useState(review.ownerResponse || '');
  const [problem, setProblem] = useState(null);
  const send = useMutation({
    mutationFn: (response) => reviewsApi.respond(review.id, response),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reviews', 'feed'] });
      toast.go(review.ownerResponse ? 'Reply updated' : 'Reply published');
      onClose();
    },
    onError: (error) => setProblem(refusalText(error, 'Your reply was not published.')),
  });
  const submit = (event) => {
    event.preventDefault();
    const response = text.trim();
    if (!response) return;
    setProblem(null);
    send.mutate(response);
  };
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
      <Quoted review={review} />
      <Textarea
        label="Your reply" hint="Shown under the review, to everyone who reads it." rows={4} maxLength={1000}
        value={text} onChange={(e) => setText(e.target.value)} data-testid="review-reply-text"
        placeholder="Thank them, or say what you will put right."
      />
      {problem && <div className="i-failed i-failed--inline" role="alert" data-testid="review-reply-error">{problem}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" busy={send.isPending} disabled={!text.trim()} data-testid="review-reply-send">
          {review.ownerResponse ? 'Save reply' : 'Publish reply'}
        </Button>
      </div>
    </form>
  );
}

function ReportForm({ review, onClose, onReported }) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(null);
  const send = useMutation({
    mutationFn: (why) => reviewsApi.flag(review.id, why),
    onSuccess: () => {
      onReported(review.id);
      toast.go('Reported to Azaman');
      onClose();
    },
    onError: (error) => setProblem(refusalText(error, 'The report was not sent.')),
  });
  const submit = (event) => {
    event.preventDefault();
    const why = reason.trim();
    if (!why) return;
    setProblem(null);
    send.mutate(why);
  };
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
      <Quoted review={review} />
      <p className="i-text" style={{ margin: 0 }} data-testid="review-report-terms">
        Azaman&apos;s team is told about this review and your reason. The review stays up unless they take it down,
        and you are not told here what they decide. Nothing is kept on the review itself, so after you leave this page it
        no longer shows as reported.
      </p>
      <Textarea
        label="Why should Azaman look at it?" rows={3} maxLength={500}
        value={reason} onChange={(e) => setReason(e.target.value)} data-testid="review-report-reason"
        placeholder="For example: abusive words, or a customer we never served."
      />
      {problem && <div className="i-failed i-failed--inline" role="alert" data-testid="review-report-error">{problem}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="danger" busy={send.isPending} disabled={!reason.trim()} data-testid="review-report-send">
          Send report
        </Button>
      </div>
    </form>
  );
}

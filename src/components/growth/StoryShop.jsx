/**
 * Stories that sell (the Stories tab of Campaigns): choose up to five things from
 * the business's own shelf and the story is made from their pictures, shown here
 * as people will see it. Another of their pictures, a photo or a video may lead it.
 * The server decides how many such stories fit in a day. When none is left the
 * shelf makes way for the reason, and an ordinary story can still go up.
 * Beside it, the business's stories that are up now, with today's price and stock.
 *
 * "Posted" is said only when the server answered with the story. An answer that
 * never came keeps the work and sends the person to "Up now" first, because the
 * story may be there.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image as ImageIcon, Megaphone, Upload } from '@/components/icons';
import {
  Button, Card, CardBody, CardHead, Empty, Input, Skel, Tag, Textarea,
} from '@/components/instrument';
import { Problem } from '@/components/growth/Problem';
import StoryProductPreview from '@/components/growth/StoryProductPreview';
import { ghs, plainError } from '@/lib/growthShared';
import { safeImageUrl } from '@/lib/safeUrl';
import { STORY_MAX_ITEMS, offerNotice, storiesApi, untilWords } from '@/lib/storiesApi';
import { SEND_NOW } from '@/lib/liveRead';
import { inGhana, eventIssue, eventsFor } from '@/lib/stayEvents';
import StayEvents from './StayEvents';
import { toast } from '@/lib/toast';

const same = (a, b) => a.kind === b.kind && a.id === b.id;
const VIDEO = /\.(mp4|m4v|mov|webm|mkv|3gp)$|\/video\/upload\//i;
const endsAt = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function Title({ title, lede }) {
  return (
    <div style={{ minWidth: 0 }}>
      <h2 className="i-h3">{title}</h2>
      <p className="i-small" style={{ margin: '2px 0 0' }}>{lede}</p>
    </div>
  );
}

function Picture({ url, size = 44 }) {
  const src = safeImageUrl(url);
  const box = { width: size, height: size, flex: 'none', borderRadius: 'var(--r2)' };
  return src
    ? <img src={src} alt="" referrerPolicy="no-referrer" style={{ ...box, objectFit: 'cover' }} />
    : <span style={{ ...box, display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}><ImageIcon size={18} strokeWidth={1.75} /></span>;
}

// Stay recognises a standalone, case-insensitive tag in the published caption.
const EVENT_TAG = /(^|\s)#event(?=\s|$)/i;

export default function StoryShop({ business, userId, isOwner, startWith, canAdmit = false }) {
  const qc = useQueryClient();
  const upKey = ['stories-up', business.id];
  const shelfQ = useQuery({ queryKey: ['story-shelf', business.id], queryFn: () => storiesApi.shelf(business) });
  const upQ = useQuery({ queryKey: upKey, queryFn: () => storiesApi.running(business.id) });
  const todayKey = ['story-today', business.id];
  const todayQ = useQuery({
    queryKey: todayKey, queryFn: () => storiesApi.today(business.id), retry: false,
    refetchInterval: (query) => (query.state.data?.left === 0 ? 60_000 : false),
  });
  const today = todayQ.isError ? null : todayQ.data ?? null;
  const usedUp = today?.left === 0;
  const shelf = useMemo(() => shelfQ.data || [], [shelfQ.data]);

  const [chosen, setChosen] = useState([]);
  const [find, setFind] = useState('');
  const [picked, setPicked] = useState(null);
  const [file, setFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [scheduled, setScheduled] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [venue, setVenue] = useState('');
  const [capacity, setCapacity] = useState('');
  const [tagProblem, setTagProblem] = useState('');
  const [problem, setProblem] = useState('');
  const [fileFocus, setFileFocus] = useState(false);

  // The product this page was opened from, once the shelf is here.
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (started || !shelfQ.data) return;
    setStarted(true);
    const item = startWith && shelfQ.data.find((i) => i.kind === 'PRODUCT' && i.id === startWith);
    if (item) setChosen([item]);
  }, [started, shelfQ.data, startWith]);

  // What the story will sell: nothing once today's are used up, though the choice is kept.
  const selling = usedUp ? [] : chosen;
  const pictures = [...new Set(selling.flatMap((i) => i.pictures))];
  const picture = pictures.includes(picked) ? picked : pictures[0] ?? null;
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const words = find.trim().toLowerCase();
  const shown = shelf.filter((i) => i.name.toLowerCase().includes(words));
  const full = chosen.length >= STORY_MAX_ITEMS;
  const toggle = (item) => setChosen((now) => (now.some((c) => same(c, item)) ? now.filter((c) => !same(c, item)) : [...now, item]));

  const post = useMutation({
    ...SEND_NOW, retry: false, gcTime: 0,
    mutationFn: (story) => storiesApi.post(story),
    onSuccess: (answer, { schedule }) => {
      qc.invalidateQueries({ queryKey: ['stay-events', business.id] });
      qc.invalidateQueries({ queryKey: upKey });
      qc.invalidateQueries({ queryKey: todayKey });
      if (answer?.success !== true || !Number.isInteger(answer?.story?.id) || answer.story.id <= 0 ||
          (answer.story.businessProfileId != null && answer.story.businessProfileId !== business.id)) {
        setProblem('Posting could not be confirmed. Check Up now before trying again.');
        return;
      }
      if (schedule && ['eventStartsAt', 'eventEndsAt'].some((key) => Date.parse(answer.story[key]) !== Date.parse(schedule[key]))) {
        setProblem('The story was posted, but its event times were not confirmed. Check Up now before trying again.');
        return;
      }
      if (schedule && ['eventCapacity', 'eventLocation'].some(key => (answer.story[key] ?? null) !== (schedule[key] ?? null))) {
        setProblem('The story was posted. Check the venue and RSVP limit in Upcoming events before sharing.');
        return;
      }
      setVenue(''); setCapacity('');
      toast.go(schedule ? 'Event listed until ' + inGhana(schedule.eventEndsAt) + ' Ghana time' : 'Story posted for the next 24 hours');
      setScheduled(false); setStart(''); setEnd('');
      setTagProblem(''); setChosen([]); setPicked(null); setFile(null); setCaption(''); setFind('');
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: ['stay-events', business.id] });
      qc.invalidateQueries({ queryKey: upKey });
      qc.invalidateQueries({ queryKey: todayKey });
      if (e?.code === 'OFFER_NOT_AVAILABLE') qc.invalidateQueries({ queryKey: ['story-shelf', business.id] });
      setProblem(e?.statusCode >= 400 && e.statusCode < 500 && e.statusCode !== 408
        ? plainError(e, 'The story was not posted. Check it and try again.')
        : 'Posting could not be confirmed. Check Up now before trying again.');
    },
  });
  const remove = useMutation({
    ...SEND_NOW, retry: false, gcTime: 0,
    mutationFn: story => story.eventStartsAt
      ? eventsFor(business.id).change({ businessProfileId: business.id, ...story }, null)
      : storiesApi.remove(story.id),
    onSuccess: (answer, story) => {
      if (answer?.success !== true) return toast.stop('Removal was not confirmed. Check Up now.');
      toast.go(story.eventStartsAt ? 'Event listing removed' : 'Story deleted');
    },
    onError: (e, story) => toast.stop(story.eventStartsAt
      ? 'Cancellation not confirmed. Check the current schedule before trying again.'
      : plainError(e, 'The story was not deleted. Try again.')),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: upKey }),
      qc.invalidateQueries({ queryKey: ['stay-events', business.id] }),
    ]),
  });

  const hotel = business.category === 'HOSPITALITY';
  const event = hotel && EVENT_TAG.test(caption);
  const toggleEvent = () => {
    const next = event ? caption.replaceAll(new RegExp(EVENT_TAG, 'gi'), ' ').trim()
      : [caption.trim(), '#event'].filter(Boolean).join(' ');
    if (next.length > 500) {
      setTagProblem('Shorten the caption to leave room for #event (493 characters or fewer).');
      return;
    }
    setTagProblem('');
    setCaption(next);
    if (event) setScheduled(false);
  };
  const issue = scheduled && eventIssue(start, end, venue, capacity);
  const ready = scheduled ? Boolean(event && file && !selling.length && !issue) : selling.length > 0 ? Boolean(file || picture) : Boolean(file && (usedUp || event));
  const own = file ? { url: preview, video: file.type.startsWith('video/') } : null;
  const submit = (e) => {
    e.preventDefault();
    if (!ready || post.isPending) return;
    setProblem('');
    if (scheduled && eventIssue(start, end, venue, capacity)) {
      setProblem(eventIssue(start, end, venue, capacity));
      return;
    }
    const schedule = scheduled ? {
      eventStartsAt: new Date(start + 'Z').toISOString(),
      eventEndsAt: new Date(end + 'Z').toISOString(),
      ...(venue.trim() && { eventLocation: venue.trim() }),
      ...(capacity && { eventCapacity: Number(capacity) }),
    } : null;
    post.mutate({ businessId: business.id, items: selling, picture, file, caption, schedule });
  };

  return (
    <div className="i-grid-2">
      <Card>
        <CardHead>
          {hotel ? <Title title="Post a room or event" lede="Share a room or add your own event photo or video" />
            : <Title title="Post a product" lede="Your followers see it for 24 hours and buy from it" />}
          {today && !usedUp && <span className="i-small" data-testid="stories-left" style={{ flex: 'none' }}>{today.left} of {today.limit} left today</span>}
        </CardHead>
        <CardBody>
          <form onSubmit={submit}>
            <fieldset disabled={post.isPending} style={{ padding: 0, margin: 0, border: 0, minWidth: 0, display: 'grid', gap: 14 }}>
              {usedUp ? (
                <div role="status" data-testid="stories-used-up">
                  <p style={{ margin: 0, fontWeight: 600 }}>{today.limit === 1 ? 'You have posted today’s story with products' : `You have posted today’s ${today.limit} stories with products`}</p>
                  <p className="i-small" style={{ margin: '4px 0 0' }}>The next one can go up after midnight, {untilWords(today.opensAt)}. A deleted story still counts for its day. You can post an ordinary story now: add a photo or a video.</p>
                </div>
              ) : shelfQ.isLoading ? <Skel h={160} />
                : shelfQ.isError ? <Problem error={shelfQ.error} what="your shelf" onRetry={() => shelfQ.refetch()} testId="shelf-failed" />
                  : shelf.length === 0 ? <p role="status">{hotel ? 'No rooms to feature yet. You can still share an event with your own photo or video.' : 'There is nothing on your public shelf yet. Add a product first.'}</p>
                    : (
                      <>
                        <Input label={`Choose up to ${STORY_MAX_ITEMS}`} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by name" />
                        <div role="group" aria-label="Your shelf" style={{ maxHeight: 280, overflowY: 'auto', display: 'grid' }}>
                          {shown.length === 0 && <p className="i-small">Nothing by that name.</p>}
                          {shown.map((item) => {
                            const on = chosen.some((c) => same(c, item));
                            return (
                              <label key={`${item.kind}-${item.id}`} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 56, opacity: full && !on ? 0.5 : 1, cursor: 'pointer' }}>
                                <input type="checkbox" checked={on} disabled={scheduled || (full && !on)} onChange={() => toggle(item)} style={{ width: 20, height: 20, flex: 'none' }} />
                                <Picture url={item.pictures[0]} />
                                <span style={{ minWidth: 0 }}>
                                  <span style={{ display: 'block', overflowWrap: 'anywhere' }}>{item.name}</span>
                                  <span className="i-small">{[ghs(item.priceGhs), item.note].filter(Boolean).join(' · ')}</span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </>
                    )}
              {!hotel && !usedUp && shelfQ.data && <Link to="/products" className="i-small" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>It is not here yet: add a product</Link>}

              <section aria-label="Story preview" style={{ minWidth: 0, display: 'grid', gap: 10 }}>
                {own || ready
                  ? <StoryProductPreview business={business} items={selling} picture={picture} own={own} words={caption} />
                  : selling.length > 0 && <p role="status">What you chose has no picture. Add a photo to post this.</p>}
                {!file && pictures.length > 1 && (
                  <div role="group" aria-label="Picture to show" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {pictures.map((url, i) => (
                      <button
                        key={url} type="button" aria-label={`Use picture ${i + 1}`} aria-pressed={url === picture} onClick={() => setPicked(url)}
                        style={{ padding: 2, border: 0, borderRadius: 'var(--r2)', cursor: 'pointer', background: 'none', outline: url === picture ? '2px solid currentColor' : '2px solid transparent' }}
                      >
                        <Picture url={url} size={48} />
                      </button>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                  <label className="i-btn i-btn--sm" style={{ cursor: 'pointer', position: 'relative', minHeight: 48, outline: fileFocus ? '2px solid currentColor' : undefined }}>
                    <Upload size={16} strokeWidth={1.75} /> {file ? 'Change the photo or video' : 'Use my own photo or video'}
                    <input
                      type="file" accept="image/*,video/*" aria-label="Photo or video for the story"
                      onFocus={() => setFileFocus(true)} onBlur={() => setFileFocus(false)}
                      onChange={(e) => { const next = e.target.files?.[0]; e.target.value = ''; if (next) setFile(next); }}
                      style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', cursor: 'pointer' }}
                    />
                  </label>
                  {file && <Button size="sm" variant="ghost" onClick={() => setFile(null)}>{usedUp || (hotel && !picture) ? 'Remove it' : "Use the product's picture"}</Button>}
                </div>
              </section>

              {hotel && (
                <div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 48 }}>
                    <input type="checkbox" checked={event} onChange={toggleEvent} style={{ width: 20, height: 20 }} />
                    Show in Stay Events
                  </label>
                  {!scheduled && <p className="i-small" style={{ margin: 0 }}>Keep #event in the caption to appear for 24 hours. Include the event name, date and time. A room is optional.</p>}
                  {(event || scheduled) && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 48 }}>
                      <input type="checkbox" checked={scheduled} disabled={selling.length > 0 && !scheduled}
                        onChange={(e) => { setProblem(''); setScheduled(e.target.checked); }} style={{ width: 20, height: 20 }} />
                      List until the event ends
                    </label>
                  )}
                  {event && selling.length > 0 && <p className="i-small">Remove the shelf selection to list a dated event.</p>}
                  {scheduled && (
                    <div style={{ display: 'grid', gap: 10 }}>
                      <p className="i-small">The listing appears immediately. Use your own photo or video and keep #event in the caption.</p>
                      <Input type="datetime-local" label="Starts (Ghana time)" required value={start} onChange={(e) => { setProblem(''); setStart(e.target.value); }} />
                      <Input type="datetime-local" label="Ends (Ghana time)" required value={end} onChange={(e) => { setProblem(''); setEnd(e.target.value); }} />
                      <Input label="Venue or meeting point (optional)" maxLength={120} value={venue} onChange={e => { setProblem(''); setVenue(e.target.value); }} />
                      <Input label="RSVP limit (optional)" inputMode="numeric" value={capacity} onChange={e => { setProblem(''); setCapacity(e.target.value); }} />
                      {(!event || issue || !file) && <p role="status">{!event ? 'Restore #event to list this event.' : issue || 'Add a photo or video.'}</p>}
                    </div>
                  )}
                </div>
              )}
              <Textarea label="A few words" rows={2} maxLength={500} value={caption} onChange={(e) => { setTagProblem(''); setCaption(e.target.value); }} />
              {tagProblem && <p role="alert">{tagProblem}</p>}
              {problem && <p role="alert">{problem}</p>}
              <div>
                <Button type="submit" variant="primary" icon={Megaphone} disabled={!ready || post.isPending} busy={post.isPending}>{scheduled ? 'List event' : 'Post the story'}</Button>
              </div>
            </fieldset>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHead><Title title="Up now" lede="Prices and stock are today's, on the story too" /></CardHead>
        {hotel && userId && <StayEvents key={String(canAdmit)} businessId={business.id} userId={userId} canManage canAdmit={canAdmit} />}
        {upQ.isLoading ? <CardBody><Skel h={110} /></CardBody>
          : upQ.isError ? <CardBody><Problem error={upQ.error} what="your stories" onRetry={() => upQ.refetch()} testId="stories-failed" /></CardBody>
            : upQ.data.length === 0 ? <Empty icon={Megaphone} title="No stories are up" body="A story you post appears here until it ends." />
              : (
                <CardBody>
                  <div className="i-rows">
                    {upQ.data.map((story) => (
                      <div key={story.id} data-testid={`story-${story.id}`} className="i-row" style={{ justifyContent: 'flex-start', alignItems: 'flex-start' }}>
                        <Picture url={VIDEO.test(story.mediaUrl || '') ? null : story.mediaUrl} size={56} />
                        <div className="i-row__main">
                          {story.caption && <div className="i-row__title" style={{ overflowWrap: 'anywhere' }}>{story.caption}</div>}
                          {story.offers === null && <div className="i-row__meta">What it sells could not be loaded.</div>}
                          {(story.offers || []).map((offer) => {
                            const notice = offerNotice(offer.state);
                            return (
                              <div key={`${offer.kind}-${offer.id}`} className="i-row__meta" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                                <span>{offer.name}</span><span>{ghs(offer.priceGhs)}</span>
                                {notice && <Tag tone="hold">{notice}</Tag>}
                              </div>
                            );
                          })}
                          <div className="i-row__meta">{story.eventStartsAt && story.eventEndsAt
                            ? inGhana(story.eventStartsAt) + ' to ' + inGhana(story.eventEndsAt) + ' Ghana time'
                            : 'Ends ' + endsAt(story.expiresAt)}</div>
                        </div>
                        {(isOwner || story.userId === userId) && (
                          <div className="i-row__end">
                            <Button
                              size="sm" variant="ghost" disabled={remove.isPending || (story.eventStartsAt && Date.parse(story.eventStartsAt) <= Date.now())} aria-label={story.eventStartsAt ? `Cancel event listing ${story.caption || inGhana(story.eventStartsAt)}` : `Delete the story${story.caption ? ` "${story.caption}"` : ''}`}
                              onClick={() => { if (window.confirm(story.eventStartsAt ? 'Cancel this event and notify guests who have an RSVP?' : 'Delete this story? It goes for everyone.')) remove.mutate(story); }}
                            >
                              {story.eventStartsAt ? 'Cancel listing' : 'Delete'}
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </CardBody>
              )}
      </Card>
    </div>
  );
}

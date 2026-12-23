/**
 * Here now: the customers and staff at the business at this moment, as
 * Azaman Presence knows them.
 *
 * GET /api/business-os/presence/present-now?locationId=  (presence.view)
 *
 * Customers are listed only when they chose, in the Azaman app, to let the
 * business they are at see that they are here; the panel says so. Staff are
 * listed when they are clocked in to a shift or the app placed them here.
 *
 * Asked again every 30 seconds. Nothing is drawn while the person may not
 * see it, while the first answer is on its way, or while Presence is
 * switched off for Azaman (the server says `enabled: false`; the Beacons page
 * is where that is explained). Otherwise it is refused, failed, or the
 * server's own lists, and never a made-up "nobody here". A refresh that fails
 * keeps the last answer on screen and says how old it is.
 */
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { Radar } from '@/components/icons';

import { Card, CardHead, CardBody, Failed, Tag } from '@/components/instrument';
import { usePermission } from '@/hooks/usePermission';
import { refusalWords } from '@/lib/refusal';
import {
  PRESENCE_VIEW, PRESENT_NOW_REFRESH_MS, clockText, presenceFor, presentNowKey, readPresentNow, signalText, sinceText,
} from '@/lib/presence';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** A role as words: GENERAL_MANAGER is General manager. */
const roleText = (role) => (role ? `${role.charAt(0)}${role.slice(1).toLowerCase().replace(/_/g, ' ')}` : null);

/** Whether this person may be shown the panel: yes, no, or not known yet. */
export function usePresenceView() {
  const { hasPermission, status } = usePermission();
  if (status === 'unresolved') return 'waiting';
  // Rights that could not be fetched are unknown, not refused: ask, and let the server answer.
  if (status === 'unavailable') return 'ask';
  return hasPermission(PRESENCE_VIEW) ? 'ask' : 'no';
}

function CustomerRow({ person, showPlace, now }) {
  const name = person.displayName || (person.username ? `@${person.username}` : 'A customer');
  const meta = [
    person.username && person.displayName ? `@${person.username}` : null,
    showPlace ? person.locationLabel : null,
    signalText(person.signal, person.method),
  ].filter(Boolean).join(' · ');
  return (
    <div className="i-row" data-testid="present-customer" style={{ minHeight: 48, padding: '9px 0' }}>
      <div className="i-row__main">
        <div className="i-row__title">{name}</div>
        <div className="i-row__meta">{meta}</div>
      </div>
      <div className="i-row__end i-small" style={{ fontSize: 12 }} title={person.lastSeenAt ? `Last seen ${sinceText(person.lastSeenAt, now)}` : undefined}>
        {clockText(person.since) ? `Since ${clockText(person.since)}` : null}
      </div>
    </div>
  );
}

function StaffRow({ person, showPlace }) {
  const meta = [person.title || roleText(person.role), showPlace ? person.locationLabel : null].filter(Boolean).join(' · ');
  return (
    <div className="i-row" data-testid="present-staff" style={{ minHeight: 48, padding: '9px 0' }}>
      <div className="i-row__main">
        <div className="i-row__title">{person.displayName || 'A team member'}</div>
        {meta && <div className="i-row__meta">{meta}</div>}
      </div>
      <div className="i-row__end">
        {person.onShift
          ? <Tag tone="go" dot={false}>On shift</Tag>
          : <Tag tone="neutral" dot={false}>{person.viaPresence ? 'Here, off shift' : 'Off shift'}</Tag>}
      </div>
    </div>
  );
}

function Group({ title, count, children, note }) {
  return (
    <section aria-label={title} style={{ display: 'grid', gap: 4, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h3 className="i-caption" style={{ color: 'var(--text-2)' }}>{title}</h3>
        <span className="i-count">{count}</span>
      </div>
      {note && <p className="i-small" style={{ margin: 0, fontSize: 12 }}>{note}</p>}
      {children}
    </section>
  );
}

/**
 * @param {object} props
 * @param {string} [props.title]
 * @param {string} [props.testId]
 * @param {object} [props.style]
 */
export default function PresentNowPanel(props) {
  const businessId = useAuth()?.bizProfile?.id;
  return businessId ? <WorkplacePanel key={businessId} {...props} businessId={businessId} /> : null;
}

function WorkplacePanel({ businessId, title = 'Here now', testId = 'present-now', style }) {
  const view = usePresenceView();
  const [locationId, setLocationId] = useState('');

  const query = useQuery({
    queryKey: [...presentNowKey(locationId), businessId],
    queryFn: async () => readPresentNow(await presenceFor(businessId).presentNow(locationId || undefined)),
    enabled: view === 'ask',
    refetchInterval: PRESENT_NOW_REFRESH_MS,
    retry: false,
    // A new location is a new question: never show another location's people while it loads.
    placeholderData: () => undefined,
  });

  // The business's locations, as the last answer that listed them: choosing
  // one never takes the others out of the list.
  const seen = useRef([]);
  const data = query.data;
  if (data?.locations?.length > seen.current.length) seen.current = data.locations;

  if (view !== 'ask') return null;
  // Nothing until the first answer, and nothing while Presence is off: the
  // home page and the desks stay as they were until there is something to show.
  if (query.isPending) return null;
  if (data && !data.enabled) return null;

  const refusal = query.isError ? refusalWords(query.error, { right: PRESENCE_VIEW }) : null;
  const locations = seen.current;
  const now = Date.now();

  let body;
  if (refusal) {
    body = <p className="i-small" data-testid={`${testId}-refused`} style={{ margin: 0 }}>{refusal.line}</p>;
  } else if (!data) {
    body = <Failed inline testId={`${testId}-failed`} title="Who is here could not be loaded just now." onRetry={() => query.refetch()} />;
  } else {
    const showPlace = !locationId && locations.length > 1;
    body = (
      <div style={{ display: 'grid', gap: 16 }}>
        {query.isError && (
          <Failed inline testId={`${testId}-stale`}
            title={`Could not refresh. Showing the list from ${clockText(data.generatedAt) || 'earlier'}.`}
            onRetry={() => query.refetch()} />
        )}
        <Group title="Customers" count={data.counts.customers}
          note="Only customers who chose, in the Azaman app, to let you see they are here.">
          {data.customers.length === 0
            ? <p className="i-small" style={{ margin: '4px 0 0' }}>No customer has shared that they are here right now.</p>
            : <div className="i-rows">{data.customers.map((c) => <CustomerRow key={c.sessionId || c.userId} person={c} showPlace={showPlace} now={now} />)}</div>}
        </Group>
        <Group title="Staff" count={data.counts.staff}>
          {data.staff.length === 0
            ? <p className="i-small" style={{ margin: '4px 0 0' }}>No one on the team is here right now.</p>
            : <div className="i-rows">{data.staff.map((s) => <StaffRow key={`${s.userId || s.employeeId}-${s.locationId}`} person={s} showPlace={showPlace} />)}</div>}
        </Group>
        <p className="i-small" style={{ margin: 0, fontSize: 12 }} data-testid={`${testId}-updated`}>
          {clockText(data.generatedAt) ? `Updated ${clockText(data.generatedAt)}. ` : ''}Refreshes every 30 seconds.
        </p>
      </div>
    );
  }

  const counted = data?.enabled
    ? `${plural(data.counts.customers, 'customer', 'customers')} · ${plural(data.counts.staff, 'staff', 'staff')}`
    : null;

  return (
    <Card data-testid={testId} style={style}>
      <CardHead>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Radar size={15} strokeWidth={1.75} aria-hidden style={{ color: 'var(--text-3)', flex: 'none' }} />
          <span>{title}</span>
          {counted && <span className="i-small" style={{ fontSize: 12 }} data-testid={`${testId}-counts`}>{counted}</span>}
        </span>
        {locations.length > 1 && (
          <select
            aria-label="Location"
            className="i-input"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            style={{ width: 'auto', maxWidth: 180, height: 30, fontSize: 13, padding: '0 8px', cursor: 'pointer' }}
          >
            <option value="">All locations</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        )}
      </CardHead>
      <CardBody>{body}</CardBody>
    </Card>
  );
}

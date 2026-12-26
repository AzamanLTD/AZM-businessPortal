/**
 * My journeys: the trips a driver still has to do, on their own Home.
 *
 * Shown to an ACTIVE driver or manager of the transport business on screen,
 * never to its owner or an admin. The server decides who that is and which
 * journeys are theirs (src/lib/myJourneysApi.js); no right is needed.
 *
 * It only shows the schedule. An answer that is refused or cannot be read
 * takes the journeys off the screen; a lost connection leaves the last ones
 * up, marked as possibly out of date. All times are Ghana time.
 */
import { useQuery } from '@tanstack/react-query';
import { Card, CardBody, CardHead, Failed, Skel, Tag } from '@/components/instrument';
import { useMyWork } from '@/components/home/MyShift';
import { useAuth } from '@/lib/AuthContext';
import { getTypeConfig } from '@/lib/businessTypes';
import { endsTrust, myJourneysApi } from '@/lib/myJourneysApi';
import { usePaneActive } from '@/lib/paneActive';
import { isRefusal } from '@/lib/refusal';
import { ASSIGNMENT_STATUS } from '@/lib/tripDriverModel';

const EVERY = 5 * 60_000;
const FIRST = 3;
// Never one job's journeys while another's load, and no waiting offline.
const READ = { networkMode: 'always', retry: false, placeholderData: () => undefined };

const TRIP_STATUS = { SCHEDULED: 'Scheduled', ACTIVE: 'Scheduled', BOARDING: 'Boarding', DELAYED: 'Delayed', DEPARTED: 'Departed' };
const ROLE = { DRIVER: 'Driver', MANAGER: 'Manager', CONDUCTOR: 'Conductor', ASSISTANT: 'Assistant' };

const ZONE = 'Africa/Accra';
const dayText = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'long', timeZone: ZONE });
const clockText = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: ZONE });
const day = (iso) => dayText.format(new Date(iso));
const clock = (iso) => clockText.format(new Date(iso));
const known = (text) => text?.trim() || '—';

function arrival({ departureAt, arrivalAt }) {
  if (!arrivalAt) return '—';
  return day(arrivalAt) === day(departureAt) ? clock(arrivalAt) : `${clock(arrivalAt)} on ${day(arrivalAt)}`;
}

export default function MyJourneys() {
  const { bizProfile } = useAuth() || {};
  return bizProfile && getTypeConfig(bizProfile).type === 'TRANSIT' ? <AtWork /> : null;
}

function AtWork() {
  const { who, state, retry } = useMyWork();
  if (state === 'failed') return <Unchecked onRetry={() => retry()} />;
  // Remade for another person or business, so nothing of one is ever left under the other.
  return state === 'staff' ? <Driver key={`${who.businessId}:${who.userId}`} who={who} /> : null;
}

function Driver({ who }) {
  const active = usePaneActive(); // a folded page asks for nothing
  const drivesQ = useQuery({
    queryKey: ['my-journeys', who.businessId, who.userId, 'drives-here'],
    queryFn: () => myJourneysApi.drivesHere(who),
    refetchInterval: active ? EVERY : false, ...READ,
  });
  if (drivesQ.data === undefined || endsTrust(drivesQ.error)) {
    if (drivesQ.isFetching) return drivesQ.errorUpdateCount ? <Frame><Loading /></Frame> : null;
    return <Unchecked onRetry={() => drivesQ.refetch()} />;
  }
  return drivesQ.data ? <Journeys who={who} active={active} /> : null;
}

function Journeys({ who, active }) {
  const q = useQuery({
    queryKey: ['my-journeys', who.businessId, who.userId, 'schedule'],
    queryFn: () => myJourneysApi.list(who),
    refetchInterval: active ? EVERY : false, ...READ,
  });
  const rows = endsTrust(q.error) ? undefined : q.data;
  if (!rows) {
    return (
      <Frame>
        {q.isFetching ? <Loading /> : (
          <Failed inline testId="my-journeys-failed" onRetry={() => q.refetch()}
            title={isRefusal(q.error) ? 'The server did not open your journeys at this workplace.' : 'Your journeys could not be loaded just now.'} />
        )}
      </Frame>
    );
  }
  const more = rows.slice(FIRST);
  return (
    <Frame>
      {q.isError && (
        <Failed inline testId="my-journeys-old" title="This could not be refreshed, so it may be out of date." onRetry={() => q.refetch()} />
      )}
      {rows.length === 0 ? (
        <div>
          <div className="i-strong">No journeys are assigned to you</div>
          <p className="i-text" style={{ margin: 0 }}>Your manager assigns them. They appear here once they do.</p>
        </div>
      ) : (
        <>
          <p className="i-small" style={{ margin: 0 }}>Times are Ghana time.</p>
          <List rows={rows.slice(0, FIRST)} />
          {more.length > 0 && (
            <details>
              <summary className="i-text" style={{ minHeight: 48, cursor: 'pointer', paddingTop: 12 }}>{more.length} more</summary>
              <List rows={more} />
            </details>
          )}
        </>
      )}
    </Frame>
  );
}

function List({ rows }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'calc(var(--u) * 3)' }}>
      {rows.map((row) => <Journey key={row.id} row={row} />)}
    </ul>
  );
}

function Journey({ row: { trip, vehicle, status, role, assignmentDate } }) {
  const duty = ASSIGNMENT_STATUS[status];
  return (
    <li data-testid="my-journey" style={{ borderTop: '1px solid var(--line)', paddingTop: 'calc(var(--u) * 3)', overflowWrap: 'anywhere' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'calc(var(--u) * 2)', justifyContent: 'space-between' }}>
        <span className="i-strong">{trip ? `${day(trip.departureAt)}, ${clock(trip.departureAt)}` : day(assignmentDate)}</span>
        <Tag tone={duty.tone} mark={duty.mark}>{duty.label}</Tag>
      </div>
      {trip ? (
        <>
          <p className="i-text" style={{ margin: 0 }}>{known(trip.origin)} to {known(trip.destination)}</p>
          <p className="i-small" style={{ margin: 0 }}>
            Route: {known(trip.routeName)}. Arrives: {arrival(trip)}. Trip: {TRIP_STATUS[trip.status] || '—'}.
          </p>
        </>
      ) : <p className="i-text" style={{ margin: 0 }}>No trip is set for this duty.</p>}
      <p className="i-small" style={{ margin: 0 }}>Vehicle: {known(vehicle?.licensePlate)}. Your role: {ROLE[role] || '—'}.</p>
    </li>
  );
}

function Frame({ children }) {
  return (
    <Card data-testid="my-journeys" role="region" aria-label="My journeys">
      <CardHead><span>My journeys</span></CardHead>
      <CardBody><div style={{ display: 'grid', gap: 'calc(var(--u) * 3)' }}>{children}</div></CardBody>
    </Card>
  );
}

const Loading = () => <div role="status" aria-label="Loading your journeys"><Skel h={48} /></div>;
const Unchecked = ({ onRetry }) => (
  <Frame><Failed inline testId="my-journeys-failed" title="Your journeys could not be checked just now." onRetry={onRetry} /></Frame>
);

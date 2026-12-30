import { useEffect, useState } from 'react';
import StationRequests from './StationRequests';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { clean, dialled, directionsTo, readStations, stationDeskHours, stationHours as hours } from '@/lib/stationHours';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, isHeld, isLost } from '@/lib/liveRead';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { Card, CardBody, CardHead, Button, Failed, Skel } from '@/components/instrument';

const action = { display: 'inline-flex', minHeight: 48, alignItems: 'center', overflowWrap: 'anywhere' };

export default function StationDesk() {
  const { bizProfile, isAdminView } = useAuth();
  const { hasPermission, isOwner } = usePermission();
  const id = clean(bizProfile?.bizId);
  const [now, setNow] = useState(() => new Date());
  const today = now.toISOString().slice(0, 10);
  useEffect(() => {
    let timer;
    const tick = () => {
      clearTimeout(timer);
      setNow(new Date());
      timer = setTimeout(tick, 60000 - Date.now() % 60000);
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  const q = useQuery({
    ...ASK_NOW,
    queryKey: ['station-desk', id, today], queryFn: () => readStations(id),
    enabled: Boolean(id) && !isAdminView, retry: false, placeholderData: undefined,
  });
  if (isAdminView) return <p>Station work is available to the business team.</p>;
  return <div className="i-stack">
    <StationRequests />
    <Card data-testid="station-desk">
    <CardHead style={{ flexWrap: 'wrap', gap: 4 }}><span>Station desk</span>{id && !isHeld(q) && <Button style={{ minHeight: 48 }} variant="ghost" disabled={q.isFetching} onClick={() => q.refetch()}>Refresh stations</Button>}</CardHead>
    <CardBody>
      <p className="i-small" style={{ marginBottom: 16 }}>Branch hours in Ghana time. Pump readings and sales are unavailable here.</p>
      <OutOfDate query={q} subject="The station list" style={{ marginBlock: 16 }} />
      {!id ? <p role="alert">The business ID is unavailable.</p>
        : isLost(q) ? <Failed inline title="Could not read the stations" />
        : !q.data ? <Skel style={{ height: 80 }} />
        : !q.data.length ? <p>No stations are published yet.</p>
        : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
          {q.data.map((row) => {
            const phone = dialled(row);
            const directions = directionsTo(row);
            const exceptions = Array.isArray(row.upcomingHoursExceptions) ? row.upcomingHoursExceptions : null;
            return <section key={row.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 16, overflowWrap: 'anywhere' }}>
              <h3 className="i-h2">{clean(row.label) || 'Station'}</h3>
              <p className="i-small" style={{ marginBlock: 6 }}>{[row.address, row.city, row.region].map(clean).filter(Boolean).join(', ') || '—'}</p>
              <strong>{stationDeskHours(row, now, !isHeld(q))}</strong>
              {!exceptions && <p>Holiday hours could not be checked.</p>}
              {(phone || directions) && <details>
                <summary style={{ minHeight: 48, cursor: 'pointer', paddingTop: 12 }}>Branch contacts and location</summary>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                  {phone && <a style={action} href={'tel:' + phone}>Call {clean(row.phoneNumber)}</a>}
                  {directions && <a style={action} href={directions} target="_blank" rel="noopener noreferrer" aria-label={'Directions to ' + (clean(row.label) || 'station') + ' (new tab)'}>Directions</a>}
                </div>
              </details>}
              <details><summary style={{ minHeight: 48, cursor: 'pointer', paddingTop: 10 }}>Next seven days</summary>
                {Array.from({ length: 7 }, (_, i) => {
                  const d = new Date(Date.parse(today) + (i + 1) * 86400000);
                  const date = d.toISOString().slice(0, 10);
                  return <p key={date}>{d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} · {hours(row, date)}</p>;
                })}
              </details>
            </section>;
          })}
        </div>}
      {(isOwner || hasPermission('fuel.board.manage')) && <Link style={{ ...action, marginRight: 20 }} to="/fuel-board">Say what fuel there is</Link>}
      {(isOwner || hasPermission('locations.manage')) && <Link style={action} to="/locations">Edit station details and hours</Link>}
    </CardBody>
    </Card>
  </div>;
}

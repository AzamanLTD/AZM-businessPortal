import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { clean, dayOf, dialled, directionsTo, readStations, stationHours as hours } from '@/lib/stationHours';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { Card, CardBody, CardHead, Button, Failed, Skel } from '@/components/instrument';

const action = { display: 'inline-flex', minHeight: 48, alignItems: 'center', overflowWrap: 'anywhere' };

export default function StationDesk() {
  const { bizProfile, isAdminView } = useAuth();
  const { hasPermission, isOwner } = usePermission();
  const id = clean(bizProfile?.bizId);
  const [today, setToday] = useState(dayOf);
  useEffect(() => {
    const tick = () => setToday(dayOf());
    const timer = setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  const q = useQuery({
    queryKey: ['station-desk', id, today], queryFn: () => readStations(id),
    enabled: Boolean(id) && !isAdminView, retry: false, placeholderData: undefined,
  });
  if (isAdminView) return <p>Station work is available to the business team.</p>;
  return <Card data-testid="station-desk">
    <CardHead><span>Station desk</span>{id && <Button variant="ghost" disabled={q.isFetching} onClick={() => q.refetch()}>Refresh stations</Button>}</CardHead>
    <CardBody>
      <p>Published locations · Ghana time. Fuel sales and pump readings are unavailable here.</p>
      {!id ? <p role="alert">The business ID is unavailable.</p>
        : q.isError ? <Failed inline title="Could not read the stations" onRetry={() => q.refetch()} />
        : !q.data ? <Skel style={{ height: 80 }} />
        : !q.data.length ? <p>No stations are published yet.</p>
        : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 16 }}>
          {q.data.map((row) => {
            const phone = dialled(row);
            const directions = directionsTo(row);
            const exceptions = Array.isArray(row.upcomingHoursExceptions) ? row.upcomingHoursExceptions : null;
            const changed = exceptions?.some((e) => e?.date === today);
            return <section key={row.id} style={{ borderTop: '1px solid var(--border)', overflowWrap: 'anywhere' }}>
              <h3>{clean(row.label) || 'Station'}</h3>
              <p>{[row.address, row.city, row.region].map(clean).filter(Boolean).join(', ') || '—'}</p>
              <strong>{changed ? 'Special hours today' : exceptions ? 'Today' : 'Usual hours today'} · {hours(row, today)}</strong>
              {!exceptions && <p>Holiday hours could not be checked.</p>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                {phone && <a style={action} href={'tel:' + phone}>Call {clean(row.phoneNumber)}</a>}
                {directions && <a style={action} href={directions} target="_blank" rel="noopener noreferrer" aria-label={'Directions to ' + (clean(row.label) || 'station') + ' (new tab)'}>Directions</a>}
              </div>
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
      {(isOwner || hasPermission('locations.manage')) && <Link style={action} to="/locations">Edit station details and hours</Link>}
    </CardBody>
  </Card>;
}

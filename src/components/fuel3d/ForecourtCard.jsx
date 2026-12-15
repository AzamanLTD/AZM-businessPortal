/**
 * Forecourt: the pumps and tanks of a fuel station on its Home page.
 *
 * Hidden unless the build switch VITE_FUEL_3D is on (the Home pane keeps its
 * plain note then). Its pumps and tanks come from useForecourtFeed; the server
 * serves neither yet, so today the card is the honest empty state, and no 3D
 * is offered because there is nothing to draw.
 *
 *   not-served  "not reported to Azaman yet": says so, draws nothing
 *   loading     a placeholder
 *   failed      said as a failure, with a retry
 *   ready       the flat forecourt by default; 3D only for a person who chose it,
 *               and never where 3D cannot run (see twinBlocker). A pump with no
 *               state, or a tank with no reading, is a dash and never idle or empty.
 * Read-only: nothing here changes a pump, a tank or a price.
 */
import { Suspense, lazy, useMemo, useState } from 'react';
import { Fuel } from '@/components/icons';
import { Card, CardBody, CardHead, Empty, Failed, Skel, Tag } from '@/components/instrument';
import { TwinViewToggle, readView, saveView } from '@/stage';
import { useTwinGate } from '@/stage/useTwinGate';
import { useAuth } from '@/lib/AuthContext';
import FlatForecourt from './FlatForecourt';
import { forecourtCounts, forecourtOf } from './fuelModel';
import { useForecourtFeed } from './fuelFeed';
import { FUEL_3D_ENABLED, sceneForecourt } from './fuelSupport';

const FuelTwin = lazy(() => import('./FuelTwin'));
const HEIGHT = 400;

function Shell({ children, right }) {
  return (
    <Card data-testid="forecourt-card">
      <CardHead><span>Forecourt</span>{right}</CardHead>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

function Ready({ feed }) {
  const { user } = useAuth() || {};
  const { tier, blocker } = useTwinGate(FUEL_3D_ENABLED);
  const [view, setViewState] = useState(() => readView('fuel', user?.id));
  const setView = (next) => { setViewState(next); saveView('fuel', user?.id, next); };
  const showing3d = view === '3d' && !blocker;
  const [selectedId, setSelectedId] = useState(null);

  const forecourt = useMemo(() => forecourtOf({ pumps: feed.pumps, tanks: feed.tanks }), [feed.pumps, feed.tanks]);
  const scene = useMemo(() => sceneForecourt(forecourt), [forecourt]);
  const counts = useMemo(() => forecourtCounts({ pumps: feed.pumps, tanks: feed.tanks }), [feed.pumps, feed.tanks]);
  const nothing = (feed.pumps?.length || 0) + (feed.tanks?.length || 0) === 0;

  const missing = [feed.pumps === null ? 'pumps' : null, feed.tanks === null ? 'tanks' : null].filter(Boolean);
  const toggle = nothing ? null : <TwinViewToggle label="Forecourt view" view={showing3d ? '3d' : '2d'} blocker={blocker} onChange={setView} what="See the forecourt in 3D" />;

  return (
    <Shell right={toggle}>
      {missing.length > 0 && (
        <p className="i-small" role="status" data-testid="forecourt-partial" style={{ margin: '0 0 10px' }}>The {missing.join(' and ')} could not be read, so they are not drawn here.</p>
      )}
      {nothing ? (
        <Empty icon={Fuel} title="No pumps or tanks set up yet" body="Pumps and tanks the station reports appear here." />
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }} data-testid="forecourt-counts">
            {feed.pumps !== null && <Tag tone="neutral">{counts.busy} of {counts.pumps} pumps in use</Tag>}
            {counts.offline > 0 && <Tag tone="neutral">{counts.offline} offline</Tag>}
            {counts.issues > 0 && <Tag tone="stop">{counts.issues} with an issue</Tag>}
            {counts.unknownPumps > 0 && <Tag tone="neutral">{counts.unknownPumps} with a state not known</Tag>}
            {feed.tanks !== null && <Tag tone={counts.lowTanks > 0 ? 'hold' : 'neutral'}>{counts.lowTanks} low tanks</Tag>}
            {counts.unknownTanks > 0 && <Tag tone="neutral">{counts.unknownTanks} with no reading</Tag>}
          </div>
          {showing3d ? (
            <Suspense fallback={<Skel h={HEIGHT} />}>
              <FuelTwin forecourt={forecourt} scene={scene} tier={tier} height={HEIGHT} now={feed.now ? new Date(feed.now) : undefined} selectedId={selectedId} onSelect={setSelectedId} />
            </Suspense>
          ) : (
            <FlatForecourt forecourt={forecourt} selectedId={selectedId} tier={tier} onSelect={setSelectedId} />
          )}
        </>
      )}
    </Shell>
  );
}

/** `feed` is for tests and the look-at harness; the page leaves it out and the card asks useForecourtFeed. */
export default function ForecourtCard({ feed: given }) {
  const asked = useForecourtFeed();
  const feed = given || asked;
  if (!FUEL_3D_ENABLED) return null;
  if (feed.status === 'loading') return <Shell><Skel h={HEIGHT / 2} /></Shell>;
  if (feed.status === 'failed') return <Shell><Failed inline title="The forecourt could not be loaded" onRetry={feed.retry} /></Shell>;
  if (feed.status === 'not-served') {
    return (
      <Shell>
        <div data-testid="forecourt-not-served">
          <Empty icon={Fuel} title="Pumps and tanks are not reported to Azaman yet" body="The money and the orders above are the real ones. Each pump's state and each tank's level appear here once the station reports them; until then nothing is drawn rather than guessed." />
        </div>
      </Shell>
    );
  }
  return <Ready feed={feed} />;
}

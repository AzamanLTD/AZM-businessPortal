/**
 * Floor: a small, calm preview of the restaurant's tables on the Home page.
 *
 * It reuses the floor twin (the same FloorTwin and FlatFloorPlan the Floor
 * plan page draws) and the same data: the same two requests under the same
 * query keys, so Home and the Floor plan page share one answer. Nothing here
 * changes a table.
 *
 *   hidden        when the 3D switch (VITE_FLOOR_3D) is off, for an admin looking in,
 *                 and for anyone without the right the server asks for
 *   2D            the flat plan, unless this person chose 3D on the Floor plan page
 *                 (their saved choice), and always where 3D cannot run (reduced motion,
 *                 no WebGL2, a weak device, Still quality)
 *   unknown       a table whose state is not known is a grey "—", never counted as free
 *   read-only     tapping a table opens the Floor plan page, where it is changed
 */
import { lazy, Suspense, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight } from '@/components/icons';
import { Card, CardBody, CardHead, Failed, Skel, Tag } from '@/components/instrument';
import { useAuth } from '@/lib/AuthContext';
import { locations as locApi } from '@/lib/api';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { failureText, useRight } from '@/lib/restaurantModel';
import { useTwinGate } from '@/stage/useTwinGate';
import FlatFloorPlan from '@/components/floor3d/FlatFloorPlan';
import { FLOOR_3D_ENABLED, readFloorView } from '@/components/floor3d/floor3dSupport';
import { layoutScene, serverStatusOf, twinVisual } from '@/components/floor3d/floorTwinModel';
import { savedLayoutOf } from '@/components/floor3d/savedLayout';

const FloorTwin = lazy(() => import('@/components/floor3d/FloorTwin'));

const HEIGHT = 300;
const noPending = () => null;

function FloorCard({ children, action }) {
  return (
    <Card data-testid="floor-preview">
      <CardHead>
        <span>Floor</span>
        {action ?? <Link to="/restaurant-tables" className="i-btn i-btn--ghost i-btn--xs">Floor plan <ChevronRight size={14} strokeWidth={1.75} aria-hidden /></Link>}
      </CardHead>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

function Inner({ enabled }) {
  const navigate = useNavigate();
  const { isAdminView, user } = useAuth() || {};
  const right = useRight('restaurant.tables.manage');
  const ask = right.ask && !isAdminView;
  const { tier, blocker } = useTwinGate(enabled);

  // The same keys and requests as the Floor plan page.
  const locs = useQuery({ queryKey: ['biz-locations-tables-page'], queryFn: () => locApi.list(), enabled: ask });
  const branches = (locs.data?.locations || []).filter((l) => l.isActive);
  const branchId = branches[0]?.id || '';
  const tablesQ = useQuery({
    queryKey: ['restaurant-tables', branchId],
    queryFn: () => restaurantOpsApi.getTables({ locationId: branchId }),
    enabled: ask && Boolean(branchId),
  });
  const tables = useMemo(() => tablesQ.data?.tables || [], [tablesQ.data]);
  const byId = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  const scene = useMemo(() => layoutScene(tables, savedLayoutOf), [tables]);
  const statusOf = useMemo(() => (id) => serverStatusOf(byId.get(id)), [byId]);
  const open = () => navigate('/restaurant-tables');

  if (!ask) return null;
  const loading = right.pending || locs.isLoading || (Boolean(branchId) && tablesQ.isLoading);
  const failed = locs.isError ? locs : tablesQ.isError ? tablesQ : null;

  if (loading) return <FloorCard><Skel h={HEIGHT} /></FloorCard>;
  if (failed) {
    const words = failureText(failed.error, 'the floor');
    return <FloorCard><Failed inline title={words.title} onRetry={() => failed.refetch()} /></FloorCard>;
  }
  if (branches.length === 0 || tables.length === 0) {
    return (
      <FloorCard>
        <p className="i-muted" style={{ margin: 0 }} data-testid="floor-preview-empty">
          {branches.length === 0 ? 'No branch yet. Tables belong to a branch.' : 'No tables on this branch yet.'}{' '}
          <Link to="/restaurant-tables" className="i-link">Open the floor plan</Link>
        </p>
      </FloorCard>
    );
  }

  // Counts from what the server said; a table whose state is not known is counted apart, never as free.
  const visuals = tables.map((t) => twinVisual(t));
  const free = visuals.filter((v) => v.known && v.group === 'free').length;
  const unknown = visuals.filter((v) => !v.known).length;
  const showing3d = enabled && !blocker && readFloorView(user?.id) === '3d';
  const flatHeight = Math.min(HEIGHT, Math.max(120, Math.max(...tables.map((t, i) => { const s = savedLayoutOf(t, i); return s.y + s.h; })) + 16));
  const clipped = !showing3d && Math.max(...tables.map((t, i) => { const s = savedLayoutOf(t, i); return s.y + s.h; })) + 16 > HEIGHT;

  return (
    <FloorCard>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12 }} data-testid="floor-preview-counts">
        <Tag tone="neutral">{tables.length} table{tables.length === 1 ? '' : 's'}</Tag>
        <Tag tone="go">{free} free</Tag>
        {unknown > 0 && <Tag tone="neutral">{unknown} not known —</Tag>}
        {branches.length > 1 && <span className="i-small">First branch shown</span>}
      </div>
      {showing3d ? (
        <Suspense fallback={<Skel h={HEIGHT} />}>
          <FloorTwin scene={scene} tier={tier} height={HEIGHT} initialCamera="plan" compact statusOf={statusOf} pendingOf={noPending} onSelect={(id) => { if (id) open(); }} />
        </Suspense>
      ) : (
        <FlatFloorPlan tables={tables} spotOf={savedLayoutOf} selectedId={null} tier={tier} height={flatHeight} statusOf={statusOf} pendingOf={noPending} onSelect={(id) => { if (id) open(); }} />
      )}
      {clipped && <p className="i-small" style={{ margin: '8px 0 0' }}>The top of the floor. <Link to="/restaurant-tables" className="i-link">Open the whole plan</Link></p>}
    </FloorCard>
  );
}

/** Nothing is asked, and nothing is drawn, while the 3D switch is off. */
export default function FloorPreview({ enabled = FLOOR_3D_ENABLED }) {
  return enabled ? <Inner enabled /> : null;
}

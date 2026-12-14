/**
 * Floor plan: every table of a branch, what is happening at it, and the
 * waiting list at the door.
 *
 * Read as the server sends it:
 *   - GET /api/business-os/restaurant/tables lists a branch's tables, each with its open tab
 *     (dineInTabs, items included) and a `metadata` field the floor plan keeps its layout in;
 *     a table's status is its open tab's status, or OPEN when it has none;
 *   - opening a tab, adding to it and taking payment are the counter's (/dine-in), not this page's;
 *   - the layout (PATCH …/tables/:id/metadata) and the waiting list (…/restaurant/waitlist) are saved on the server.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Ban, Clock, Move, Plus, Trash2, X, Grid3x3, Receipt, Ruler } from '@/components/icons';
import { restaurantOpsApi as restaurantApi } from '@/lib/marketplaceApi';
import { locations as locApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import {
  Button, Card, CardHead, CardBody, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import {
  asNumber, counterOwns, failureText, minutesBetween, moneyIn, tabTotal, TABLE_STATUS_CHOICES, tableState, useRight,
} from '@/lib/restaurantModel';
import { useCediRate } from '@/lib/CediRate';
import {
  BLOCKER_TEXT, FLOOR_3D_ENABLED, readFloorView, recordedSize, saveFloorView, SIZE_LABEL, stillReason, tableDimensions,
  TABLE_SIZES, tileSize,
} from '@/components/floor3d/floor3dSupport';
import { aisleText, aisleWarnings, layoutScene, serverStatusOf } from '@/components/floor3d/floorTwinModel';
import FlatFloorPlan from '@/components/floor3d/FlatFloorPlan';
import { useAzTier } from '@/stage/useAzTier';

// The 3D floor twin (AzStage, three.js) is a separate chunk: nobody downloads it unless they open it.
const FloorTwin = lazy(() => import('@/components/floor3d/FloorTwin'));
const defaultSpot = (index) => ({ positionX: 40 + (index % 4) * 140, positionY: 30 + Math.floor(index / 4) * 130 });
const when = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** A status's own colour, for its dot and its word on a table. */
const TONE_INK = { go: 'var(--go)', hold: 'var(--hold)', stop: 'var(--stop)', cool: 'var(--cool)' };
/** One of a set of choices: a pill, the chosen one on the business's soft tint. */
const chip = (on) => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--h-sm)', padding: '0 14px',
  borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap', font: '500 13px/1 var(--font)',
  border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
});

export default function RestaurantTables() {
  const { rate } = useCediRate();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { isAdminView, user } = useAuth();
  const right = useRight('restaurant.tables.manage');
  const manage = right.can;

  // 2D is the floor plan; 3D is an opt-in view of the same tables. With reduced motion, no WebGL2 or the
  // Still quality the stage is on its Still tier and the flat plan is all there is.
  const [tier] = useAzTier();
  const blocker = useMemo(() => (!FLOOR_3D_ENABLED ? 'off' : tier === 'still' ? stillReason() : null), [tier]);
  const [view, setViewState] = useState(() => (FLOOR_3D_ENABLED ? readFloorView(user?.id) : '2d'));
  const setView = (next) => { setViewState(next); saveFloorView(user?.id, next); };

  const [locationId, setLocationId] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [layoutMode, setLayoutMode] = useState(false);
  const [twinDrag, setTwinDrag] = useState(null);         // { id, x, y, rotation?, moved } while a table is carried in 3D
  const twinDragRef = useRef(null);
  const [rejectedId, setRejectedId] = useState(null);     // a table whose change the server refused, shown for a moment
  const [config, setConfig] = useState(null);             // { table, shape, size, seats } in the table dialog
  const [newLabel, setNewLabel] = useState('');
  const [toDelete, setToDelete] = useState(null);
  const [partyOpen, setPartyOpen] = useState(false);
  const [party, setParty] = useState({ partyName: '', phone: '', partySize: '2', quotedWaitMinutes: '' });

  const ask = right.ask && !isAdminView;     // locations and tables are the owner's: refused to an admin looking in

  const locs = useQuery({ queryKey: ['biz-locations-tables-page'], queryFn: () => locApi.list(), enabled: ask });
  const branches = (locs.data?.locations || []).filter((l) => l.isActive);
  const branchId = locationId || branches[0]?.id || '';

  const tablesQ = useQuery({
    queryKey: ['restaurant-tables', branchId],
    queryFn: () => restaurantApi.getTables({ locationId: branchId }),
    enabled: ask && Boolean(branchId),
  });
  const tables = useMemo(() => tablesQ.data?.tables || [], [tablesQ.data]);
  const selected = tables.find((t) => t.id === selectedId) || null;

  const waiting = useQuery({ queryKey: ['restaurant-waitlist', 'WAITING'], queryFn: () => restaurantApi.getWaitlist('WAITING'), enabled: ask });
  const notified = useQuery({ queryKey: ['restaurant-waitlist', 'NOTIFIED'], queryFn: () => restaurantApi.getWaitlist('NOTIFIED'), enabled: ask });
  const parties = [...(waiting.data?.data || []), ...(notified.data?.data || [])]
    .filter((w) => !w.locationId || w.locationId === branchId)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  const waitFailed = waiting.isError || notified.isError;

  const refreshTables = () => qc.invalidateQueries({ queryKey: ['restaurant-tables'] });
  const refreshWaitlist = () => qc.invalidateQueries({ queryKey: ['restaurant-waitlist'] });
  // A change the server refused: that table shows it for a moment (TwinStateFrame), and the toast says why.
  useEffect(() => {
    if (!rejectedId) return undefined;
    const id = setTimeout(() => setRejectedId(null), 3500);
    return () => clearTimeout(id);
  }, [rejectedId]);
  const said = (err, did) => toast.stop(err.statusCode === 403 ? `You do not have the right to ${did}. ${err.message}` : (err.message || `Could not ${did}.`));

  const setStatus = useMutation({
    mutationFn: ({ id, status }) => restaurantApi.updateTableStatus(id, status),
    onSuccess: () => { toast.go('Table updated'); refreshTables(); },
    onError: (err, vars) => { setRejectedId(vars.id); said(err, 'change this table'); },
  });
  const addTable = useMutation({
    mutationFn: (label) => locApi.createTable(branchId, label),
    onSuccess: () => { toast.go('Table added'); setNewLabel(''); refreshTables(); },
    onError: (err) => said(err, 'add a table'),
  });
  const removeTable = useMutation({
    mutationFn: (id) => locApi.deleteTable(id),
    onSuccess: (res, id) => { toast.go('Table removed'); if (selectedId === id) setSelectedId(null); setToDelete(null); refreshTables(); },
    onError: (err) => { setToDelete(null); said(err, 'remove this table'); },
  });
  // The layout is kept on the server with the table, so every screen shows the same floor.
  const saveLayout = useMutation({
    mutationFn: ({ id, metadata }) => restaurantApi.updateTableMetadata(id, metadata),
    onMutate: ({ id, metadata }) => {
      qc.setQueryData(['restaurant-tables', branchId], (old) => (old ? { ...old, tables: old.tables.map((t) => (t.id === id ? { ...t, metadata } : t)) } : old));
    },
    onError: (err, vars) => { setRejectedId(vars.id); refreshTables(); said(err, 'save the layout'); },
    onSettled: () => refreshTables(),
  });
  const addParty = useMutation({
    mutationFn: (data) => restaurantApi.addWaitlist(data),
    onSuccess: (res) => { toast.go(`${res.data?.partyName || 'Party'} added to the waiting list`); setPartyOpen(false); setParty({ partyName: '', phone: '', partySize: '2', quotedWaitMinutes: '' }); refreshWaitlist(); },
    onError: (err) => said(err, 'add to the waiting list'),
  });
  const moveParty = useMutation({
    mutationFn: ({ id, data }) => restaurantApi.updateWaitlist(id, data),
    onSuccess: (res, vars) => { toast.go(vars.data.status === 'SEATED' ? 'Party seated' : 'Party marked as notified'); refreshWaitlist(); if (vars.data.status === 'SEATED') refreshTables(); },
    onError: (err) => said(err, 'change this party'),
  });
  const dropParty = useMutation({
    mutationFn: (id) => restaurantApi.removeWaitlist(id),
    onSuccess: () => { toast.go('Party removed'); refreshWaitlist(); },
    onError: (err) => said(err, 'remove this party'),
  });

  // The saved layout only, stable between renders. Both views draw from it.
  const savedLayoutOf = useCallback((table, index) => {
    const meta = table.metadata || {};
    const spot = defaultSpot(index);
    const shape = meta.shape === 'round' ? 'round' : 'rectangle';
    const size = recordedSize(meta.size);
    const seats = asNumber(meta.seats);
    // The tile is the table and its chairs: it follows the size, and a long table grows with its seats.
    const { w, h } = tileSize(tableDimensions(shape, size, seats));
    return {
      x: asNumber(meta.positionX) ?? spot.positionX,
      y: asNumber(meta.positionY) ?? spot.positionY,
      rotation: asNumber(meta.rotation) ?? 0,
      shape, size, seats, w, h,
    };
  }, []);
  const openConfig = (table, spot) => setConfig({ table, shape: spot.shape, size: spot.size || 'medium', seats: spot.seats ? String(spot.seats) : '' });
  const editFromScene = (id) => {
    const index = tables.findIndex((t) => t.id === id);
    if (index >= 0 && manage) openConfig(tables[index], savedLayoutOf(tables[index], index));
  };
  const metadataFor = (table, change) => ({ rotation: 0, ...(table.metadata || {}), ...change });

  // Moving or turning a table saves its place on the server; the table shows "updating…" until it answers.
  const commitSpot = (table, { x, y, rotation }) => {
    saveLayout.mutate({ id: table.id, metadata: metadataFor(table, { positionX: x, positionY: y, ...(rotation !== undefined ? { rotation } : {}) }) });
  };
  const setCarried = (next) => { twinDragRef.current = next; setTwinDrag(next); };
  const carriedFor = (id) => {
    const cur = twinDragRef.current;
    if (cur?.id === id) return cur;
    const index = tables.findIndex((t) => t.id === id);
    const spot = index >= 0 ? savedLayoutOf(tables[index], index) : { x: 0, y: 0 };
    return { id, x: spot.x, y: spot.y, rotation: spot.rotation, moved: false };
  };
  const carryTo = (id, spot) => setCarried({ ...carriedFor(id), x: spot.x, y: spot.y, moved: true });
  const turnTo = (id, rotation) => setCarried({ ...carriedFor(id), rotation, moved: true });
  const dropCarried = () => {
    const cur = twinDragRef.current;
    setCarried(null);
    const table = cur?.moved ? tables.find((t) => t.id === cur.id) : null;
    if (table) commitSpot(table, { x: cur.x, y: cur.y, rotation: cur.rotation });
  };

  const scene = useMemo(() => layoutScene(tables, savedLayoutOf), [tables, savedLayoutOf]);
  const narrowAisles = useMemo(() => aisleWarnings(scene.items), [scene]);
  const byId = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  // What the server says about a table, and what the person asked for that it has not confirmed yet.
  const statusOf = useCallback((id) => serverStatusOf(byId.get(id)), [byId]);
  const pendingOf = (id) => {
    if (rejectedId === id) return { status: 'rejected' };
    if (setStatus.isPending && setStatus.variables?.id === id) return { requested: setStatus.variables.status };
    if (saveLayout.isPending && saveLayout.variables?.id === id) return { requested: 'layout' };
    return null;
  };

  const count = (group) => tables.filter((t) => tableState(t).group === group).length;
  const freeTables = tables.filter((t) => tableState(t).group === 'free');

  if (right.denied) {
    return (
      <div data-testid="floor-plan">
        <PageHead title="Floor plan" lede="Every table, who is at it, and who is waiting for one." />
        <Empty icon={Ban} title="You do not have access to the floor plan"
          body="Seeing and changing tables needs the right “restaurant.tables.manage”. Ask the owner to give it to you." />
      </div>
    );
  }

  const tableFailure = tablesQ.isError ? failureText(tablesQ.error, 'the tables') : null;
  const branchFailure = locs.isError ? failureText(locs.error, 'the branches') : null;
  const loading = right.pending || (ask && (locs.isLoading || (Boolean(branchId) && tablesQ.isLoading)));
  const tab = selected?.currentTab ? (selected.dineInTabs || []).find((t) => t.id === selected.currentTab.id) || null : null;
  const total = tab ? tabTotal(tab) : null;
  const state = selected ? tableState(selected) : null;
  const showing3d = FLOOR_3D_ENABLED && view === '3d' && !blocker && !loading && !tableFailure && tables.length > 0;

  return (
    <div data-testid="floor-plan">
      <PageHead
        title="Floor plan"
        lede="Every table, who is at it, and who is waiting for one."
        actions={(
          <>
            {branches.length > 1 && (
              <Select aria-label="Branch" value={branchId} onChange={(e) => { setLocationId(e.target.value); setSelectedId(null); }}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </Select>
            )}
            {branches.length === 1 && <Tag>{branches[0].label}</Tag>}
            {manage && !isAdminView && <Button size="sm" variant={layoutMode ? 'primary' : 'default'} icon={Move} onClick={() => setLayoutMode(!layoutMode)}>{layoutMode ? 'Done arranging' : 'Arrange tables'}</Button>}
          </>
        )}
      />

      {isAdminView ? (
        <OwnerOnlyRefusal label="Locations and tables" testId="tables-owner-only" />
      ) : branchFailure ? (
        <Failed testId="floor-failed" title={branchFailure.title} body={branchFailure.body} onRetry={() => locs.refetch()} />
      ) : !loading && !locs.isError && branches.length === 0 ? (
        <Empty icon={Grid3x3} title="No branch yet" body="Tables belong to a branch. Add your branch in Locations first." />
      ) : (
        <>
          <div className="i-stat-row" style={{ marginBottom: 16 }}>
            <StatCard label="Free" value={count('free')} tone="go" hint="No tab open" loading={loading} failed={tablesQ.isError} />
            <StatCard label="Being served" value={count('busy')} hint="Seated, ordering or eating" loading={loading} failed={tablesQ.isError} />
            <StatCard label="Waiting to pay" value={count('bill')} tone={count('bill') > 0 ? 'hold' : 'neutral'} hint="The bill is on its way" loading={loading} failed={tablesQ.isError} />
            <StatCard label="To clear" value={count('clear')} hint="Paid, cancelled or being cleaned" loading={loading} failed={tablesQ.isError} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16, alignItems: 'start' }}>
            <Card>
              <CardHead>
                <div style={{ display: 'grid', gap: 2 }}>
                  <div>Tables</div>
                  <div className="i-small">{layoutMode ? 'Drag a table to move it, or focus it and use the arrow keys (R turns it). Select one to change its shape, size and seats.' : 'Select a table to see its tab.'}</div>
                </div>
                {FLOOR_3D_ENABLED && (
                  <div role="group" aria-label="Floor view" style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
                    <button type="button" style={chip(view === '2d')} aria-pressed={view === '2d'} onClick={() => setView('2d')}>2D</button>
                    <button
                      type="button"
                      style={{ ...chip(view === '3d' && !blocker), opacity: blocker ? 0.55 : 1, cursor: blocker ? 'not-allowed' : 'pointer' }}
                      aria-pressed={view === '3d' && !blocker}
                      disabled={Boolean(blocker)}
                      title={blocker ? BLOCKER_TEXT[blocker] : 'See the floor in 3D'}
                      onClick={() => setView('3d')}
                    >
                      3D
                    </button>
                  </div>
                )}
              </CardHead>
              <CardBody>
                {loading ? (
                  <Skel h={420} />
                ) : tableFailure ? (
                  <Failed inline title={tableFailure.title} onRetry={() => tablesQ.refetch()} />
                ) : tables.length === 0 ? (
                  <Empty icon={Grid3x3} title="No tables on this branch yet" body={manage ? 'Add the first one under “Add or remove tables”.' : 'The owner has not added any tables.'} />
                ) : showing3d ? (
                  <Suspense fallback={<Skel h={460} />}>
                    <FloorTwin
                      scene={scene}
                      drag={twinDrag}
                      editing={layoutMode && manage}
                      tier={tier}
                      selectedId={selectedId}
                      statusOf={statusOf}
                      pendingOf={pendingOf}
                      onSelect={setSelectedId}
                      onEdit={manage ? editFromScene : undefined}
                      onMove={carryTo}
                      onRotate={turnTo}
                      onDrop={dropCarried}
                    />
                  </Suspense>
                ) : (
                  <FlatFloorPlan
                    tables={tables}
                    spotOf={savedLayoutOf}
                    selectedId={selectedId}
                    editing={layoutMode && manage}
                    tier={tier}
                    statusOf={statusOf}
                    pendingOf={pendingOf}
                    onSelect={setSelectedId}
                    onConfigure={openConfig}
                    onCommit={commitSpot}
                  />
                )}
                {layoutMode && manage && narrowAisles.length > 0 && (
                  <div role="status" data-testid="aisle-warnings" style={{ marginTop: 12, display: 'grid', gap: 4, padding: '10px 12px', borderRadius: 'var(--r3)', border: '1px solid var(--stop-edge)', background: 'var(--stop-bg)', color: 'var(--stop)', font: '500 13px/1.4 var(--font)' }}>
                    {narrowAisles.slice(0, 3).map((w) => <div key={`${w.a}:${w.b}`}>{aisleText(w)}</div>)}
                    {narrowAisles.length > 3 && <div>And {narrowAisles.length - 3} more.</div>}
                  </div>
                )}
              </CardBody>
            </Card>

            <div style={{ display: 'grid', gap: 16 }}>
              <Card>
                <CardHead><div>{selected ? selected.label : 'Table'}</div>{selected && <Button size="sm" variant="ghost" iconOnly icon={X} aria-label="Close" onClick={() => setSelectedId(null)} />}</CardHead>
                <CardBody>
                  {!selected ? (
                    <p className="i-muted" style={{ margin: 0 }}>Select a table on the plan to see its tab and change its status.</p>
                  ) : (
                    <div style={{ display: 'grid', gap: 16 }}>
                      {manage && showing3d && (
                        <div>
                          <Button size="sm" icon={Ruler} data-testid="table-config-open" onClick={() => editFromScene(selected.id)}>Shape, size and seats</Button>
                        </div>
                      )}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Tag tone={state.tone}>{state.label}</Tag>
                        {selected.currentTab && <span className="i-small">{selected.currentTab.customerName} · opened <span className="i-num">{when(selected.currentTab.openedAt)} ({minutesBetween(selected.currentTab.openedAt)} min)</span></span>}
                      </div>

                      {tab && (
                        <div>
                          <p className="i-caption" style={{ marginBottom: 6 }}>On the tab</p>
                          {tab.items.length === 0 ? (
                            <p className="i-muted" style={{ margin: 0 }}>Nothing ordered yet.</p>
                          ) : (
                            <table className="i-table" aria-label="Items on the tab">
                              <tbody>
                                {tab.items.map((item) => (
                                  <tr key={item.id}>
                                    <td style={{ paddingLeft: 0 }}>{item.quantity}× {item.name}</td>
                                    <td data-numeric style={{ paddingRight: 0 }}>
                                      {total.unpriced.includes(item)
                                        ? <span style={{ color: 'var(--stop)' }}>{total.currency === 'GHS' ? 'No cedi price' : 'No price'}</span>
                                        : moneyIn(total.currency === 'GHS' ? item.lineTotalGhs : item.lineTotalUsdc, total.currency, rate)}
                                    </td>
                                  </tr>
                                ))}
                                <tr>
                                  <td style={{ paddingLeft: 0, fontWeight: 600, color: 'var(--text)' }}>Total so far</td>
                                  <td data-numeric style={{ paddingRight: 0, fontWeight: 600 }} data-testid="tab-total">
                                    {total.total == null ? 'Cannot be given' : moneyIn(total.total, total.currency, rate)}
                                  </td>
                                </tr>
                                {total.total == null && (
                                  <tr>
                                    <td colSpan={2} data-testid="tab-total-unpriced" className="i-small" style={{ paddingLeft: 0, paddingRight: 0, height: 'auto', paddingTop: 10, paddingBottom: 10 }}>
                                      The total cannot be given: {total.unpriced.map((i) => i.name || 'an item').join(', ')}
                                      {total.unpriced.length === 1 ? ' has' : ' have'} no {total.currency === 'GHS' ? 'cedi ' : ''}price on this tab.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          )}
                        </div>
                      )}

                      {counterOwns(selected) ? (
                        <div style={{ display: 'grid', gap: 10, justifyItems: 'start' }}>
                          <p className="i-small" style={{ margin: 0 }}>
                            This tab is being served at the counter. Adding to it and taking payment happen there.
                          </p>
                          <Button icon={Receipt} onClick={() => navigate('/dine-in')}>Open the counter</Button>
                        </div>
                      ) : manage && (
                        <div style={{ display: 'grid', gap: 8 }}>
                          <p className="i-caption">Set the status</p>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {TABLE_STATUS_CHOICES.map((choice) => (
                              <Button key={choice.status} size="sm"
                                style={selected.currentTab?.status === choice.status ? { background: 'var(--accent-soft)', borderColor: 'var(--accent-edge)', color: 'var(--accent-ink)' } : undefined}
                                busy={setStatus.isPending && setStatus.variables?.status === choice.status}
                                onClick={() => setStatus.mutate({ id: selected.id, status: choice.status })}>{choice.label}</Button>
                            ))}
                            {selected.currentTab && <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: selected.id, status: 'OPEN' })}>Free the table</Button>}
                          </div>
                          {!selected.currentTab && <p className="i-small" style={{ margin: 0 }}>Seating a table that has no tab records a walk-in guest at it.</p>}
                        </div>
                      )}
                    </div>
                  )}
                </CardBody>
              </Card>

              <Card>
                <CardHead>
                  <div style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                    <div>Waiting list</div>
                    <div className="i-small">Marking a party notified records it here; the guest is not messaged.</div>
                  </div>
                  {manage && <Button size="sm" icon={Plus} onClick={() => setPartyOpen(true)} style={{ flex: 'none' }}>Add a party</Button>}
                </CardHead>
                <CardBody style={{ paddingBottom: 8 }}>
                  {waiting.isLoading || notified.isLoading ? (
                    <Skel h={64} />
                  ) : waitFailed ? (
                    <Failed inline title="The waiting list could not be loaded just now." onRetry={() => { waiting.refetch(); notified.refetch(); }} />
                  ) : parties.length === 0 ? (
                    <Empty icon={Clock} title="Nobody is waiting" body="Parties you add appear here, oldest first." />
                  ) : (
                    <div className="i-rows">
                      {parties.map((p) => (
                        <div key={p.id} data-testid={`party-${p.id}`} className="i-row" style={{ flexWrap: 'wrap' }}>
                          <div className="i-row__main" style={{ flex: '1 1 160px' }}>
                            <div className="i-row__title">{p.partyName} · <span className="i-num">{p.partySize}</span></div>
                            <div className="i-row__meta">
                              {p.quotedWaitMinutes != null ? `Quoted ${p.quotedWaitMinutes} min` : 'No wait quoted'} · added {when(p.createdAt)}{p.phone ? ` · ${p.phone}` : ''}
                            </div>
                          </div>
                          <div className="i-row__end">
                            {p.status === 'NOTIFIED' ? <Tag tone="hold">Notified</Tag> : manage && (
                              <Button size="sm" onClick={() => moveParty.mutate({ id: p.id, data: { status: 'NOTIFIED' } })}>Mark notified</Button>
                            )}
                            {manage && freeTables.length > 0 && (
                              <Select aria-label={`Seat ${p.partyName}`} value="" style={{ maxWidth: 130, height: 'var(--h-sm)' }}
                                onChange={(e) => { if (e.target.value) moveParty.mutate({ id: p.id, data: { status: 'SEATED', tableId: e.target.value } }); }}>
                                <option value="">Seat at…</option>
                                {freeTables.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                              </Select>
                            )}
                            {manage && <Button size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Remove ${p.partyName}`} onClick={() => dropParty.mutate(p.id)} />}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>

              {manage && (
                <Card>
                  <CardHead>Add or remove tables</CardHead>
                  <CardBody>
                    <form style={{ display: 'flex', gap: 8, marginBottom: 8 }} onSubmit={(e) => { e.preventDefault(); if (newLabel.trim()) addTable.mutate(newLabel.trim()); else toast.stop('Give the table a name or number.'); }}>
                      <div style={{ flex: 1, minWidth: 0 }}><Input aria-label="New table name" placeholder="e.g. Table 15" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} /></div>
                      <Button type="submit" icon={Plus} busy={addTable.isPending} disabled={!branchId}>Add a table</Button>
                    </form>
                    {tables.length === 0 ? (
                      <p className="i-muted" style={{ margin: 0 }}>No tables on this branch.</p>
                    ) : (
                      <div className="i-rows">
                        {tables.map((t) => (
                          <div key={t.id} className="i-row" style={{ minHeight: 48, padding: '6px 0' }}>
                            <span className="i-row__title">{t.label}</span>
                            <Button size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Remove ${t.label}`} onClick={() => setToDelete(t)} />
                          </div>
                        ))}
                      </div>
                    )}
                  </CardBody>
                </Card>
              )}
            </div>
          </div>
        </>
      )}

      <Dialog open={Boolean(config)} onClose={() => setConfig(null)} title={config ? `${config.table.label}: shape, size and seats` : ''}>
        {config && (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="i-field">
              <span className="i-label">Shape</span>
              <div style={{ display: 'flex', gap: 8 }} role="group" aria-label="Shape">
                <button type="button" style={{ ...chip(config.shape === 'rectangle'), height: 'var(--h-md)', padding: '0 18px', fontSize: 14 }} onClick={() => setConfig({ ...config, shape: 'rectangle' })}>Square or long</button>
                <button type="button" style={{ ...chip(config.shape === 'round'), height: 'var(--h-md)', padding: '0 18px', fontSize: 14 }} onClick={() => setConfig({ ...config, shape: 'round' })}>Round</button>
              </div>
            </div>
            <div className="i-field">
              <span className="i-label">Size</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="group" aria-label="Size">
                {TABLE_SIZES.map((s) => (
                  <button key={s} type="button" aria-pressed={config.size === s} style={{ ...chip(config.size === s), height: 'var(--h-md)', padding: '0 18px', fontSize: 14 }} onClick={() => setConfig({ ...config, size: s })}>{SIZE_LABEL[s]}</button>
                ))}
              </div>
            </div>
            <Input label="Seats" type="number" min="1" max="30" value={config.seats} onChange={(e) => setConfig({ ...config, seats: e.target.value })} />
            <p className="i-small" style={{ margin: 0 }}>
              {config.shape === 'round'
                ? 'A round table widens if its seats would not fit around it.'
                : 'A long table grows in length with its seats, so every chair fits.'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setConfig(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => {
                const seats = parseInt(config.seats, 10);
                saveLayout.mutate({ id: config.table.id, metadata: metadataFor(config.table, { shape: config.shape, size: config.size, seats: Number.isFinite(seats) && seats > 0 ? seats : null }) });
                setConfig(null);
              }}>Save</Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog open={partyOpen} onClose={() => setPartyOpen(false)} title="Add a party to the waiting list">
        <form style={{ display: 'grid', gap: 12 }} onSubmit={(e) => {
          e.preventDefault();
          if (!party.partyName.trim()) { toast.stop('A name is needed.'); return; }
          addParty.mutate({
            partyName: party.partyName.trim(), phone: party.phone.trim() || undefined, partySize: parseInt(party.partySize, 10) || 2,
            quotedWaitMinutes: party.quotedWaitMinutes === '' ? undefined : parseInt(party.quotedWaitMinutes, 10), locationId: branchId || undefined,
          });
        }}>
          <Input label="Name" value={party.partyName} onChange={(e) => setParty({ ...party, partyName: e.target.value })} />
          <Input label="Phone" value={party.phone} onChange={(e) => setParty({ ...party, phone: e.target.value })} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Input label="Party size" type="number" min="1" value={party.partySize} onChange={(e) => setParty({ ...party, partySize: e.target.value })} />
            <Input label="Quoted wait (minutes)" type="number" min="0" value={party.quotedWaitMinutes} onChange={(e) => setParty({ ...party, quotedWaitMinutes: e.target.value })} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setPartyOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={addParty.isPending}>Add to the list</Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={Boolean(toDelete)} onClose={() => setToDelete(null)} title="Remove this table?">
        {toDelete && (
          <div style={{ display: 'grid', gap: 14 }}>
            <p className="i-text" style={{ margin: 0 }}>{toDelete.label} leaves the floor plan. Tabs already taken at it are kept.</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setToDelete(null)}>Keep it</Button>
              <Button variant="danger" busy={removeTable.isPending} onClick={() => removeTable.mutate(toDelete.id)}>Remove table</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

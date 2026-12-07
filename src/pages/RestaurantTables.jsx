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
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Ban, Clock, Move, Plus, Trash2, Users, X, Grid3x3, Receipt, Ruler } from 'lucide-react';
import { restaurantOpsApi as restaurantApi } from '@/lib/marketplaceApi';
import { locations as locApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import {
  Button, Card, CardHead, CardBody, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import PresentNowPanel from '@/components/presence/PresentNowPanel';
import {
  asNumber, counterOwns, failureText, minutesBetween, moneyIn, tabTotal, TABLE_STATUS_CHOICES, tableState, useRight,
} from '@/lib/restaurantModel';
import { useCediRate } from '@/lib/CediRate';
import {
  BLOCKER_TEXT, FLOOR_3D_ENABLED, floor3dBlocker, readFloorView, recordedSize, saveFloorView, SIZE_LABEL, tableDimensions,
  TABLE_SIZES, tileSize,
} from '@/components/floor3d/floor3dSupport';

// The 3D floor is a separate chunk: nobody downloads three.js unless they open it.
const FloorScene = lazy(() => import('@/components/floor3d/FloorScene'));

const TILE = 100;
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

  // 2D is the floor plan; 3D is an opt-in view of the same tables.
  const blocker = useMemo(() => (FLOOR_3D_ENABLED ? floor3dBlocker() : 'off'), []);
  const [view, setViewState] = useState(() => (FLOOR_3D_ENABLED ? readFloorView(user?.id) : '2d'));
  const setView = (next) => { setViewState(next); saveFloorView(user?.id, next); };

  const [locationId, setLocationId] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [layoutMode, setLayoutMode] = useState(false);
  const [drag, setDrag] = useState(null);                 // { id, dx, dy, x, y } while a tile is carried
  const [config, setConfig] = useState(null);             // { table, shape, size, seats } in the table dialog
  const [newLabel, setNewLabel] = useState('');
  const [toDelete, setToDelete] = useState(null);
  const [partyOpen, setPartyOpen] = useState(false);
  const [party, setParty] = useState({ partyName: '', phone: '', partySize: '2', quotedWaitMinutes: '' });
  const canvas = useRef(null);
  const justMoved = useRef(false);    // the click that ends a drag is not a click on the table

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
  const said = (err, did) => toast.stop(err.statusCode === 403 ? `You do not have the right to ${did}. ${err.message}` : (err.message || `Could not ${did}.`));

  const setStatus = useMutation({
    mutationFn: ({ id, status }) => restaurantApi.updateTableStatus(id, status),
    onSuccess: () => { toast.go('Table updated'); refreshTables(); },
    onError: (err) => said(err, 'change this table'),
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
    onError: (err) => { refreshTables(); said(err, 'save the layout'); },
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

  const layoutOf = (table, index) => {
    const spot = savedLayoutOf(table, index);
    return drag?.id === table.id ? { ...spot, x: drag.x, y: drag.y } : spot;
  };
  // The scene's copy: the saved layout only (no drag in 3D), stable between renders.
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
      shape, size, seats, w, h,
    };
  }, []);
  const openConfig = (table, spot) => setConfig({ table, shape: spot.shape, size: spot.size || 'medium', seats: spot.seats ? String(spot.seats) : '' });
  const editFromScene = (id) => {
    const index = tables.findIndex((t) => t.id === id);
    if (index >= 0 && manage) openConfig(tables[index], savedLayoutOf(tables[index], index));
  };
  const metadataFor = (table, change) => ({ rotation: 0, ...(table.metadata || {}), ...change });

  const startDrag = (event, table, index) => {
    if (!layoutMode || !manage) return;
    const box = event.currentTarget.getBoundingClientRect();
    const spot = layoutOf(table, index);
    setDrag({ id: table.id, dx: event.clientX - box.left, dy: event.clientY - box.top, x: spot.x, y: spot.y, w: spot.w, h: spot.h, moved: false });
  };
  const moveDrag = (event) => {
    if (!drag || !canvas.current) return;
    const box = canvas.current.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(event.clientX - box.left - drag.dx, box.width - (drag.w ?? TILE))) / 10) * 10;
    const y = Math.round(Math.max(0, Math.min(event.clientY - box.top - drag.dy, box.height - (drag.h ?? TILE))) / 10) * 10;
    setDrag({ ...drag, x, y, moved: true });
  };
  const endDrag = () => {
    justMoved.current = Boolean(drag?.moved);
    if (drag?.moved) {
      const table = tables.find((t) => t.id === drag.id);
      if (table) saveLayout.mutate({ id: table.id, metadata: metadataFor(table, { positionX: drag.x, positionY: drag.y }) });
    }
    setDrag(null);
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
  const showing3d = FLOOR_3D_ENABLED && view === '3d' && !blocker && !layoutMode && !loading && !tableFailure && tables.length > 0;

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
                  <div className="i-small">{layoutMode ? 'Drag a table to move it. Select one to change its shape, size and seats.' : 'Select a table to see its tab.'}</div>
                </div>
                {FLOOR_3D_ENABLED && !layoutMode && (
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
                    <FloorScene
                      tables={tables}
                      layoutOf={savedLayoutOf}
                      tile={TILE}
                      stateOf={tableState}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      onEdit={manage ? editFromScene : undefined}
                    />
                  </Suspense>
                ) : (
                  <div
                    ref={canvas}
                    data-testid="floor-canvas"
                    onMouseMove={moveDrag}
                    onMouseUp={endDrag}
                    onMouseLeave={endDrag}
                    // The dot grid is the floor's own: tables snap to it when they are moved.
                    style={{ position: 'relative', height: 460, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface-sunk)', backgroundImage: 'radial-gradient(var(--line-firm) 1px, transparent 1px)', backgroundSize: '20px 20px', overflow: 'hidden' }}
                  >
                    {tables.map((table, index) => {
                      const spot = layoutOf(table, index);
                      const st = tableState(table);
                      const on = table.id === selectedId;
                      return (
                        <button
                          key={table.id}
                          type="button"
                          aria-label={`${table.label}, ${st.label}`}
                          aria-pressed={on}
                          data-testid={`table-${table.id}`}
                          onMouseDown={(e) => startDrag(e, table, index)}
                          onClick={() => {
                            if (justMoved.current) { justMoved.current = false; return; }
                            if (layoutMode && manage) openConfig(table, spot);
                            setSelectedId(table.id);
                          }}
                          // A table is a plain tile: its status is the dot and the word on it, never its fill.
                          style={{
                            position: 'absolute', left: spot.x, top: spot.y, width: spot.w, height: spot.h, display: 'flex', flexDirection: 'column',
                            alignItems: 'center', justifyContent: 'center', gap: spot.h < 100 ? 3 : 5, padding: spot.h < 100 ? 6 : 8, cursor: layoutMode ? 'grab' : 'pointer', userSelect: 'none',
                            borderRadius: spot.shape === 'round' ? '50%' : 'var(--r4)', font: 'inherit',
                            border: `1px solid ${on ? 'var(--accent-ink)' : 'var(--line-firm)'}`,
                            outline: on ? '1px solid var(--accent-ink)' : 'none', outlineOffset: -2,
                            background: on ? 'var(--accent-soft)' : 'var(--surface)',
                            color: 'var(--text)', zIndex: drag?.id === table.id ? 5 : 1,
                          }}
                        >
                          <span style={{ font: '600 14px/1.2 var(--font)', textAlign: 'center', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: spot.h < 100 ? 1 : 2, WebkitBoxOrient: 'vertical', maxWidth: '100%' }}>{table.label}</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: '100%', font: '500 13px/1.1 var(--font)', color: TONE_INK[st.tone] || 'var(--text-2)', textAlign: 'center' }}>
                            <i aria-hidden style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: 'currentColor' }} />{st.label}
                          </span>
                          {spot.seats != null && (
                            <span className="i-num" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, lineHeight: 1, color: 'var(--text-3)' }}><Users size={14} strokeWidth={1.75} />{spot.seats}</span>
                          )}
                        </button>
                      );
                    })}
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

              {/* Who is in the restaurant (Azaman Presence, presence.view): draws nothing for anyone else. */}
              <PresentNowPanel title="In the restaurant now" testId="floor-present-now" />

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

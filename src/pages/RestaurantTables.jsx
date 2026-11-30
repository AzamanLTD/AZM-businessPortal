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
import { useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Ban, Clock, Move, Plus, Trash2, Users, X, Grid3x3, Receipt } from 'lucide-react';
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

const TILE = 100;
const defaultSpot = (index) => ({ positionX: 40 + (index % 4) * 140, positionY: 30 + Math.floor(index / 4) * 130 });
const when = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function RestaurantTables() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { isAdminView } = useAuth();
  const right = useRight('restaurant.tables.manage');
  const manage = right.can;

  const [locationId, setLocationId] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [layoutMode, setLayoutMode] = useState(false);
  const [drag, setDrag] = useState(null);                 // { id, dx, dy, x, y } while a tile is carried
  const [config, setConfig] = useState(null);             // { table, shape, seats } in the table dialog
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
    const meta = table.metadata || {};
    const spot = defaultSpot(index);
    return {
      x: drag?.id === table.id ? drag.x : (asNumber(meta.positionX) ?? spot.positionX),
      y: drag?.id === table.id ? drag.y : (asNumber(meta.positionY) ?? spot.positionY),
      shape: meta.shape === 'round' ? 'round' : 'rectangle',
      seats: asNumber(meta.seats),
    };
  };
  const metadataFor = (table, change) => ({ rotation: 0, ...(table.metadata || {}), ...change });

  const startDrag = (event, table, index) => {
    if (!layoutMode || !manage) return;
    const box = event.currentTarget.getBoundingClientRect();
    const spot = layoutOf(table, index);
    setDrag({ id: table.id, dx: event.clientX - box.left, dy: event.clientY - box.top, x: spot.x, y: spot.y, moved: false });
  };
  const moveDrag = (event) => {
    if (!drag || !canvas.current) return;
    const box = canvas.current.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(event.clientX - box.left - drag.dx, box.width - TILE)) / 10) * 10;
    const y = Math.round(Math.max(0, Math.min(event.clientY - box.top - drag.dy, box.height - TILE)) / 10) * 10;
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
                <div>
                  <div className="i-h2">Tables</div>
                  <div className="i-section__lede">{layoutMode ? 'Drag a table to move it. Select one to change its shape and seats.' : 'Select a table to see its tab.'}</div>
                </div>
              </CardHead>
              <CardBody>
                {loading ? (
                  <Skel h={420} />
                ) : tableFailure ? (
                  <Failed inline title={tableFailure.title} onRetry={() => tablesQ.refetch()} />
                ) : tables.length === 0 ? (
                  <Empty icon={Grid3x3} title="No tables on this branch yet" body={manage ? 'Add the first one under “Add or remove tables”.' : 'The owner has not added any tables.'} />
                ) : (
                  <div
                    ref={canvas}
                    data-testid="floor-canvas"
                    onMouseMove={moveDrag}
                    onMouseUp={endDrag}
                    onMouseLeave={endDrag}
                    style={{ position: 'relative', height: 460, borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: 'var(--surface-sunk)', backgroundImage: 'radial-gradient(var(--line) 1px, transparent 1px)', backgroundSize: '20px 20px', overflow: 'hidden' }}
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
                            if (layoutMode && manage) setConfig({ table, shape: spot.shape, seats: spot.seats ? String(spot.seats) : '' });
                            setSelectedId(table.id);
                          }}
                          style={{
                            position: 'absolute', left: spot.x, top: spot.y, width: TILE, height: TILE, display: 'flex', flexDirection: 'column',
                            alignItems: 'center', justifyContent: 'center', gap: 4, padding: 6, cursor: layoutMode ? 'grab' : 'pointer', userSelect: 'none',
                            borderRadius: spot.shape === 'round' ? '50%' : 'var(--r3)',
                            border: `2px solid ${on ? 'var(--accent-edge)' : st.tone === 'go' ? 'var(--go-edge)' : st.tone === 'stop' ? 'var(--stop-edge)' : st.tone === 'hold' ? 'var(--hold-edge)' : 'var(--line-firm)'}`,
                            background: on ? 'var(--accent-soft)' : st.tone === 'go' ? 'var(--go-bg)' : st.tone === 'stop' ? 'var(--stop-bg)' : st.tone === 'hold' ? 'var(--hold-bg)' : 'var(--surface)',
                            color: 'var(--text)', zIndex: drag?.id === table.id ? 5 : 1, boxShadow: drag?.id === table.id ? 'var(--d2)' : 'none',
                          }}
                        >
                          <span style={{ font: '700 13px/1.15 var(--font)', textAlign: 'center', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', maxWidth: '100%' }}>{table.label}</span>
                          <span style={{ font: '600 10.5px/1 var(--font)', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-2)' }}>{st.label}</span>
                          {spot.seats != null && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, font: '500 11px/1 var(--font)', color: 'var(--text-3)' }}><Users size={11} />{spot.seats}</span>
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
                <CardHead><div className="i-h2">{selected ? selected.label : 'Table'}</div>{selected && <Button size="xs" variant="ghost" iconOnly icon={X} aria-label="Close" onClick={() => setSelectedId(null)} />}</CardHead>
                <CardBody>
                  {!selected ? (
                    <p style={{ margin: 0, font: '400 13px/1.5 var(--font)', color: 'var(--text-3)' }}>Select a table on the plan to see its tab and change its status.</p>
                  ) : (
                    <div style={{ display: 'grid', gap: 14 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Tag tone={state.tone}>{state.label}</Tag>
                        {selected.currentTab && <span style={{ font: '400 12.5px/1.3 var(--font)', color: 'var(--text-3)' }}>{selected.currentTab.customerName} · opened {when(selected.currentTab.openedAt)} ({minutesBetween(selected.currentTab.openedAt)} min)</span>}
                      </div>

                      {tab && (
                        <div>
                          <div style={{ font: '650 12px/1 var(--font)', color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>On the tab</div>
                          {tab.items.length === 0 ? (
                            <p style={{ margin: 0, font: '400 13px/1.4 var(--font)', color: 'var(--text-3)' }}>Nothing ordered yet.</p>
                          ) : (
                            <table className="i-table" aria-label="Items on the tab">
                              <tbody>
                                {tab.items.map((item) => (
                                  <tr key={item.id}>
                                    <td>{item.quantity}× {item.name}</td>
                                    <td data-numeric>
                                      {total.unpriced.includes(item)
                                        ? <span style={{ color: 'var(--stop-ink, var(--text-3))' }}>{total.currency === 'GHS' ? 'No cedi price' : 'No price'}</span>
                                        : moneyIn(total.currency === 'GHS' ? item.lineTotalGhs : item.lineTotalUsdc, total.currency)}
                                    </td>
                                  </tr>
                                ))}
                                <tr>
                                  <td style={{ fontWeight: 650 }}>Total so far</td>
                                  <td data-numeric style={{ fontWeight: 650 }} data-testid="tab-total">
                                    {total.total == null ? 'Cannot be given' : moneyIn(total.total, total.currency)}
                                  </td>
                                </tr>
                                {total.total == null && (
                                  <tr>
                                    <td colSpan={2} data-testid="tab-total-unpriced" style={{ font: '400 12.5px/1.45 var(--font)', color: 'var(--text-3)' }}>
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
                        <div style={{ display: 'grid', gap: 8 }}>
                          <p style={{ margin: 0, font: '400 12.5px/1.45 var(--font)', color: 'var(--text-3)' }}>
                            This tab is being served at the counter. Adding to it and taking payment happen there.
                          </p>
                          <Button size="sm" icon={Receipt} onClick={() => navigate('/dine-in')}>Open the counter</Button>
                        </div>
                      ) : manage && (
                        <div style={{ display: 'grid', gap: 8 }}>
                          <div style={{ font: '650 12px/1 var(--font)', color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Set the status</div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {TABLE_STATUS_CHOICES.map((choice) => (
                              <Button key={choice.status} size="xs" variant={selected.currentTab?.status === choice.status ? 'primary' : 'default'}
                                busy={setStatus.isPending && setStatus.variables?.status === choice.status}
                                onClick={() => setStatus.mutate({ id: selected.id, status: choice.status })}>{choice.label}</Button>
                            ))}
                            {selected.currentTab && <Button size="xs" variant="outline" onClick={() => setStatus.mutate({ id: selected.id, status: 'OPEN' })}>Free the table</Button>}
                          </div>
                          {!selected.currentTab && <p style={{ margin: 0, font: '400 12px/1.45 var(--font)', color: 'var(--text-3)' }}>Seating a table that has no tab records a walk-in guest at it.</p>}
                        </div>
                      )}
                    </div>
                  )}
                </CardBody>
              </Card>

              <Card>
                <CardHead>
                  <div>
                    <div className="i-h2">Waiting list</div>
                    <div className="i-section__lede">Marking a party notified records it here; the guest is not messaged.</div>
                  </div>
                  {manage && <Button size="sm" icon={Plus} onClick={() => setPartyOpen(true)}>Add a party</Button>}
                </CardHead>
                <CardBody style={{ padding: 0 }}>
                  {waiting.isLoading || notified.isLoading ? (
                    <div style={{ padding: 14 }}><Skel h={64} /></div>
                  ) : waitFailed ? (
                    <div style={{ padding: 14 }}><Failed inline title="The waiting list could not be loaded just now." onRetry={() => { waiting.refetch(); notified.refetch(); }} /></div>
                  ) : parties.length === 0 ? (
                    <Empty icon={Clock} title="Nobody is waiting" body="Parties you add appear here, oldest first." />
                  ) : parties.map((p) => (
                    <div key={p.id} data-testid={`party-${p.id}`} style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between', flexWrap: 'wrap', padding: '10px 14px', borderTop: '1px solid var(--line)' }}>
                      <div style={{ minWidth: 0, flex: '1 1 160px' }}>
                        <div style={{ font: '650 13px/1.3 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' }}>{p.partyName} · {p.partySize}</div>
                        <div style={{ font: '400 12px/1.4 var(--font)', color: 'var(--text-3)' }}>
                          {p.quotedWaitMinutes != null ? `Quoted ${p.quotedWaitMinutes} min` : 'No wait quoted'} · added {when(p.createdAt)}{p.phone ? ` · ${p.phone}` : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {p.status === 'NOTIFIED' ? <Tag tone="hold">Notified</Tag> : manage && (
                          <Button size="xs" onClick={() => moveParty.mutate({ id: p.id, data: { status: 'NOTIFIED' } })}>Mark notified</Button>
                        )}
                        {manage && freeTables.length > 0 && (
                          <Select aria-label={`Seat ${p.partyName}`} value="" style={{ maxWidth: 130 }}
                            onChange={(e) => { if (e.target.value) moveParty.mutate({ id: p.id, data: { status: 'SEATED', tableId: e.target.value } }); }}>
                            <option value="">Seat at…</option>
                            {freeTables.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                          </Select>
                        )}
                        {manage && <Button size="xs" variant="ghost" iconOnly icon={Trash2} aria-label={`Remove ${p.partyName}`} onClick={() => dropParty.mutate(p.id)} />}
                      </div>
                    </div>
                  ))}
                </CardBody>
              </Card>

              {manage && (
                <Card>
                  <CardHead><div className="i-h2">Add or remove tables</div></CardHead>
                  <CardBody>
                    <form style={{ display: 'flex', gap: 8, marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); if (newLabel.trim()) addTable.mutate(newLabel.trim()); else toast.stop('Give the table a name or number.'); }}>
                      <div style={{ flex: 1 }}><Input aria-label="New table name" placeholder="e.g. Table 15" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} /></div>
                      <Button type="submit" size="md" busy={addTable.isPending} disabled={!branchId}>Add table</Button>
                    </form>
                    {tables.length === 0 ? (
                      <p style={{ margin: 0, font: '400 13px/1.4 var(--font)', color: 'var(--text-3)' }}>No tables on this branch.</p>
                    ) : tables.map((t) => (
                      <div key={t.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderTop: '1px solid var(--line)' }}>
                        <span style={{ font: '500 13px/1.3 var(--font)', overflowWrap: 'anywhere' }}>{t.label}</span>
                        <Button size="xs" variant="ghost" iconOnly icon={Trash2} aria-label={`Remove ${t.label}`} onClick={() => setToDelete(t)} />
                      </div>
                    ))}
                  </CardBody>
                </Card>
              )}
            </div>
          </div>
        </>
      )}

      <Dialog open={Boolean(config)} onClose={() => setConfig(null)} title={config ? `${config.table.label}: shape and seats` : ''}>
        {config && (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', gap: 8 }} role="group" aria-label="Shape">
              <Button variant={config.shape === 'rectangle' ? 'primary' : 'default'} onClick={() => setConfig({ ...config, shape: 'rectangle' })}>Square</Button>
              <Button variant={config.shape === 'round' ? 'primary' : 'default'} onClick={() => setConfig({ ...config, shape: 'round' })}>Round</Button>
            </div>
            <Input label="Seats" type="number" min="1" max="30" value={config.seats} onChange={(e) => setConfig({ ...config, seats: e.target.value })} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setConfig(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => {
                const seats = parseInt(config.seats, 10);
                saveLayout.mutate({ id: config.table.id, metadata: metadataFor(config.table, { shape: config.shape, seats: Number.isFinite(seats) && seats > 0 ? seats : null }) });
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
            <p style={{ margin: 0, font: '400 13.5px/1.5 var(--font)', color: 'var(--text-2)' }}>{toDelete.label} leaves the floor plan. Tabs already taken at it are kept.</p>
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

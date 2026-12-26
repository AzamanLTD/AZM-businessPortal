/**
 * Locations: the business's branches (address, hours, photos), their tables,
 * and holiday hours.
 *
 * The server (controllers/businessLocationController.js): the list needs
 * locations.manage, restaurant.tables.manage, reservations.view or
 * reservations.manage, and finds the business through the caller's own
 * ownership or employment (an admin looking in gets 404); each location comes
 * with its active tables. Changing a location needs locations.manage; its point
 * can be moved or taken away (both numbers or neither), a day left out of the
 * hours is a day nobody spoke about, and a deactivated location stays in the
 * list and can be opened again.
 * Tables need restaurant.tables.manage or locations.manage, and a table's
 * label stays taken even after it is removed. Holiday hours are
 * /api/business-os/locations/:id/hours-exceptions (locations.manage).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronDown, ChevronUp, Clock, ImagePlus, MapPin, Pencil, Plus, Trash2, X } from '@/components/icons';
import { locations as locApi, businessOS } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { uploadPicture, validateImageFile } from '@/lib/uploads';
import { Card, CardBody, PageHead, Button, Input, Tag, Empty, Skel, Dialog } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { toast } from '@/lib/toast';
import { Problem, NoRight } from '@/components/growth/Problem';
import { useMay, plainError, formatDateOnly, PAGE_STYLE } from '@/lib/growthShared';
import { businessTypeOf } from '@/lib/capabilities';
import { parseCoordinate } from '@/onboarding/placeModel';
import { safeImageUrl } from '@/lib/safeUrl';
import { hasCoordinates, pastedPair, readCoordinates } from '@/lib/locationCoordinates';
import { DAYS, DAY_CHOICES, DAY_LABELS, parseWeek, sameWeek, serializeWeek, weekProblem, weekSummary } from '@/lib/weekHours';

const BLANK = { label: '', address: '', city: '', region: '', country: 'GH', latitude: '', longitude: '', phoneNumber: '', galleryUrls: [], isPrimary: false };
const LIST_RIGHTS = ['locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage'];
const TABLE_READ = ['restaurant.tables.manage', 'restaurant.dinein.manage', 'locations.manage'];
const TABLE_WRITE = ['restaurant.tables.manage', 'locations.manage'];

// The branches, two to a row on a wide screen; one alone keeps its width.
const GRID = { display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(min(380px, 100%), 1fr))', alignItems: 'start' };

function Holidays({ loc }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [exc, setExc] = useState({ date: '', isClosed: false, openTime: '09:00', closeTime: '17:00', note: '' });
  const q = useQuery({ queryKey: ['hours-exceptions', loc.id], queryFn: () => businessOS.getHoursExceptions(loc.id), retry: false });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['hours-exceptions', loc.id] });
    qc.invalidateQueries({ queryKey: ['station-desk'] });
  };
  const add = useMutation({
    mutationFn: () => businessOS.addHoursException(loc.id, exc),
    onSuccess: () => { toast.go('Holiday hours added'); refresh(); setAdding(false); setExc({ date: '', isClosed: false, openTime: '09:00', closeTime: '17:00', note: '' }); },
    onError: (e) => toast.stop(plainError(e, 'The holiday hours could not be added.')),
  });
  const del = useMutation({
    mutationFn: (id) => businessOS.deleteHoursException(loc.id, id),
    onSuccess: () => { toast.go('Holiday hours removed'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'The holiday hours could not be removed.')),
  });
  const list = q.data?.exceptions || [];
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span className="i-caption">Holiday and special hours</span>
        <Button size="sm" variant="ghost" icon={adding ? undefined : Plus} onClick={() => setAdding((a) => !a)}>{adding ? 'Cancel' : 'Add holiday hours'}</Button>
      </div>
      {q.isLoading ? <Skel h={40} />
        : q.isError ? <Problem error={q.error} what="the holiday hours" right="locations.manage" onRetry={() => q.refetch()} />
          : list.length === 0 ? <span className="i-small">No holiday hours are set.</span>
            : list.map((e) => (
              <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, padding: '4px 4px 4px 12px', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', font: '400 14px/1.4 var(--font)', color: 'var(--text-2)', minWidth: 0 }}>
                <CalendarDays size={16} strokeWidth={1.75} color="var(--text-3)" style={{ flex: 'none' }} />
                <span className="i-num" style={{ fontWeight: 500, color: 'var(--text)', whiteSpace: 'nowrap' }}>{formatDateOnly(e.date)}</span>
                {e.isClosed ? <Tag>Closed</Tag> : <span className="i-num" style={{ color: 'var(--text-3)', whiteSpace: 'nowrap' }}>{e.openTime} to {e.closeTime}</span>}
                {e.note && <span style={{ color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{e.note}</span>}
                <Button size="sm" variant="ghost" iconOnly icon={X} aria-label="Remove these holiday hours" style={{ marginLeft: 'auto', flex: 'none' }} onClick={() => del.mutate(e.id)} />
              </div>
            ))}
      {adding && (
        <div style={{ display: 'grid', gap: 10, padding: 14, borderRadius: 'var(--r4)', border: '1px solid var(--line)' }}>
          <Input type="date" aria-label="Date" value={exc.date} onChange={(e) => setExc((x) => ({ ...x, date: e.target.value }))} />
          <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={exc.isClosed} onChange={(e) => setExc((x) => ({ ...x, isClosed: e.target.checked }))} /> Closed all day
          </label>
          {!exc.isClosed && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Input type="time" aria-label="Opens" value={exc.openTime} onChange={(e) => setExc((x) => ({ ...x, openTime: e.target.value }))} />
              <span className="i-small">to</span>
              <Input type="time" aria-label="Closes" value={exc.closeTime} onChange={(e) => setExc((x) => ({ ...x, closeTime: e.target.value }))} />
            </div>
          )}
          <Input placeholder="Note, such as Christmas Eve half day" value={exc.note} onChange={(e) => setExc((x) => ({ ...x, note: e.target.value }))} maxLength={255} />
          <div><Button size="sm" icon={Plus} busy={add.isPending} onClick={() => (exc.date ? add.mutate() : toast.stop('Choose the date.'))}>Save holiday hours</Button></div>
        </div>
      )}
    </div>
  );
}

function StationPin({ loc }) {
  const lat = parseCoordinate(String(loc.latitude ?? '').trim(), 90);
  const lng = parseCoordinate(String(loc.longitude ?? '').trim(), 180);
  if (lat === null || lng === null) return <span className="i-small">Map pin unavailable</span>;
  return <a className="i-btn i-btn--outline" style={{ minHeight: 48 }} target="_blank" rel="noopener noreferrer"
    aria-label={`Check ${loc.label} in Google Maps (opens a new tab)`}
    href={`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`}>Check map pin</a>;
}

function LocationCard({ loc, station, dining, canManage, canTables, canTablesRead, onEdit, onDeactivate, onReopen, reopening }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const gallery = Array.isArray(loc.galleryUrls) ? loc.galleryUrls.length : 0;
  const tablesQ = useQuery({
    queryKey: ['biz-location-tables', loc.id], queryFn: () => locApi.listTables(loc.id), enabled: open && canTablesRead, retry: false,
    initialData: loc.tables ? { success: true, tables: loc.tables } : undefined,
  });
  const tables = tablesQ.data?.tables || loc.tables || [];
  const refresh = () => { qc.invalidateQueries({ queryKey: ['biz-location-tables', loc.id] }); qc.invalidateQueries({ queryKey: ['biz-locations'] }); };
  const addTable = useMutation({
    mutationFn: () => locApi.createTable(loc.id, label.trim()),
    onSuccess: () => { toast.go('Table added'); setLabel(''); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'The table could not be added.')),
  });
  const removeTable = useMutation({
    mutationFn: (id) => locApi.deleteTable(id),
    onSuccess: () => { toast.go('Table removed'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'The table could not be removed.')),
  });

  return (
    <Card style={loc.isActive ? undefined : { opacity: 0.75 }}>
      <CardBody>
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', gap: 12, minWidth: 0 }}>
              <span style={{ width: 40, height: 40, flex: 'none', borderRadius: 'var(--r2)', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}><MapPin size={18} strokeWidth={1.75} /></span>
              <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="i-h3" style={{ overflowWrap: 'anywhere' }}>{loc.label}</span>
                  {loc.isPrimary && <Tag>Primary</Tag>}
                  {!hasCoordinates(loc) && <Tag>Not on the map</Tag>}
                </div>
                <div className="i-small">{loc.address}</div>
                {(loc.city || loc.region) && <div className="i-small">{[loc.city, loc.region].filter(Boolean).join(', ')}</div>}
              </div>
            </div>
            <Tag tone={loc.isActive ? 'go' : 'neutral'}>{loc.isActive ? 'Active' : 'Deactivated'}</Tag>
          </div>
          <div className="i-small" style={{ display: 'flex', gap: '6px 16px', flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Clock size={16} strokeWidth={1.75} /> {weekSummary(loc.operatingHours)}</span>
            <span className="i-num" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><ImagePlus size={16} strokeWidth={1.75} /> {gallery} photo{gallery === 1 ? '' : 's'}</span>
            {dining && <span className="i-num">{(loc.tables || []).length} table{(loc.tables || []).length === 1 ? '' : 's'}</span>}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {station && loc.phoneNumber && <span className="i-text" style={{ alignSelf: 'center' }}>{loc.phoneNumber}</span>}
            {station && <StationPin loc={loc} />}
            {canManage && <Button size="sm" icon={Pencil} onClick={onEdit}>Edit</Button>}
            {(canTablesRead || canManage) && <Button size="sm" icon={open ? ChevronUp : ChevronDown} onClick={() => setOpen((o) => !o)}>{dining ? 'Tables and holidays' : 'Holiday hours'}</Button>}
            {canManage && loc.isActive && <Button size="sm" variant="danger" icon={Trash2} onClick={onDeactivate}>Deactivate</Button>}
            {canManage && !loc.isActive && <Button size="sm" variant="primary" busy={reopening} onClick={onReopen}>Open it again</Button>}
          </div>
          {open && (
            <div style={{ display: 'grid', gap: 16, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
              {canManage && <Holidays loc={loc} />}
              {dining && <div style={{ display: 'grid', gap: 8 }}>
                <span className="i-caption">Tables</span>
                {!canTablesRead ? <NoRight what="the tables" right={TABLE_READ} />
                  : tablesQ.isError ? <Problem error={tablesQ.error} what="the tables" right={TABLE_READ} onRetry={() => tablesQ.refetch()} />
                    : tables.length === 0 ? <span className="i-small">No tables yet.</span>
                      : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {tables.map((t) => (
                            <span key={t.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, minHeight: 32, padding: canTables ? '0 0 0 12px' : '0 12px', borderRadius: 'var(--rp)', border: '1px solid var(--line)', font: '500 13px/1.3 var(--font)', color: 'var(--text-2)' }}>
                              {t.label}
                              {canTables && <Button size="sm" variant="ghost" iconOnly icon={X} aria-label={`Remove table ${t.label}`} onClick={() => { if (window.confirm(`Remove table "${t.label}"?`)) removeTable.mutate(t.id); }} />}
                            </span>
                          ))}
                        </div>
                      )}
                {canTables && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Input placeholder="Table name, such as Table 1" aria-label="New table name" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={50}
                        onKeyDown={(e) => { if (e.key === 'Enter' && label.trim()) addTable.mutate(); }} />
                    </div>
                    <Button icon={Plus} busy={addTable.isPending} onClick={() => (label.trim() ? addTable.mutate() : toast.stop('Give the table a name.'))}>Add a table</Button>
                  </div>
                )}
              </div>}
            </div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

export default function Locations() {
  const qc = useQueryClient();
  const { isAdminView, bizProfile } = useAuth() || {};
  const kind = businessTypeOf(bizProfile);
  const dining = kind === 'RESTAURANT';
  const station = kind === 'FUEL';
  const { ready, may } = useMay();
  const canList = may(LIST_RIGHTS) && !isAdminView;
  const canManage = may('locations.manage') && !isAdminView;
  const canTables = may(TABLE_WRITE) && !isAdminView;
  const canTablesRead = dining && may(TABLE_READ) && !isAdminView;

  const [modal, setModal] = useState(null); // null | 'create' | a location
  const [form, setForm] = useState(BLANK);
  const [hours, setHours] = useState(() => parseWeek(null));
  const [uploading, setUploading] = useState(false);

  const q = useQuery({ queryKey: ['biz-locations'], queryFn: () => locApi.list(), enabled: ready && canList, retry: false });
  const locs = q.data?.success !== false && Array.isArray(q.data?.locations) ? q.data.locations : null;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['biz-locations'] });
    qc.invalidateQueries({ queryKey: ['station-desk'] });
    qc.invalidateQueries({ queryKey: ['build-place', 'locations', bizProfile?.id] });
  };

  const create = useMutation({
    mutationFn: (d) => locApi.create(d),
    onSuccess: () => { toast.go('Location added'); refresh(); setModal(null); },
    onError: (e) => toast.stop(plainError(e, 'The location could not be added.')),
  });
  const update = useMutation({
    mutationFn: ({ id, data }) => locApi.update(id, data),
    onSuccess: () => { toast.go('Location updated'); refresh(); setModal(null); },
    onError: (e) => toast.stop(plainError(e, 'The location could not be updated.')),
  });
  const deactivate = useMutation({
    mutationFn: (id) => locApi.remove(id),
    onSuccess: () => { toast.go('Location deactivated'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'The location could not be deactivated.')),
  });

  const reopen = useMutation({
    mutationFn: (id) => locApi.update(id, { isActive: true }),
    onSuccess: () => { toast.go('Location opened again'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'The location could not be opened again.')),
  });

  const openCreate = () => { setForm(BLANK); setHours(parseWeek(null)); setModal('create'); };
  const openEdit = (loc) => {
    const has = hasCoordinates(loc);
    setForm({ ...BLANK, ...loc, latitude: has ? String(loc.latitude) : '', longitude: has ? String(loc.longitude) : '', city: loc.city || '', region: loc.region || '', country: loc.country || '', phoneNumber: loc.phoneNumber || '', galleryUrls: loc.galleryUrls || [] });
    setHours(parseWeek(loc.operatingHours));
    setModal(loc);
  };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // One paste from Google Maps fills both boxes.
  const setPoint = (k) => (e) => { const pair = pastedPair(e.target.value); setForm((f) => ({ ...f, ...(pair || { [k]: e.target.value }) })); };
  const setDay = (d, change) => setHours((h) => ({ ...h, [d]: { ...h[d], ...change } }));

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bad = validateImageFile(file);
    if (bad) return toast.stop(bad);
    if (form.galleryUrls.length >= 10) return toast.stop('A location holds at most 10 photos.');
    setUploading(true);
    try { const url = await uploadPicture(file, 'branches'); setForm((f) => ({ ...f, galleryUrls: [...f.galleryUrls, url] })); toast.go('Photo added'); }
    catch (err) { toast.stop(plainError(err, 'The photo could not be added.')); }
    finally { setUploading(false); }
  };

  const submit = () => {
    if (!form.label.trim()) return toast.stop('Give the branch a name.');
    if (!form.address.trim()) return toast.stop('Enter the address.');
    const editing = modal !== 'create';
    // Coordinates are optional (an online-only location has none) but never half given.
    const point = readCoordinates(form.latitude, form.longitude);
    if (!point.ok) return toast.stop(point.error);
    const wrong = weekProblem(hours);
    if (wrong) return toast.stop(wrong);
    // An edit sends the point and the hours only when somebody changed them:
    // correcting a phone number must not put words in the mouth of the branch.
    const before = editing ? readCoordinates(modal.latitude, modal.longitude).coordinates : null;
    const had = editing && hasCoordinates(modal) ? before : null;
    const moved = JSON.stringify(had) !== JSON.stringify(point.coordinates);
    const newHours = !editing || !sameWeek(hours, parseWeek(modal.operatingHours));
    const payload = {
      label: form.label.trim(), address: form.address.trim(), city: form.city, region: form.region, country: form.country, phoneNumber: form.phoneNumber,
      galleryUrls: form.galleryUrls, isPrimary: form.isPrimary,
      ...(newHours ? { operatingHours: serializeWeek(hours) } : {}),
      ...(moved ? point.coordinates || { latitude: null, longitude: null } : {}),
    };
    if (editing) update.mutate({ id: modal.id, data: payload }); else create.mutate(payload);
  };

  const body = isAdminView ? <OwnerOnlyRefusal label="Locations" testId="locations-owner-only" />
    : ready && !canList ? <NoRight what="the locations" right={LIST_RIGHTS} inline={false} testId="locations-no-right" />
      : q.isLoading || !ready ? <div style={GRID}><Skel h={196} style={{ borderRadius: 'var(--r5)' }} /><Skel h={196} style={{ borderRadius: 'var(--r5)' }} /></div>
        : q.isError || !locs ? <Card><Problem error={q.error} what="the locations" right={LIST_RIGHTS} inline={false} onRetry={() => q.refetch()} testId="locations-failed" /></Card>
          : locs.length === 0 ? (
            <Card>
              <Empty
                icon={MapPin} title="No locations yet" body="Add your first branch so customers can find and visit you."
                action={canManage ? <Button size="sm" icon={Plus} onClick={openCreate}>Add location</Button> : null}
              />
            </Card>
          ) : (
            <div style={GRID}>
              {locs.map((loc) => (
                <LocationCard
                  key={loc.id} loc={loc} station={station} dining={dining} canManage={canManage} canTables={canTables} canTablesRead={canTablesRead}
                  onEdit={() => openEdit(loc)} onReopen={() => reopen.mutate(loc.id)} reopening={reopen.isPending && reopen.variables === loc.id}
                  onDeactivate={() => { if (window.confirm(`Deactivate "${loc.label}"? It stays on the list as deactivated.`)) deactivate.mutate(loc.id); }}
                />
              ))}
            </div>
          );

  const editing = modal && modal !== 'create';
  return (
    <div style={PAGE_STYLE}>
      <PageHead
        title={station ? 'Fuel stations' : 'Locations'}
        lede={station ? 'Check each station pin, phone number and opening hours before customers travel. Fuel purchases are unavailable.'
          : dining ? 'Your branches: where customers find you, when you are open, and the tables at each.'
            : 'Manage the address, photos and opening hours for each branch.'}
        actions={canManage ? <Button variant="primary" size="sm" icon={Plus} onClick={openCreate}>Add location</Button> : null}
      />
      {body}

      <Dialog open={modal !== null} onClose={() => setModal(null)} title={editing ? 'Edit location' : 'Add location'} width={520}>
        <div style={{ display: 'grid', gap: 12, maxHeight: '68vh', overflowY: 'auto', paddingRight: 4 }}>
          <Input label="Branch name" placeholder="Osu Branch" value={form.label} onChange={set('label')} maxLength={100} />
          <Input label="Address" placeholder="Street address" value={form.address} onChange={set('address')} maxLength={255} />
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="City" value={form.city} onChange={set('city')} />
            <Input label="Region" value={form.region} onChange={set('region')} />
          </div>
          <Input label="Country" hint="Two letters, such as GH" maxLength={2} value={form.country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value.toUpperCase() }))} />
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Latitude (optional)" placeholder="5.6037" inputMode="text" value={form.latitude} onChange={setPoint('latitude')} />
            <Input label="Longitude (optional)" placeholder="-0.1870" inputMode="text" value={form.longitude} onChange={setPoint('longitude')} />
          </div>
          <p className="i-small" style={{ margin: '-4px 0 0' }}>
            In Google Maps, right-click the spot, copy the two numbers and paste them into either box. Leave both empty for an online-only location with no place to visit.
          </p>
          <Input label="Phone (optional)" value={form.phoneNumber} onChange={set('phoneNumber')} maxLength={20} />
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, minHeight: 36 }}>
              <span className="i-label">Opening hours</span>
              {hours.mon.mode !== 'unsaid' && DAYS.some((d) => JSON.stringify(hours[d]) !== JSON.stringify(hours.mon)) && (
                <Button size="sm" variant="ghost" onClick={() => setHours((h) => Object.fromEntries(DAYS.map((d) => [d, { ...h.mon }])))}>Same as Monday, every day</Button>
              )}
            </div>
            {DAYS.map((d) => (
              <div key={d} className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minHeight: 40 }}>
                <span style={{ width: 88, color: 'var(--text-2)' }}>{DAY_LABELS[d]}</span>
                <select className="i-input" style={{ width: 160, cursor: 'pointer', appearance: 'auto' }} aria-label={`${DAY_LABELS[d]} hours`} value={hours[d].mode} onChange={(e) => setDay(d, { mode: e.target.value })}>
                  {DAY_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
                {hours[d].mode === 'times' && (
                  <>
                    <input type="time" className="i-input i-num" style={{ width: 104 }} aria-label={`${DAY_LABELS[d]} opens`} value={hours[d].open} onChange={(e) => setDay(d, { open: e.target.value })} />
                    <span className="i-small">to</span>
                    <input type="time" className="i-input i-num" style={{ width: 104 }} aria-label={`${DAY_LABELS[d]} closes`} value={hours[d].close} onChange={(e) => setDay(d, { close: e.target.value })} />
                  </>
                )}
              </div>
            ))}
            <span className="i-small">A day marked "Not said" shows customers no hours for it. A closing time earlier than the opening time runs past midnight.</span>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <span className="i-label">Photos (up to 10)</span>
            <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(80px, 1fr))' }}>
              {form.galleryUrls.map((url, i) => (
                <div key={url + i} style={{ position: 'relative', aspectRatio: '1', borderRadius: 'var(--r2)', overflow: 'hidden', border: '1px solid var(--line)', background: 'var(--surface-sunk)' }}>
                  {safeImageUrl(url) && <img src={safeImageUrl(url)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                  <Button type="button" size="sm" iconOnly icon={X} aria-label="Remove this photo" onClick={() => setForm((f) => ({ ...f, galleryUrls: f.galleryUrls.filter((_, j) => j !== i) }))}
                    style={{ position: 'absolute', top: 4, right: 4 }} />
                </div>
              ))}
              {form.galleryUrls.length < 10 && (
                <label style={{ aspectRatio: '1', display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 4, padding: 6, textAlign: 'center', borderRadius: 'var(--r2)', border: '1px dashed var(--line-firm)', cursor: uploading ? 'wait' : 'pointer', font: '500 13px/1.3 var(--font)', color: 'var(--text-2)' }}>
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={upload} style={{ display: 'none' }} />
                  <ImagePlus size={18} strokeWidth={1.75} color="var(--text-3)" />
                  {uploading ? 'Adding' : 'Add'}
                </label>
              )}
            </div>
          </div>
          <label className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={form.isPrimary} onChange={(e) => setForm((f) => ({ ...f, isPrimary: e.target.checked }))} /> This is the primary location
          </label>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
          <Button variant="ghost" onClick={() => setModal(null)}>Cancel</Button>
          <Button variant="primary" onClick={submit} busy={create.isPending || update.isPending}>{editing ? 'Save changes' : 'Add location'}</Button>
        </div>
      </Dialog>
    </div>
  );
}

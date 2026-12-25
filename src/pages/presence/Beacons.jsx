/**
 * Beacons: the Bluetooth beacons at each location, for Azaman Presence.
 *
 * A beacon is a small radio that repeats a set of IDs. A phone with the
 * Azaman app hears them and asks the server which business they belong to,
 * which is how the app (and the "Here now" panel) knows someone is here.
 * The hardware is not needed to set this up: register a beacon here, and
 * when the device arrives, program it with the IDs shown on its row.
 *
 * The server (routes/businessOSPresenceRoutes.js, all /api/business-os/presence, presence.beacons.manage):
 *   GET    /beacons               { success, enabled, platformIbeaconUuid, platformEddystoneNamespace,
 *                                    locations: [{ id, label, isActive }], beacons }  (retired ones carry retiredAt)
 *   POST   /beacons               201 { success, beacon }   409 BEACON_KEY_TAKEN, 404 LOCATION_NOT_FOUND, 400 VALIDATION
 *   PATCH  /beacons/:id           { success, beacon }       label, zone, floor, isActive; 409 BEACON_RETIRED
 *   POST   /beacons/:id/rotate    { success, beacon, retiredId }   the old row is retired at once
 *   DELETE /beacons/:id           { success, retiredId }    a soft retire; 404 BEACON_NOT_FOUND
 * While Presence is switched off for Azaman the list answers `enabled: false`
 * (no locations, no beacons) and every change 409 PRESENCE_DISABLED; the page
 * says so and offers nothing.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Copy, Pencil, Plus, Radar, RefreshCw, RotateCcw, Trash2 } from '@/components/icons';

import {
  Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Select, Skel, Switch, Tabs, Tag,
} from '@/components/instrument';
import { useAuth } from '@/lib/AuthContext';
import { useMay } from '@/lib/growthShared';
import { refusalWords } from '@/lib/refusal';
import { toast } from '@/lib/toast';
import {
  BEACONS_MANAGE, FRAME_TYPES, PRESENCE_KEY, PRESENCE_VIEW, beaconErrorText, beaconsAt, beaconsKey, checkEdit, checkRegister,
  checkRotate, displayUuid, frameLabel, lastSeenText, presenceFor, readBeacons, readPresentNow,
} from '@/lib/presence';

/** The rights GET /api/business/locations answers (controllers/businessLocationController.js listMyLocations). */
const LOCATION_READ = ['locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage'];

const PAGE = { display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 };
const LEDE = 'Bluetooth beacons that tell the Azaman app a customer or a member of staff is at a location.';

// ── Small parts ─────────────────────────────────────────────────────────────

const Mono = ({ children, testId }) => (
  <span className="i-code" data-testid={testId} style={{ color: 'var(--text)', overflowWrap: 'anywhere' }}>{children}</span>
);

const FieldError = ({ children }) => (children ? <span role="alert" style={{ color: 'var(--stop)' }}>{children}</span> : null);

/** The IDs a beacon repeats, the way they are typed into a beacon maker's app. */
function idLines(beacon) {
  if (beacon.frameType === 'IBEACON') {
    return [['UUID', displayUuid(beacon.ibeaconUuid)], ['Major', String(beacon.major ?? '—')], ['Minor', String(beacon.minor ?? '—')]];
  }
  return [['Namespace', beacon.eddystoneNamespace || '—'], ['Instance', beacon.eddystoneInstance || '—']];
}

function BeaconIds({ beacon }) {
  return (
    <dl data-testid="beacon-ids" style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '2px 12px', margin: 0, fontSize: 13 }}>
      {idLines(beacon).map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt className="i-small" style={{ fontSize: 12 }}>{k}</dt>
          <dd style={{ margin: 0, minWidth: 0 }}><Mono>{v}</Mono></dd>
        </div>
      ))}
    </dl>
  );
}

async function copyIds(beacon) {
  const text = [`${beacon.label} (${frameLabel(beacon.frameType)})`, ...idLines(beacon).map(([k, v]) => `${k}: ${v}`)].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    toast.go('IDs copied');
  } catch {
    toast.stop('The IDs could not be copied. Select them on the page instead.');
  }
}

const placeText = (b) => [b.zone, b.floor ? `Floor ${b.floor}` : null].filter(Boolean).join(' · ');

function BeaconRow({ beacon, canWrite, onEdit, onRotate, onRetire }) {
  const place = placeText(beacon);
  return (
    <div className="i-row" data-testid="beacon-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px 16px' }}>
      <div className="i-row__main" style={{ flex: '1 1 260px', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="i-row__title">{beacon.label}</span>
          <Tag tone="neutral" dot={false}>{frameLabel(beacon.frameType)}</Tag>
          {!beacon.isActive && <Tag tone="hold" dot={false}>Paused</Tag>}
        </div>
        {place && <div className="i-row__meta">{place}</div>}
        <BeaconIds beacon={beacon} />
      </div>
      <div style={{ display: 'grid', justifyItems: 'end', gap: 8, flex: '0 0 auto', marginLeft: 'auto' }}>
        <span className="i-small" style={{ fontSize: 12 }} data-testid="beacon-last-seen">{lastSeenText(beacon.lastSeenAt)}</span>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Button size="xs" variant="ghost" icon={Copy} onClick={() => copyIds(beacon)}>Copy IDs</Button>
          {canWrite && (
            <>
              <Button size="xs" variant="ghost" icon={Pencil} onClick={onEdit}>Edit</Button>
              <Button size="xs" variant="ghost" icon={RotateCcw} onClick={onRotate}>Rotate</Button>
              <Button size="xs" variant="ghost" icon={Trash2} onClick={onRetire}>Retire</Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function RetiredRow({ beacon, replacedBy }) {
  return (
    <div className="i-row" data-testid="retired-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px 16px' }}>
      <div className="i-row__main" style={{ flex: '1 1 260px', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="i-row__title" style={{ color: 'var(--text-2)' }}>{beacon.label}</span>
          <Tag tone="neutral" dot={false}>{frameLabel(beacon.frameType)}</Tag>
        </div>
        <BeaconIds beacon={beacon} />
      </div>
      <span className="i-small" style={{ fontSize: 12, marginLeft: 'auto' }}>
        {replacedBy ? 'Rotated to new IDs' : 'Retired'}
        {beacon.retiredAt ? ` ${new Date(beacon.retiredAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
      </span>
    </div>
  );
}

function PresenceOff() {
  return (
    <Card data-testid="beacons-off">
      <Empty icon={Radar} title="Presence is not switched on for Azaman yet"
        body="Beacons can be registered here once Azaman switches Presence on. Nothing is recorded until then." />
    </Card>
  );
}

function HardwareNote({ platformUuid, platformNamespace }) {
  return (
    <div className="i-banner" data-testid="beacons-hardware-note">
      <Radar size={16} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body">
        <div className="i-banner__title">Setting up the hardware</div>
        Register one beacon here for each device you will put up; you can do it before the devices arrive.
        When they do, use the maker&apos;s app to program each device with the IDs on its row
        (an iBeacon takes a UUID, a major and a minor; an Eddystone-UID beacon takes a namespace and an instance),
        then switch it on where its name says. A phone only matches a beacon whose IDs are exactly the ones here.
        {platformUuid && <> IDs Azaman generates use the platform UUID <Mono testId="platform-uuid">{displayUuid(platformUuid)}</Mono>{platformNamespace ? <> (Eddystone namespace <Mono>{platformNamespace}</Mono>)</> : null}.</>}
      </div>
    </div>
  );
}

// ── The forms ───────────────────────────────────────────────────────────────

const BLANK = {
  label: '', frameType: 'IBEACON', generate: true, ibeaconUuid: '', major: '', minor: '',
  eddystoneNamespace: '', eddystoneInstance: '', zone: '', floor: '',
};

function IdFields({ frameType, form, set, errors }) {
  if (frameType === 'IBEACON') {
    return (
      <>
        <Input label="UUID" value={form.ibeaconUuid} onChange={set('ibeaconUuid')} placeholder="32 hex digits, hyphens allowed"
          autoComplete="off" spellCheck={false} style={{ fontFamily: 'var(--mono)' }} hint={<FieldError>{errors.ibeaconUuid}</FieldError>} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="Major" inputMode="numeric" value={form.major} onChange={set('major')} placeholder="0 to 65535"
            style={{ fontFamily: 'var(--mono)' }} hint={<FieldError>{errors.major}</FieldError>} />
          <Input label="Minor" inputMode="numeric" value={form.minor} onChange={set('minor')} placeholder="0 to 65535"
            style={{ fontFamily: 'var(--mono)' }} hint={<FieldError>{errors.minor}</FieldError>} />
        </div>
      </>
    );
  }
  return (
    <>
      <Input label="Namespace" value={form.eddystoneNamespace} onChange={set('eddystoneNamespace')} placeholder="20 hex digits"
        autoComplete="off" spellCheck={false} style={{ fontFamily: 'var(--mono)' }} hint={<FieldError>{errors.eddystoneNamespace}</FieldError>} />
      <Input label="Instance" value={form.eddystoneInstance} onChange={set('eddystoneInstance')} placeholder="12 hex digits"
        autoComplete="off" spellCheck={false} style={{ fontFamily: 'var(--mono)' }} hint={<FieldError>{errors.eddystoneInstance}</FieldError>} />
    </>
  );
}

function RegisterDialog({ open, onClose, location, platformUuid, platformNamespace, mutation }) {
  const [form, setForm] = useState(BLANK);
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const close = () => { setForm(BLANK); setErrors({}); mutation.reset(); onClose(); };

  const submit = (e) => {
    e.preventDefault();
    const checked = checkRegister({ ...form, locationId: location?.id });
    setErrors(checked.errors);
    if (!checked.ok) return;
    mutation.mutate(checked.body, { onSuccess: close });
  };

  const generate = form.generate;
  return (
    <Dialog open={open} onClose={close} title="Register a beacon" width={480}>
      <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 14 }} data-testid="register-form">
        <p className="i-small" style={{ margin: 0 }}>At <span className="i-strong">{location?.label}</span>.</p>
        <Input label="Name" value={form.label} onChange={set('label')} placeholder="Front door" maxLength={80}
          hint={<FieldError>{errors.label}</FieldError>} />
        <div className="i-field">
          <span className="i-label">Frame type</span>
          <Tabs value={form.frameType} onValueChange={(v) => setForm((f) => ({ ...f, frameType: v }))} label="Frame type" options={FRAME_TYPES} />
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, font: '400 14px/1.45 var(--font)', color: 'var(--text-2)' }}>
          <input type="checkbox" checked={form.generate} onChange={(e) => setForm((f) => ({ ...f, generate: e.target.checked }))} style={{ marginTop: 3 }} />
          <span>
            Generate IDs for me
            <span className="i-small" style={{ display: 'block' }}>
              {form.frameType === 'IBEACON'
                ? <>Azaman picks a major and minor no other beacon uses{platformUuid ? <>, under the UUID <Mono>{displayUuid(platformUuid)}</Mono></> : ''}.</>
                : <>Azaman picks an instance no other beacon uses{platformNamespace ? <>, under the namespace <Mono>{platformNamespace}</Mono></> : ''}.</>}
            </span>
          </span>
        </label>
        {!generate && <IdFields frameType={form.frameType} form={form} set={set} errors={errors} />}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="Zone (optional)" value={form.zone} onChange={set('zone')} placeholder="Bar, lobby" maxLength={60} />
          <Input label="Floor (optional)" value={form.floor} onChange={set('floor')} placeholder="Ground" maxLength={20} />
        </div>
        {mutation.isError && <FieldError>{beaconErrorText(mutation.error, 'The beacon was not registered. Try again.')}</FieldError>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={mutation.isPending}>Register</Button>
        </div>
      </form>
    </Dialog>
  );
}

function EditDialog({ beacon, onClose, mutation }) {
  const [form, setForm] = useState(() => ({
    label: beacon.label || '', zone: beacon.zone || '', floor: beacon.floor == null ? '' : String(beacon.floor), isActive: beacon.isActive !== false,
  }));
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const close = () => { mutation.reset(); onClose(); };
  const submit = (e) => {
    e.preventDefault();
    const checked = checkEdit(form);
    setErrors(checked.errors);
    if (!checked.ok) return;
    mutation.mutate({ id: beacon.id, body: checked.body }, { onSuccess: close });
  };
  return (
    <Dialog open onClose={close} title="Edit beacon" width={440}>
      <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 14 }} data-testid="edit-form">
        <Input label="Name" value={form.label} onChange={set('label')} maxLength={80} hint={<FieldError>{errors.label}</FieldError>} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input label="Zone" value={form.zone} onChange={set('zone')} maxLength={60} />
          <Input label="Floor" value={form.floor} onChange={set('floor')} maxLength={20} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span>
            <span className="i-strong" style={{ display: 'block', fontSize: 14 }}>Active</span>
            <span className="i-small">A paused beacon keeps its IDs but no phone is matched to it.</span>
          </span>
          <Switch label="Active" checked={form.isActive} onChange={(v) => setForm((f) => ({ ...f, isActive: v }))} />
        </div>
        <p className="i-small" style={{ margin: 0 }}>The IDs do not change here. To give the beacon new IDs, rotate it.</p>
        {mutation.isError && <FieldError>{beaconErrorText(mutation.error, 'The beacon was not saved. Try again.')}</FieldError>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" busy={mutation.isPending}>Save</Button>
        </div>
      </form>
    </Dialog>
  );
}

function RotateDialog({ beacon, onClose, mutation }) {
  const [form, setForm] = useState({ ...BLANK, generate: true });
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const close = () => { mutation.reset(); onClose(); };
  const submit = (e) => {
    e.preventDefault();
    const checked = checkRotate(beacon.frameType, form);
    setErrors(checked.errors);
    if (!checked.ok) return;
    mutation.mutate({ id: beacon.id, body: checked.body }, { onSuccess: close });
  };
  return (
    <Dialog open onClose={close} title={`Rotate the IDs of ${beacon.label}?`} width={480}>
      <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 14 }} data-testid="rotate-form">
        <div className="i-banner i-banner--hold" role="note">
          <RotateCcw size={16} strokeWidth={1.75} aria-hidden />
          <div className="i-banner__body">
            The current IDs stop matching <span className="i-strong">the moment you rotate</span>. Until the device on the wall is
            reprogrammed with the new IDs, no phone will be matched to it.
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, font: '400 14px/1.45 var(--font)', color: 'var(--text-2)' }}>
          <input type="checkbox" checked={form.generate} onChange={(e) => setForm((f) => ({ ...f, generate: e.target.checked }))} />
          Generate new IDs for me
        </label>
        {!form.generate && <IdFields frameType={beacon.frameType} form={form} set={set} errors={errors} />}
        {mutation.isError && <FieldError>{beaconErrorText(mutation.error, 'The IDs were not rotated. Try again.')}</FieldError>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" variant="danger" busy={mutation.isPending} data-testid="rotate-confirm">Rotate IDs</Button>
        </div>
      </form>
    </Dialog>
  );
}

function RetireDialog({ beacon, onClose, mutation }) {
  const close = () => { mutation.reset(); onClose(); };
  return (
    <Dialog open onClose={close} title={`Retire ${beacon.label}?`} width={440}>
      <div style={{ display: 'grid', gap: 14 }} data-testid="retire-form">
        <p className="i-text" style={{ margin: 0 }}>
          Its IDs stop matching at once. It stays on this page under Retired, and cannot be switched back on; register a new
          beacon to use the device again.
        </p>
        {mutation.isError && <FieldError>{beaconErrorText(mutation.error, 'The beacon was not retired. Try again.')}</FieldError>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="button" variant="danger" busy={mutation.isPending} data-testid="retire-confirm"
            onClick={() => mutation.mutate(beacon.id, { onSuccess: close })}>Retire</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ── Where the location list comes from ──────────────────────────────────────
// GET /beacons sends the business's locations itself. Only when an answer
// does not (an older server) is the list asked for elsewhere:
// GET /api/business/locations for the owner and staff with a location right
// (an admin looking in is refused it), else present-now's for presence.view.

function useFallbackLocations({ businessId, needed, may, isAdminView }) {
  const fromBusiness = !isAdminView && may(LOCATION_READ);
  const fromPresence = !fromBusiness && may(PRESENCE_VIEW);
  const query = useQuery({
    queryKey: [PRESENCE_KEY, 'locations', businessId, fromBusiness ? 'business' : 'presence'],
    queryFn: async () => {
      if (fromBusiness) {
        const body = await presenceFor(businessId).locations();
        if (!Array.isArray(body?.locations)) throw new Error('The locations could not be read.');
        return body.locations.map((l) => ({ id: l.id, label: l.label || 'Unnamed location', isActive: l.isActive !== false }));
      }
      const now = readPresentNow(await presenceFor(businessId).presentNow());
      return now.locations.map((l) => ({ id: l.id, label: l.label || 'Unnamed location', isActive: true }));
    },
    enabled: needed && (fromBusiness || fromPresence),
    retry: false,
  });
  return { query, canList: fromBusiness || fromPresence };
}

// ── The page ────────────────────────────────────────────────────────────────

export default function Beacons() {
  const businessId = useAuth()?.bizProfile?.id;
  return businessId ? <WorkplaceBeacons key={businessId} businessId={businessId} /> : null;
}

function WorkplaceBeacons({ businessId }) {
  const qc = useQueryClient();
  const { isAdminView } = useAuth() || {};
  const { ready, may } = useMay();
  // An admin looking in holds every right here; whether their admin role may
  // change anything is the server's to say, and its refusal is shown as said.
  const canWrite = may(BEACONS_MANAGE);

  // Every beacon of the business, with its locations: one request, asked
  // again after each change.
  const listQ = useQuery({
    queryKey: [...beaconsKey('all'), businessId],
    queryFn: async () => readBeacons(await presenceFor(businessId).beacons()),
    enabled: ready,
    retry: false,
  });
  const list = listQ.data;
  const presenceOff = list?.enabled === false;
  const needFallback = Boolean(list?.enabled) && list.locations === null;
  const fallback = useFallbackLocations({ businessId, needed: needFallback, may, isAdminView });
  const locations = (needFallback ? fallback.query.data : list?.locations) || [];

  const [picked, setPicked] = useState('');
  const location = useMemo(
    () => locations.find((l) => l.id === picked) || locations.find((l) => l.isActive) || locations[0] || null,
    [locations, picked],
  );
  const here = useMemo(() => beaconsAt(list?.beacons, location?.id), [list, location]);
  const replaced = useMemo(() => new Set((list?.beacons || []).map((b) => b.rotatedFromId).filter(Boolean)), [list]);

  const [registering, setRegistering] = useState(false);
  const [editing, setEditing] = useState(null);
  const [rotating, setRotating] = useState(null);
  const [retiring, setRetiring] = useState(null);

  const refresh = () => qc.invalidateQueries({ queryKey: [PRESENCE_KEY, 'beacons'] });
  const register = useMutation({
    mutationFn: (body) => presenceFor(businessId).register(body),
    onSuccess: () => { toast.go('Beacon registered. Program the device with the IDs on its row.'); refresh(); },
  });
  const update = useMutation({
    mutationFn: ({ id, body }) => presenceFor(businessId).update(id, body),
    onSuccess: () => { toast.go('Beacon saved'); refresh(); },
  });
  const rotate = useMutation({
    mutationFn: ({ id, body }) => presenceFor(businessId).rotate(id, body),
    onSuccess: () => { toast.go('New IDs issued. Reprogram the device with them.'); refresh(); },
  });
  const retire = useMutation({
    mutationFn: (id) => presenceFor(businessId).retire(id),
    onSuccess: () => { toast.go('Beacon retired'); refresh(); },
  });

  const head = (
    <PageHead
      title="Beacons"
      lede={LEDE}
      actions={list?.enabled && location && canWrite ? (
        <Button variant="primary" icon={Plus} onClick={() => setRegistering(true)} data-testid="register-open">Register a beacon</Button>
      ) : null}
    />
  );

  let content;
  if (!ready || listQ.isPending || (needFallback && fallback.canList && fallback.query.isPending)) {
    content = <div style={{ display: 'grid', gap: 12 }} role="status" aria-label="Loading beacons"><Skel h={40} /><Skel h={160} /></div>;
  } else if (listQ.isError) {
    const refusal = refusalWords(listQ.error, { right: BEACONS_MANAGE });
    content = (
      <Card><CardBody>
        <Failed testId="beacons-failed" title={refusal ? refusal.title : 'The beacons could not be loaded just now.'}
          body={refusal ? refusal.body : 'Nothing is shown rather than an empty list. Try again in a moment.'}
          onRetry={refusal ? undefined : () => listQ.refetch()} />
      </CardBody></Card>
    );
  } else if (presenceOff) {
    content = <PresenceOff />;
  } else if (needFallback && !fallback.canList) {
    content = (
      <Card><Empty icon={Radar} title="Your account cannot list the locations"
        body="Choosing a location needs Manage locations, a tables or reservations right, or See who is here. The owner can add one in Settings, under Team Access." /></Card>
    );
  } else if (needFallback && fallback.query.isError) {
    const refusal = refusalWords(fallback.query.error);
    content = (
      <Card><CardBody>
        <Failed title={refusal ? refusal.title : 'The locations could not be loaded just now.'} body={refusal?.body}
          onRetry={refusal ? undefined : () => fallback.query.refetch()} testId="beacons-locations-failed" />
      </CardBody></Card>
    );
  } else if (locations.length === 0) {
    content = (
      <Card><Empty icon={Radar} title="No locations yet" body="Beacons belong to a location. Add the business's first location, then come back."
        action={may('locations.manage') && !isAdminView ? <Link to="/locations" className="i-btn i-btn--sm">Go to Locations</Link> : null} /></Card>
    );
  } else {
    content = (
      <>
        {locations.length > 1 && (
          <div className="i-toolbar">
            <div style={{ width: 260, maxWidth: '100%' }}>
              <Select label="Location" value={location?.id || ''} onChange={(e) => setPicked(e.target.value)} data-testid="beacons-location">
                {locations.map((l) => <option key={l.id} value={l.id}>{l.label}{l.isActive ? '' : ' (deactivated)'}</option>)}
              </Select>
            </div>
          </div>
        )}
        <HardwareNote platformUuid={list.platformIbeaconUuid} platformNamespace={list.platformEddystoneNamespace} />
        <Card>
          <CardHead>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              Beacons at {location.label}
              <span className="i-count" data-testid="beacons-count">{here.active.length}</span>
            </span>
            <Button size="xs" variant="ghost" icon={RefreshCw} onClick={() => listQ.refetch()} busy={listQ.isFetching}>Refresh</Button>
          </CardHead>
          {here.active.length === 0 ? (
            <Empty icon={Radar} title="No beacons here yet"
              body={canWrite ? 'Register one for each device you will put up at this location.' : 'None are registered at this location.'} />
          ) : (
            <CardBody>
              <div className="i-rows">
                {here.active.map((b) => (
                  <BeaconRow key={b.id} beacon={b} canWrite={canWrite}
                    onEdit={() => setEditing(b)} onRotate={() => setRotating(b)} onRetire={() => setRetiring(b)} />
                ))}
              </div>
            </CardBody>
          )}
        </Card>
        {here.retired.length > 0 && (
          <details className="i-card" data-testid="beacons-retired" style={{ padding: 0 }}>
            <summary style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 20px', cursor: 'pointer', listStyle: 'none', font: '500 14px/1.4 var(--font)' }}>
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
              Retired
              <span className="i-count">{here.retired.length}</span>
            </summary>
            <div style={{ padding: '0 20px 16px' }}>
              <div className="i-rows">
                {here.retired.map((b) => <RetiredRow key={b.id} beacon={b} replacedBy={replaced.has(b.id)} />)}
              </div>
            </div>
          </details>
        )}
      </>
    );
  }

  return (
    <div style={PAGE} data-testid="beacons-page">
      {head}
      {content}
      {registering && location && (
        <RegisterDialog open onClose={() => setRegistering(false)} location={location}
          platformUuid={list?.platformIbeaconUuid} platformNamespace={list?.platformEddystoneNamespace} mutation={register} />
      )}
      {editing && <EditDialog beacon={editing} onClose={() => setEditing(null)} mutation={update} />}
      {rotating && <RotateDialog beacon={rotating} onClose={() => setRotating(null)} mutation={rotate} />}
      {retiring && <RetireDialog beacon={retiring} onClose={() => setRetiring(null)} mutation={retire} />}
    </div>
  );
}

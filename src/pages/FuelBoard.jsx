/**
 * Fuel and prices (route /fuel-board): what each station has now and what a
 * litre costs. Drivers see it in the app, with its age.
 *
 * It is a word, not a gauge: nothing is measured, sold or paid through it.
 * The price and the stock are said apart, so a new price never claims there is
 * fuel. Somebody who works at some stations only sees and changes those (the
 * server decides). One price for every station needs the whole business, so it
 * is offered only when the server says `everyStation`.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Coins, Fuel, Plus, Trash2 } from '@/components/icons';

import { useAuth } from '@/lib/AuthContext';
import StationRequests from '@/components/home/StationRequests';
import OutOfDate from '@/components/OutOfDate';
import { ASK_NOW, SEND_NOW, isLost, isRefusal } from '@/lib/liveRead';
import { usePaneActive } from '@/lib/paneActive';
import { fmtGhs } from '@/lib/cedi';
import { toast } from '@/lib/toast';
import { loadFailure, useRights } from '@/lib/hotelModel';
import { FUEL_RIGHT, fuelAge, fuelBoardApiFor, fuelState, fuelWords, readPrice, waitsForWord } from '@/lib/fuelBoard';
import { Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Select, Skel, Tag } from '@/components/instrument';

const TAG = {
  AVAILABLE: { tone: 'go', label: 'Available' },
  FINISHED: { tone: 'stop', label: 'Finished' },
  NOT_CONFIRMED: { tone: 'hold', label: 'Not confirmed' },
};
const wrap = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };

export default function FuelBoard() {
  const auth = useAuth();
  const businessId = auth?.bizProfile?.id;
  // Another workplace is another page: nothing of the last one stays on it.
  return <Board key={JSON.stringify([businessId, auth?.user?.id])} businessId={businessId} userId={auth?.user?.id ?? null} />;
}

// Refreshes can narrow station access without a page-level refusal.
function stillInScope(asking, data) {
  if (!asking || !data) return false;
  if (asking.kind === 'everywhere') {
    return data.everyStation && data.stations.length > 1 && data.stations.some((s) => s.board.length);
  }
  const station = data.stations.find((s) => s.id === asking.station.id);
  if (!station) return false;
  const grade = asking.line.grade;
  const listed = station.board.some((l) => l.grade === grade);
  return asking.kind === 'add' ? !listed && data.grades.some((g) => g.id === grade) : listed;
}

function Board({ businessId, userId }) {
  const client = useQueryClient();
  const { allowed, resolving } = useRights();
  const inUse = usePaneActive();
  const api = useMemo(() => fuelBoardApiFor(businessId), [businessId]);
  const [now, setNow] = useState(() => Date.now());
  const [asking, setAsking] = useState(null); // { kind: 'price' | 'add' | 'drop' | 'everywhere', station, line }

  useEffect(() => {
    if (!inUse) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [inUse]);

  const key = ['fuelBoard', businessId, userId];
  const canRead = allowed(FUEL_RIGHT) && !resolving;
  const query = useQuery({
    ...ASK_NOW,
    queryKey: key,
    placeholderData: () => undefined,
    queryFn: api.read,
    enabled: canRead,
    refetchInterval: inUse ? 60_000 : false,
  });

  // What the page says next is what the server holds, so every change reads it again.
  const change = useMutation({
    ...SEND_NOW,
    mutationFn: ({ run }) => run(),
    onSuccess: async (_, { done, close }) => {
      await client.invalidateQueries({ queryKey: key });
      setNow(Date.now());
      toast.go(done);
      if (close) setAsking(null);
    },
    onError: (error) => {
      if ((error.statusCode ?? error.status) === 409 || error.code === 'FUEL_UNVERIFIED') {
        toast.stop(error.code === 'STATION_SET_CHANGED'
          ? 'The stations selling this fuel changed. Review the new list before saving again.'
          : error.code === 'FUEL_UNVERIFIED' ? error.message : 'This station changed. Review the new board before confirming again.');
        setAsking(null);
        // An offline refresh must not bring the old bulk editor back.
        return client.resetQueries({ queryKey: key, exact: true });
      }
      toast.stop(error.message || 'That was not saved. Try again.');
      if (isRefusal(error)) {
        // A permission or station can disappear between opening and saving.
        // Do not let a failed follow-up read restore the former scope.
        setAsking(null);
        return client.resetQueries({ queryKey: key, exact: true });
      }
      client.invalidateQueries({ queryKey: key });
    },
  });
  const busy = change.isPending ? change.variables?.id : null;
  const act = (id, run, done, close = false) => { if (!change.isPending) change.mutate({ id, run, done, close }); };

  const data = canRead && !isLost(query) ? query.data : undefined;
  const editor = stillInScope(asking, data) ? asking : null;
  useEffect(() => {
    if (asking && !editor) setAsking(null);
  }, [asking, editor]);
  const failure = isLost(query) ? loadFailure(query.error, { what: 'the fuel board', right: '"Fuel and prices"' }) : null;
  const waiting = data ? data.stations.filter((s) => waitsForWord(s, data.freshHours, now)).length : 0;

  return (
    <div data-testid="fuel-board">
      <PageHead
        title="Fuel and prices"
        lede="What each station has now and what it costs. Drivers see it in the Azaman app, with its age."
        actions={data?.everyStation && data.stations.length > 1 && data.stations.some((s) => s.board.length)
          ? <Button icon={Coins} onClick={() => setAsking({ kind: 'everywhere' })}>One price everywhere</Button> : null}
      />
      {canRead && <StationRequests collapsible />}
      <OutOfDate query={query} subject="The fuel board" style={{ marginBottom: 12 }} />

      {failure ? (
        <Card><CardBody><Failed title={failure.title} body={failure.body} onRetry={failure.refused ? undefined : () => query.refetch()} /></CardBody></Card>
      ) : !data ? (
        <div className="i-stack"><Skel h={190} /><Skel h={190} /></div>
      ) : data.stations.length === 0 ? (
        <Card><CardBody>
          <Empty icon={Fuel} title="No station yet" body="Add your station under Locations, then say here what it has."
            action={allowed('locations.manage') ? <Link className="i-btn" to="/locations">Open Locations</Link> : undefined} />
        </CardBody></Card>
      ) : (
        <div className="i-stack">
          <p className="i-small" data-testid="fuel-waiting">
            {waiting === 0
              ? `Everything is up to date. After ${data.freshHours} hours without a word, a fuel says "Not confirmed".`
              : `${waiting === 1 ? '1 station needs' : `${waiting} stations need`} a word from you. Drivers read "Not confirmed" after ${data.freshHours} hours.`}
          </p>
          {data.stations.map((station) => (
            <Station key={station.id} station={station} data={data} now={now} busy={busy} locked={change.isPending} api={api} act={act} ask={setAsking} />
          ))}
        </div>
      )}

      <Dialog open={Boolean(editor)} onClose={change.isPending ? undefined : () => setAsking(null)} title={titleOf(editor)}>
        {editor && (
          <Ask key={JSON.stringify([asking.kind, asking.station?.id, asking.line?.grade])} asking={asking} grades={data?.grades || []}
            stations={data?.stations || []} busy={change.isPending} api={api} act={act} onCancel={() => setAsking(null)} />
        )}
      </Dialog>
    </div>
  );
}

function titleOf(asking) {
  if (!asking) return 'Fuel';
  const name = asking.line?.label;
  if (asking.kind === 'price') return `Price of ${name}`;
  if (asking.kind === 'drop') return `Take ${name} off?`;
  if (asking.kind === 'everywhere') return 'One price at every station';
  return `Add ${name}`;
}

function Station({ station, data, now, busy, locked, api, act, ask }) {
  const rest = data.grades.filter((g) => !station.board.some((l) => l.grade === g.id));
  const place = [station.address, station.city].filter(Boolean).join(', ');
  const old = station.board.some((l) => fuelState(l, data.freshHours, now) === 'NOT_CONFIRMED');
  return (
    <Card data-testid={`fuel-station-${station.id}`}>
      <CardHead style={{ flexWrap: 'wrap', gap: 8 }}>
        <span style={{ minWidth: 0 }}>
          {station.label || 'Station'}
          {place && <span className="i-small" style={{ display: 'block', fontWeight: 400 }}>{place}</span>}
        </span>
        {station.board.length > 0 && (
          <Button size="sm" variant={old ? 'primary' : 'ghost'} icon={Check} busy={busy === `${station.id}/right`} disabled={locked}
            onClick={() => act(`${station.id}/right`, () => api.stillRight(station), 'Confirmed just now')}>
            All of this is still right
          </Button>
        )}
      </CardHead>
      <CardBody>
        {station.board.length === 0 && <p className="i-small">Nothing said yet. What do you sell here?</p>}
        {station.board.map((line, i) => {
          const state = fuelState(line, data.freshHours, now);
          const tag = TAG[state] || TAG.NOT_CONFIRMED;
          const id = `${station.id}/${line.grade}`;
          const say = (isAvailable, label) => (
            <Button size="sm" variant={state === (isAvailable ? 'AVAILABLE' : 'FINISHED') ? 'primary' : 'outline'}
              aria-pressed={state === (isAvailable ? 'AVAILABLE' : 'FINISHED')} busy={busy === `${id}/${isAvailable}`} disabled={locked}
              aria-label={`${line.label}: ${label}`}
              onClick={() => act(`${id}/${isAvailable}`, () => api.say(station.id, line.grade, isAvailable), `${line.label}: ${isAvailable ? 'available' : 'finished'}`)}>
              {label}
            </Button>
          );
          return (
            <div key={line.grade} data-testid={`fuel-line-${station.id}-${line.grade}`}
              style={{ ...wrap, justifyContent: 'space-between', gap: 12, paddingBlock: 12, borderTop: i ? '1px solid var(--line)' : undefined }}>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <div style={wrap}><strong>{line.label}</strong><Tag tone={tag.tone} mark={tag.mark}>{tag.label}</Tag></div>
                <div className="i-small">{fuelWords(line, data.freshHours, now)}</div>
              </div>
              <button type="button" className="i-btn i-btn--ghost" disabled={locked} aria-label={`Price of ${line.label} at ${station.label || 'this station'}`}
                style={{ height: 'auto', minHeight: 48, flexDirection: 'column', alignItems: 'flex-start', gap: 0, marginLeft: -12 }} onClick={() => ask({ kind: 'price', station, line })}>
                <strong>{line.priceGhs ? fmtGhs(line.priceGhs) : 'Add a price'}</strong>
                {line.priceGhs && <span className="i-small">a {line.unit}{line.pricedAt ? `, set ${fuelAge(line.pricedAt, now)}` : ''}</span>}
              </button>
              <div style={wrap}>
                {say(true, 'Have it')}
                {say(false, 'Finished')}
                <Button size="sm" variant="ghost" iconOnly icon={Trash2} disabled={locked} aria-label={`Take ${line.label} off the board`} onClick={() => ask({ kind: 'drop', station, line })} />
              </div>
            </div>
          );
        })}
        {rest.length > 0 && (
          <div style={{ ...wrap, paddingTop: 12, borderTop: station.board.length ? '1px solid var(--line)' : undefined }}>
            {rest.map((g) => (
              <Button key={g.id} size="sm" variant="outline" icon={Plus} disabled={locked} onClick={() => ask({ kind: 'add', station, line: { ...g, grade: g.id } })}>{g.label}</Button>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** One question at a time: a price, a fuel to add, a fuel to take off, or one price for all. */
function Ask({ asking, grades, stations, busy, api, act, onCancel }) {
  const { kind, station, line } = asking;
  const sold = grades.filter((g) => stations.some((s) => s.board.some((l) => l.grade === g.id)));
  const [grade, setGrade] = useState(line?.grade || sold[0]?.id || '');
  const [text, setText] = useState(kind === 'price' ? line.priceGhs || '' : '');
  const [wrong, setWrong] = useState('');
  const chosen = grades.find((g) => g.id === grade);
  // Include temporarily finished grades. A price change never restocks fuel.
  const selling = (id) => stations.filter(s => s.board.some(l => l.grade === id));
  const [reviewed, setReviewed] = useState(() => selling(grade).map(s => s.id));
  const targets = kind === 'everywhere' ? selling(grade) : [];
  const targetIds = new Set(targets.map(s => s.id));
  const changed = kind === 'everywhere' && (!chosen || !targets.length ||
    targetIds.size !== targets.length || reviewed.length !== targets.length ||
    new Set(reviewed).size !== reviewed.length ||
    reviewed.some(id => typeof id !== 'string' || !id.trim() || !targetIds.has(id)));
  useEffect(() => {
    if (changed && !busy) {
      toast.stop('The stations selling this fuel changed. Open the price editor again to review them.');
      onCancel();
    }
  }, [changed, busy, onCancel]);
  const unit = chosen?.unit || line?.unit || 'litre';

  if (kind === 'drop') {
    return (
      <div className="i-stack">
        <p>Drivers no longer see {line.label} at {station.label || 'this station'}. If it is only finished for now, choose &quot;Finished&quot; instead.</p>
        <div style={{ ...wrap, justifyContent: 'flex-end' }}>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>Keep it</Button>
          <Button variant="danger" busy={busy} onClick={() => act('ask', () => api.drop(station.id, line.grade), `${line.label} is off the board`, true)}>Take it off</Button>
        </div>
      </div>
    );
  }

  const submit = (event) => {
    event.preventDefault();
    if (busy || changed) return;
    const empty = !text.trim();
    const price = empty ? null : readPrice(text);
    if (price?.error) { setWrong(price.error); return; }
    if (kind === 'add') { act('ask', () => api.add(station.id, line.grade, price?.value), `${line.label}: available`, true); return; }
    if (empty && (kind === 'everywhere' || !line.priceGhs)) { setWrong('Give the price in cedis, like 15.50.'); return; }
    if (kind === 'everywhere') { act('ask', () => api.priceEverywhere(grade, price.value, reviewed), `${chosen.label}: ${fmtGhs(price.value)} everywhere`, true); return; }
    act('ask', () => api.price(station.id, line.grade, price?.value ?? null), price ? `${line.label}: ${fmtGhs(price.value)}` : `${line.label} has no price now`, true);
  };
  const others = targets.length;

  return (
    <form className="i-stack" onSubmit={submit} noValidate>
      {kind === 'everywhere' && (
        <Select label="Which fuel?" value={grade} onChange={(e) => {
          const next = e.target.value;
          setGrade(next);
          setReviewed(selling(next).map(s => s.id));
          setText('');
          setWrong('');
        }} disabled={busy}
          options={sold.map((g) => ({ value: g.id, label: g.label }))} />
      )}
      <Input label={`Price of one ${unit}, in cedis${kind === 'add' ? ' (you may add it later)' : ''}`} inputMode="decimal" autoComplete="off" placeholder="15.50"
        value={text} disabled={busy} aria-invalid={Boolean(wrong)} onChange={(e) => { setText(e.target.value); setWrong(''); }}
        hint={kind === 'price' && line.priceGhs ? 'Leave it empty to show no price.' : undefined} />
      {wrong && <p role="alert" style={{ color: 'var(--stop)' }}>{wrong}</p>}
      <p className="i-small">
        {kind === 'add' ? `Drivers will see that ${station.label || 'this station'} has ${line.label}.`
          : kind === 'everywhere' ? `Changes ${others === 1 ? '1 station that sells' : `${others} stations that sell`} it. Whether there is any stays as each station said.`
            : 'Only the price changes. Whether there is any stays as you said.'}
      </p>
      {kind === 'everywhere' && !changed && (
        <ul aria-label="Stations receiving this price" className="i-small" style={{ maxHeight: 160, overflowY: 'auto' }}>
          {targets.map(s => <li key={s.id}>{s.label || s.address || s.id}</li>)}
        </ul>
      )}
      <div style={{ ...wrap, justifyContent: 'flex-end' }}>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" busy={busy} disabled={changed}>{kind === 'add' ? 'We have it' : 'Save'}</Button>
      </div>
    </form>
  );
}

/**
 * Time off: leave requests from the team, and the feedback colleagues give.
 *
 * Built on what the server really answers:
 *   - GET /time-off          { requests }  each with the employee (and their username)
 *   - POST /time-off         { employeeId?, type, startDate, endDate, reason }:
 *                            with no employeeId it is the caller's own request
 *                            (their staff record in this business); naming
 *                            someone else needs shifts.approve_timeoff. Leave
 *                            dates are whole days, stored as midnight UTC.
 *   - GET /feedback          a SUMMARY of ratings per person, not a list of reviews
 *   - GET /feedback/for/:id  the reviews about one person
 *   - POST /feedback         { toEmployeeId, rating, tags, comment }: a review is
 *                            given from the caller's own staff record, which the
 *                            server finds; a body naming another giver is refused
 * A person is known by their username (the server holds no full name).
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CheckCircle2, Clock, Lock, MessageSquare, Plus, Siren, Star, XCircle } from 'lucide-react';

import { employeeApi, feedbackApi, timeOffApi } from '@/lib/marketplaceApi';
import { dateOnly, failure, personName, said, useRights } from '@/lib/peopleKit';
import {
  Avatar, Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Tabs, Tag, Textarea,
} from '@/components/instrument';
import { toast } from '@/lib/toast';

const KEY = ['people', 'timeoff'];

// prisma TimeOffType, TimeOffStatus, FeedbackTag
const TYPES = [
  { value: 'VACATION', label: 'Vacation' }, { value: 'SICK', label: 'Sick leave' }, { value: 'PERSONAL', label: 'Personal leave' },
  { value: 'EMERGENCY', label: 'Emergency leave' }, { value: 'UNPAID', label: 'Unpaid leave' },
];
const TYPE_LABEL = Object.fromEntries(TYPES.map((t) => [t.value, t.label]));
const STATUS = {
  PENDING: ['hold', 'Waiting'], APPROVED: ['go', 'Approved'], REJECTED: ['stop', 'Turned down'], CANCELLED: ['neutral', 'Cancelled'],
};
const TAGS = [
  { value: 'PUNCTUAL', label: 'Punctual' }, { value: 'TEAM_PLAYER', label: 'Team player' }, { value: 'HARD_WORKING', label: 'Hard working' },
  { value: 'RELIABLE', label: 'Reliable' }, { value: 'LEADERSHIP', label: 'Leadership' }, { value: 'NEEDS_IMPROVEMENT', label: 'Needs improvement' },
  { value: 'LATE', label: 'Often late' }, { value: 'UNRELIABLE', label: 'Unreliable' },
];
const TAG_LABEL = Object.fromEntries(TAGS.map((t) => [t.value, t.label]));

const isEmergency = (r) => r.type === 'EMERGENCY' || r.isEmergency === true;
const monthOf = (iso) => String(iso || '').slice(0, 7); // the stored day is midnight UTC
const daysIn = (a, b) => Math.max(1, Math.round((new Date(b) - new Date(a)) / 86_400_000) + 1);
const roleWords = (e) => e?.title || (e?.role ? e.role.charAt(0) + e.role.slice(1).toLowerCase() : '');
const rated = (n) => Number(n).toFixed(1);

function listOf(answer, key) {
  if (!answer || !Array.isArray(answer[key])) throw new Error(`The server's answer had no "${key}" list.`);
  return answer[key];
}

export default function TimeOff() {
  const queryClient = useQueryClient();
  const { can, unresolved } = useRights();
  const canRead = can('shifts.view');
  const canApprove = can('shifts.approve_timeoff');
  // Leave is filed for someone else only by a holder of the right to decide
  // it (POST /time-off, timeOffFor); the list of people to pick from needs
  // employees.view. Everyone else files for themselves.
  const canListPeople = can('employees.view');
  const canPickPerson = canApprove && canListPeople;
  const canSeeFeedback = can('feedback.view');
  const canGive = can('feedback.give');

  const [tab, setTab] = useState('requests');
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('all');
  const [asking, setAsking] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const [note, setNote] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [giving, setGiving] = useState(false);

  const requestsQ = useQuery({
    queryKey: [...KEY, 'requests'],
    queryFn: async () => listOf(await timeOffApi.list(), 'requests'),
    enabled: !unresolved && canRead,
  });
  const peopleQ = useQuery({
    queryKey: [...KEY, 'people'],
    queryFn: async () => listOf(await employeeApi.list(), 'employees'),
    enabled: !unresolved && ((canPickPerson && asking) || (canListPeople && tab === 'feedback')),
  });
  const onFeedback = tab === 'feedback' && canSeeFeedback;
  const summaryQ = useQuery({
    queryKey: [...KEY, 'summary'],
    queryFn: async () => {
      const answer = await feedbackApi.list();
      if (!answer?.summary || !Array.isArray(answer.summary.employees)) throw new Error('The server\'s answer had no feedback summary.');
      return answer.summary;
    },
    enabled: !unresolved && onFeedback,
  });
  const aboutQ = useQuery({
    queryKey: [...KEY, 'about', selectedId],
    queryFn: async () => listOf(await feedbackApi.forEmployee(selectedId), 'feedback'),
    enabled: !unresolved && onFeedback && !!selectedId,
  });
  // A review is given from the giver's own employee record. The owner has none.
  const meQ = useQuery({
    queryKey: [...KEY, 'me'],
    queryFn: async () => {
      const answer = await employeeApi.me();
      if (!answer || !('employee' in answer)) throw new Error('The server\'s answer did not say who you are.');
      return answer.employee || null;
    },
    enabled: !unresolved && onFeedback && canGive,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const approve = useMutation({
    mutationFn: (id) => timeOffApi.approve(id),
    onSuccess: () => { refresh(); toast.go('Request approved'); },
    onError: (error) => toast.stop(said(error, 'The request was not approved.')),
  });
  const reject = useMutation({
    mutationFn: ({ id, text }) => timeOffApi.reject(id, text),
    onSuccess: () => { refresh(); setRejecting(null); setNote(''); toast.go('Request turned down'); },
    onError: (error) => toast.stop(said(error, 'The request was not turned down.')),
  });

  const all = requestsQ.data || [];
  const thisMonth = new Date().toISOString().slice(0, 7);
  const matches = (r) => (status === 'all' || r.status === status) && (kind === 'all' || r.type === kind);
  const pending = all.filter((r) => r.status === 'PENDING' && matches(r));
  const settled = all.filter((r) => r.status !== 'PENDING' && matches(r));
  const pendingAll = all.filter((r) => r.status === 'PENDING');

  const head = (
    <PageHead
      title="Time off"
      lede="Leave requests from the team, and what colleagues say about each other."
      actions={canRead ? (
        <Button variant="primary" icon={Plus} onClick={() => setAsking(true)}>{canPickPerson ? 'New request' : 'Request time off'}</Button>
      ) : null}
    >
      {canSeeFeedback && (
        <Tabs value={tab} onValueChange={setTab} label="Time off"
          options={[{ value: 'requests', label: 'Requests', count: pendingAll.length }, { value: 'feedback', label: 'Feedback' }]} />
      )}
    </PageHead>
  );

  if (unresolved) {
    return (
      <div data-testid="time-off">
        <PageHead title="Time off" lede="Leave requests from the team, and what colleagues say about each other." />
        <div className="i-stat-row">{[0, 1, 2, 3].map((i) => <StatCard key={i} label="" loading />)}</div>
      </div>
    );
  }
  if (!canRead) {
    return (
      <div data-testid="time-off">
        <PageHead title="Time off" lede="Leave requests from the team, and what colleagues say about each other." />
        <Card><Empty icon={Lock} title="Time off is not open to you"
          body="Seeing leave requests needs “shifts.view”. Ask the owner to add it in Settings, under Team Access." /></Card>
      </div>
    );
  }

  return (
    <div data-testid="time-off">
      {head}

      {tab === 'requests' && (
        <>
          <div className="i-stat-row" style={{ marginBottom: 20 }}>
            <StatCard label="Waiting" icon={Clock} value={pendingAll.length} hint="requests to decide" tone={pendingAll.length ? 'hold' : 'neutral'}
              loading={requestsQ.isLoading} failed={requestsQ.isError} />
            <StatCard label="Approved this month" icon={CheckCircle2} value={all.filter((r) => r.status === 'APPROVED' && monthOf(r.startDate) === thisMonth).length}
              hint="leave starting this month" loading={requestsQ.isLoading} failed={requestsQ.isError} />
            <StatCard label="Turned down this month" icon={XCircle} value={all.filter((r) => r.status === 'REJECTED' && monthOf(r.startDate) === thisMonth).length}
              hint="leave starting this month" loading={requestsQ.isLoading} failed={requestsQ.isError} />
            <StatCard label="Emergencies waiting" icon={Siren} value={pendingAll.filter(isEmergency).length} hint="need a quick answer"
              tone={pendingAll.some(isEmergency) ? 'stop' : 'neutral'} loading={requestsQ.isLoading} failed={requestsQ.isError} />
          </div>

          {requestsQ.isError ? (
            <Card><Failed {...failure(requestsQ.error, { what: 'the leave requests', right: 'shifts.view' })} onRetry={() => requestsQ.refetch()} /></Card>
          ) : requestsQ.isLoading ? (
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))' }}><Skel h={130} /><Skel h={130} /></div>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 18, maxWidth: 520 }}>
                <div style={{ flex: '1 1 200px' }}>
                  <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)}
                    options={[{ value: 'all', label: 'All' }, ...Object.entries(STATUS).map(([value, [, label]]) => ({ value, label }))]} />
                </div>
                <div style={{ flex: '1 1 200px' }}>
                  <Select label="Kind of leave" value={kind} onChange={(e) => setKind(e.target.value)}
                    options={[{ value: 'all', label: 'All' }, ...TYPES]} />
                </div>
              </div>

              <section className="i-section">
                <div className="i-section__head"><div>
                  <h2 className="i-h2">Waiting for a decision ({pending.length})</h2>
                  <p className="i-section__lede">{canApprove ? 'Approve or turn down each request.' : 'Deciding needs “shifts.approve_timeoff”.'}</p>
                </div></div>
                {pending.length === 0 ? (
                  <Card><Empty icon={CalendarCheck} title="Nothing waiting"
                    body={pendingAll.length ? 'No waiting request matches these filters.' : 'No one is waiting on an answer about leave.'} /></Card>
                ) : (
                  <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))' }}>
                    {pending.map((r) => <RequestCard key={r.id} request={r} canApprove={canApprove}
                      busy={approve.isPending && approve.variables === r.id}
                      onApprove={() => approve.mutate(r.id)} onReject={() => { setRejecting(r); setNote(''); }} />)}
                  </div>
                )}
              </section>

              <section className="i-section">
                <div className="i-section__head"><div>
                  <h2 className="i-h2">Settled ({settled.length})</h2>
                  <p className="i-section__lede">Approved, turned down and cancelled requests.</p>
                </div></div>
                {settled.length === 0 ? (
                  <Card><Empty icon={CalendarCheck} title="None yet" body="Requests that have been decided appear here." /></Card>
                ) : (
                  <Card flush>
                    <table className="i-table">
                      <thead><tr><th>Person</th><th>Leave</th><th>Dates</th><th>Result</th></tr></thead>
                      <tbody>
                        {settled.map((r) => {
                          const [tone, label] = STATUS[r.status] || ['neutral', r.status];
                          return (
                            <tr key={r.id} data-testid="request-row">
                              <td>{personName(r.employee?.user)}</td>
                              <td>{TYPE_LABEL[r.type] || r.type}</td>
                              <td>{dateOnly(r.startDate, { utc: true })} – {dateOnly(r.endDate, { utc: true })}</td>
                              <td><Tag tone={tone}>{label}</Tag>{r.managerNote ? <span style={{ marginLeft: 8, color: 'var(--text-3)' }}>“{r.managerNote}”</span> : null}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </Card>
                )}
              </section>
            </>
          )}
        </>
      )}

      {tab === 'feedback' && canSeeFeedback && (
        <FeedbackTab
          summaryQ={summaryQ} aboutQ={aboutQ} meQ={meQ} peopleQ={canListPeople ? peopleQ : null} canGive={canGive}
          selectedId={selectedId} onSelect={setSelectedId} onGive={() => setGiving(true)}
        />
      )}

      {asking && (
        <RequestDialog
          canPickPerson={canPickPerson} peopleQ={peopleQ} onClose={() => setAsking(false)}
          onMade={() => { setAsking(false); refresh(); }}
        />
      )}

      {giving && meQ.data && selectedId && (
        <GiveDialog
          receiverId={selectedId}
          receiverName={personName(((summaryQ.data?.employees || []).find((e) => e.id === selectedId) || (peopleQ.data || []).find((e) => e.id === selectedId))?.user)}
          onClose={() => setGiving(false)} onGiven={() => { setGiving(false); refresh(); }}
        />
      )}

      <Dialog open={!!rejecting} onClose={() => setRejecting(null)} title="Turn down this request">
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-3)' }}>
            {rejecting ? `${personName(rejecting.employee?.user)} will see your note.` : ''}
          </p>
          <Textarea label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. We are short-staffed that week. Please pick other dates." />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="danger" busy={reject.isPending} onClick={() => reject.mutate({ id: rejecting.id, text: note.trim() })}>Turn down</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

// ── A request waiting for an answer ─────────────────────────────────────────
function RequestCard({ request: r, canApprove, busy, onApprove, onReject }) {
  const who = personName(r.employee?.user);
  return (
    <Card data-testid="request-card">
      <CardBody>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 12, minWidth: 0 }}>
            <Avatar name={who} size={36} />
            <div style={{ minWidth: 0 }}>
              <div style={{ font: '620 var(--t-md)/1.3 var(--font)', color: 'var(--text)' }}>{who}</div>
              <div style={{ font: '400 var(--t-sm)/1.4 var(--font)', color: 'var(--text-3)' }}>{roleWords(r.employee)}</div>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 4, justifyItems: 'end' }}>
            <Tag tone={isEmergency(r) ? 'stop' : 'neutral'}>{TYPE_LABEL[r.type] || r.type}</Tag>
          </div>
        </div>
        <div style={{ marginTop: 12, font: '560 var(--t-sm)/1.4 var(--font)', color: 'var(--text)' }}>
          {dateOnly(r.startDate, { utc: true })} to {dateOnly(r.endDate, { utc: true })}
          <span style={{ marginLeft: 8, fontWeight: 400, color: 'var(--text-3)' }}>
            {daysIn(r.startDate, r.endDate)} day{daysIn(r.startDate, r.endDate) === 1 ? '' : 's'}
          </span>
        </div>
        {r.reason && <p style={{ margin: '8px 0 0', font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' }}>“{r.reason}”</p>}
        {canApprove && (
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <Button variant="primary" size="sm" busy={busy} onClick={onApprove}>Approve</Button>
            <Button variant="danger" size="sm" onClick={onReject}>Turn down</Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

// ── Asking for leave ────────────────────────────────────────────────────────
function RequestDialog({ canPickPerson, peopleQ, onClose, onMade }) {
  const [form, setForm] = useState({ employeeId: '', type: 'VACATION', startDate: '', endDate: '', reason: '' });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const people = (peopleQ.data || []).filter((e) => e.status === 'ACTIVE' || e.status === 'ON_LEAVE');

  const send = useMutation({
    mutationFn: () => {
      const body = { type: form.type, startDate: form.startDate, endDate: form.endDate, reason: form.reason.trim() || undefined };
      // For oneself no one is named: the server files it for the caller's own
      // staff record in this business (POST /time-off, timeOffFor).
      return timeOffApi.create(canPickPerson ? { employeeId: form.employeeId, ...body } : body);
    },
    onSuccess: () => { toast.go(canPickPerson ? 'Request added' : 'Request sent'); onMade(); },
    onError: (e) => setError(said(e, 'The request was not saved.')),
  });
  const submit = () => {
    setError(null);
    if (canPickPerson && !form.employeeId) return setError('Choose who the leave is for.');
    if (!form.startDate || !form.endDate) return setError('Give the first and the last day.');
    if (form.endDate < form.startDate) return setError('The last day cannot be before the first day.');
    return send.mutate();
  };

  return (
    <Dialog open onClose={onClose} width={460} title={canPickPerson ? 'New leave request' : 'Request time off'}>
      <div style={{ display: 'grid', gap: 12 }}>
        {canPickPerson && (
          <>
            <Select label="For" value={form.employeeId} onChange={set('employeeId')} disabled={peopleQ.isLoading}
              options={[{ value: '', label: peopleQ.isLoading ? 'Loading people…' : 'Choose someone…' }, ...people.map((e) => ({ value: e.id, label: personName(e.user) }))]} />
            {peopleQ.isError && <Failed inline title="The list of people could not be loaded just now." onRetry={() => peopleQ.refetch()} />}
          </>
        )}
        <Select label="Kind of leave" value={form.type} onChange={set('type')} options={TYPES} />
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
          <Input label="First day" type="date" value={form.startDate} onChange={set('startDate')} />
          <Input label="Last day" type="date" value={form.endDate} onChange={set('endDate')} min={form.startDate || undefined} />
        </div>
        <Textarea label="Reason" value={form.reason} onChange={set('reason')} placeholder="Anything the manager should know" />
        {error && <Failed inline title={error} />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={send.isPending} onClick={submit}>{canPickPerson ? 'Add request' : 'Send request'}</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ── Feedback ────────────────────────────────────────────────────────────────
function FeedbackTab({ summaryQ, aboutQ, meQ, peopleQ, canGive, selectedId, onSelect, onGive }) {
  const summary = summaryQ.data;
  // The server rates only people who have been reviewed; the directory (when this
  // person may read it) adds the rest, so a first review can be given.
  const rows = useMemo(() => {
    const rated_ = (summary?.employees || []).map((e) => ({ id: e.id, name: personName(e.user), words: roleWords(e), rating: e.rating, count: e.ratingCount }));
    const seen = new Set(rated_.map((r) => r.id));
    const rest = (peopleQ?.data || []).filter((e) => e.status === 'ACTIVE' && !seen.has(e.id))
      .map((e) => ({ id: e.id, name: personName(e.user), words: roleWords(e), rating: null, count: 0 }));
    return [...rated_, ...rest];
  }, [summary, peopleQ?.data]);
  const selected = rows.find((r) => r.id === selectedId) || null;
  const me = meQ.data;
  const noRecord = canGive && meQ.isSuccess && me === null;

  return (
    <>
      <div className="i-stat-row" style={{ marginBottom: 20 }}>
        <StatCard label="Reviews" icon={MessageSquare} value={summary?.totalFeedback} hint="given so far" loading={summaryQ.isLoading} failed={summaryQ.isError} />
        <StatCard label="Average rating" icon={Star} value={summary && summary.totalFeedback > 0 ? `${rated(summary.avgRating)} / 5` : '—'}
          hint={summary && summary.totalFeedback === 0 ? 'no reviews yet' : 'across rated people'} loading={summaryQ.isLoading} failed={summaryQ.isError} />
        <StatCard label="People rated" value={summary?.employees.length} hint={summary ? `of ${summary.totalEmployees} on the team` : undefined}
          loading={summaryQ.isLoading} failed={summaryQ.isError} />
      </div>

      {noRecord && (
        <div style={{ marginBottom: 16 }}>
          <Failed inline title="Feedback is given from an employee record. The owner has none, so this is not available yet." />
        </div>
      )}
      {canGive && meQ.isError && (
        <div style={{ marginBottom: 16 }}>
          <Failed inline title="We could not check whether you can give feedback just now." onRetry={() => meQ.refetch()} />
        </div>
      )}

      {summaryQ.isError ? (
        <Card><Failed {...failure(summaryQ.error, { what: 'the team ratings', right: 'feedback.view' })} onRetry={() => summaryQ.refetch()} /></Card>
      ) : summaryQ.isLoading ? (
        <Skel h={180} />
      ) : (
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', alignItems: 'start' }}>
          <Card flush>
            <CardHead><div><h2 className="i-h2">Team ratings</h2><p className="i-section__lede">Select a person to read what colleagues wrote.</p></div></CardHead>
            {rows.length === 0 ? (
              <Empty icon={Star} title="No one has been rated yet" body="Ratings appear here once a colleague has given feedback." />
            ) : (
              <div style={{ display: 'grid' }}>
                {rows.map((r) => (
                  <button key={r.id} type="button" data-testid="rating-row" aria-pressed={r.id === selectedId} onClick={() => onSelect(r.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', textAlign: 'left', cursor: 'pointer',
                      border: 0, borderTop: '1px solid var(--line)', color: 'var(--text)',
                      background: r.id === selectedId ? 'var(--accent-soft)' : 'transparent',
                    }}>
                    <Avatar name={r.name} size={32} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', font: '600 var(--t-sm)/1.3 var(--font)' }}>{r.name}</span>
                      <span style={{ display: 'block', font: '400 var(--t-xs)/1.3 var(--font)', color: 'var(--text-3)' }}>{r.words}</span>
                    </span>
                    <span style={{ font: '560 var(--t-sm)/1.3 var(--mono)', color: 'var(--text-2)', whiteSpace: 'nowrap' }}>
                      {r.count > 0 ? `${rated(r.rating)} (${r.count})` : 'No reviews yet'}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {peopleQ?.isError && (
              <div style={{ padding: 12 }}><Failed inline title="The rest of the team could not be listed just now." onRetry={() => peopleQ.refetch()} /></div>
            )}
          </Card>

          <Card flush>
            <CardHead>
              <div><h2 className="i-h2">{selected ? `About ${selected.name}` : 'Feedback'}</h2>
                <p className="i-section__lede">{selected ? 'Each review covers the last 30 days.' : 'Choose a person on the left.'}</p></div>
              {selected && canGive && me && me.id !== selected.id && <Button variant="primary" size="sm" icon={Plus} onClick={onGive}>Give feedback</Button>}
            </CardHead>
            {!selected ? (
              <Empty icon={MessageSquare} title="No one chosen" body="Pick someone from Team ratings to read their reviews." />
            ) : aboutQ.isError ? (
              <Failed {...failure(aboutQ.error, { what: 'the reviews', right: 'feedback.view' })} onRetry={() => aboutQ.refetch()} />
            ) : aboutQ.isLoading ? (
              <div style={{ padding: 16 }}><Skel h={90} /></div>
            ) : (aboutQ.data || []).length === 0 ? (
              <Empty icon={MessageSquare} title="No reviews yet" body={`Nobody has written about ${selected.name} so far.`} />
            ) : (
              <div style={{ display: 'grid' }}>
                {aboutQ.data.map((f) => (
                  <div key={f.id} data-testid="review" style={{ padding: '12px 16px', borderTop: '1px solid var(--line)', display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, font: '560 var(--t-sm)/1.3 var(--font)', color: 'var(--text)' }}>
                      <span>{personName(f.giverEmployee?.user)}</span>
                      <span style={{ fontFamily: 'var(--mono)', color: 'var(--accent-ink)' }}>★ {f.rating} / 5</span>
                    </div>
                    <p style={{ margin: 0, font: '400 var(--t-sm)/1.5 var(--font)', color: 'var(--text-2)' }}>{f.comment ? `“${f.comment}”` : 'No comment.'}</p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {(f.tags || []).map((t) => <Tag key={t}>{TAG_LABEL[t] || t}</Tag>)}
                      <span style={{ marginLeft: 'auto', font: '400 var(--t-xs)/1 var(--font)', color: 'var(--text-3)' }}>{dateOnly(f.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

function GiveDialog({ receiverId, receiverName, onClose, onGiven }) {
  const [rating, setRating] = useState(5);
  const [tags, setTags] = useState([]);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const send = useMutation({
    // The giver is not sent: the server takes it from who is asking (their
    // own staff record in this business) and refuses a body naming anyone else.
    mutationFn: () => feedbackApi.give({ toEmployeeId: receiverId, rating, tags, comment: comment.trim() }),
    onSuccess: () => { toast.go('Feedback sent'); onGiven(); },
    onError: (e) => setError(said(e, 'The feedback was not sent.')),
  });
  const toggle = (t) => setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  return (
    <Dialog open onClose={onClose} width={460} title={`Feedback for ${receiverName}`}>
      <div style={{ display: 'grid', gap: 14 }}>
        <div>
          <div className="i-label" style={{ marginBottom: 6 }}>Rating</div>
          <div style={{ display: 'flex', gap: 6 }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Button key={n} size="sm" iconOnly icon={Star} aria-label={`${n} out of 5`} aria-pressed={n <= rating}
                variant={n <= rating ? 'primary' : 'default'} onClick={() => setRating(n)} />
            ))}
          </div>
        </div>
        <div>
          <div className="i-label" style={{ marginBottom: 6 }}>What stands out</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {TAGS.map((t) => (
              <Button key={t.value} size="sm" aria-pressed={tags.includes(t.value)} variant={tags.includes(t.value) ? 'primary' : 'default'} onClick={() => toggle(t.value)}>{t.label}</Button>
            ))}
          </div>
        </div>
        <Textarea label="Comment" value={comment} onChange={(e) => setComment(e.target.value)}
          hint="Covers the last 30 days." placeholder="What went well, and what could be better" />
        {error && <Failed inline title={error} />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={send.isPending}
            onClick={() => { setError(null); if (!comment.trim()) return setError('Write a comment first.'); return send.mutate(); }}>
            Send feedback
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

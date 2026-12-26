/**
 * Check-in: a guest's QR code, or their AZM-ID, checks a stay in.
 *
 * Built on what the server does today:
 *   - the QR token is verified by POST /api/marketplace/checkin/verify;
 *   - an AZM-ID search (GET /api/marketplace/checkin/search) answers
 *     { customer: { username, azamanId, profilePictureUrl },
 *       reservations: [{ id, reservationRef, startDatetime, status, paid }],
 *       idCheckAllowed };
 *   - a stay that is not paid in the app is checked in by hand (POST
 *     .../checkin/direct); one that is paid in the app only by the guest's QR or
 *     an ID check, which holds the payment until the guest confirms;
 *   - the counts are { today, week, month } and the recent list is a plain
 *     array of checked-in stays, both for anyone holding a reservations or
 *     front-desk right (the server answers them by right).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2, Clock, IdCard, QrCode, Search, UserCheck, Users,
} from '@/components/icons';

import { checkIn as checkInApi } from '@/lib/marketplaceApi';
import { usePaneActive } from '@/lib/paneActive';
import { toast } from '@/lib/toast';
import { fmt, formatDateTime, relativeTime } from '@/lib/utils';
import {
  Avatar, Button, Card, CardBody, CardHead, Dialog, Empty, Failed, Input, PageHead, Skel, StatCard, Tabs, Tag, Well,
} from '@/components/instrument';
import { RESERVATION_READ, loadFailure, readRecentCheckIns, useRights } from '@/lib/hotelModel';
import { fmtGhs } from '@/lib/cedi';
import { fmtCount } from '@/lib/commerceMoney';
import { safeImageUrl } from '@/lib/safeUrl';

// The search answers { customer: { username, azamanId, profilePictureUrl },
// reservations: [{ id, reservationRef, startDatetime, status, paid }],
// idCheckAllowed } (backend qrCheckInService.searchByAzamanId).
export function searchView(data) {
  const customer = (data && data.customer) || {};
  return {
    name: customer.username || null,
    azamanId: customer.azamanId || null,
    photoUrl: customer.profilePictureUrl || null,
    idCheckAllowed: !!(data && data.idCheckAllowed),
    reservations: ((data && data.reservations) || []).map((r) => ({
      id: r.id,
      ref: r.reservationRef || 'Reservation',
      at: r.startDatetime || r.createdAt || null,
      status: r.status,
      paid: !!r.paid,
    })),
  };
}

// ReservationStatus, as words (a stay that is not CONFIRMED cannot be checked in here).
const STATUS_WORDS = {
  PENDING: 'Pending', CONFIRMED: 'Confirmed', CHECKED_IN: 'Checked in', CHECKED_OUT: 'Checked out', COMPLETED: 'Completed',
  CANCELLED_CUSTOMER: 'Cancelled by guest', CANCELLED_BUSINESS: 'Cancelled by business', NO_SHOW: 'No-show',
};
const statusWords = (status) => STATUS_WORDS[status]
  || (status ? String(status).charAt(0) + String(status).slice(1).toLowerCase().replace(/_/g, ' ') : 'Unknown status');

/** A code or an ID (AZM-ID, reference): the one place for the monospace face. */
const Code = ({ children }) => <span className="i-code" style={{ color: 'var(--text-2)' }}>{children}</span>;

export default function CheckIn() {
  const qc = useQueryClient();
  const { allowed, resolving } = useRights();
  const inUse = usePaneActive();
  const [mode, setMode] = useState('scan'); // 'scan' | 'search'
  const [token, setToken] = useState('');
  const [azamanId, setAzamanId] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [checkInResult, setCheckInResult] = useState(null);
  // The paid stay being checked in by ID, and the staff member's confirmation
  // that they matched the guest's face and photo ID.
  const [idCheck, setIdCheck] = useState(null);
  const [idMatched, setIdMatched] = useState(false);

  // Counts and the recent list are the server's to give to anyone holding a
  // reservations or front-desk right; anyone else is not asked.
  const canRead = allowed(RESERVATION_READ) && !resolving;
  const statsQuery = useQuery({
    queryKey: ['checkin-stats'],
    queryFn: async () => (await checkInApi.todayStats()).stats,
    enabled: canRead,
    refetchInterval: inUse ? 30_000 : false,
  });
  const recentQuery = useQuery({
    queryKey: ['checkin-recent'],
    queryFn: async () => readRecentCheckIns(await checkInApi.recentCheckIns({ limit: 10 })),
    enabled: canRead,
    refetchInterval: inUse ? 30_000 : false,
  });
  const stats = statsQuery.data || {};
  const recent = recentQuery.data || [];
  const refreshCounts = () => {
    qc.invalidateQueries({ queryKey: ['checkin-stats'] });
    qc.invalidateQueries({ queryKey: ['checkin-recent'] });
  };

  const verifyMut = useMutation({
    mutationFn: (t) => checkInApi.verifyToken(t),
    onSuccess: (data) => {
      setCheckInResult({
        name: data?.reservation?.customer?.username || null,
        azamanId: data?.customerAzamanId,
        ref: data?.reservation?.reservationRef,
        held: false,
      });
      toast.go('Check-in successful!');
      refreshCounts();
      setToken('');
    },
    onError: (e) => toast.stop(e.message),
  });

  const searchMut = useMutation({
    mutationFn: (id) => checkInApi.searchByAzamanId(id),
    onSuccess: (data) => setSearchResults(data),
    onError: (e) => toast.stop(e.message),
  });

  const view = searchResults ? searchView(searchResults) : null;

  const idCheckMut = useMutation({
    mutationFn: ({ reservationId, azamanId: id }) => checkInApi.byIdCheck(reservationId, id),
    onSuccess: (data) => {
      setCheckInResult({
        name: view?.name,
        azamanId: view?.azamanId,
        ref: data?.reservation?.reservationRef,
        held: !!data?.paymentHeld,
      });
      toast.go('Checked in by ID check');
      refreshCounts();
      setIdCheck(null);
      setIdMatched(false);
      setSearchResults(null);
      setAzamanId('');
    },
    onError: (e) => toast.stop(e.message),
  });

  const directCheckInMut = useMutation({
    mutationFn: (reservationId) => checkInApi.directCheckIn(reservationId),
    onSuccess: (data) => {
      setCheckInResult({
        name: view?.name,
        azamanId: view?.azamanId,
        ref: data?.reservation?.reservationRef,
        held: false,
      });
      toast.go('Check-in successful!');
      refreshCounts();
      setSearchResults(null);
      setAzamanId('');
    },
    onError: (e) => toast.stop(e.message),
  });

  const handleVerify = () => {
    if (!token.trim()) return;
    verifyMut.mutate(token.trim());
  };

  const handleSearch = () => {
    if (!azamanId.trim()) return;
    searchMut.mutate(azamanId.trim());
  };

  const statsFailed = statsQuery.isError;
  const statsLoading = canRead && statsQuery.isLoading;
  const recentFailure = recentQuery.isError ? loadFailure(recentQuery.error, { what: 'the guests who are here', right: 'a reservations or front-desk right' }) : null;

  return (
    <div data-testid="check-in">
      <PageHead title="Check-in" lede="Check a guest in by their QR code, or find them by AZM-ID." />

      <div className="i-stack">
        {canRead && (
          <div className="i-stat-row" data-testid="checkin-counts">
            <StatCard label="Checked in today" icon={UserCheck} value={fmtCount(stats.todayCount)} hint="guests" loading={statsLoading} failed={statsFailed} />
            <StatCard label="Last 7 days" icon={Clock} value={fmtCount(stats.weekCount)} hint="guests" loading={statsLoading} failed={statsFailed} />
            <StatCard label="Last 30 days" icon={Users} value={fmtCount(stats.monthCount)} hint="guests" loading={statsLoading} failed={statsFailed} />
          </div>
        )}

        <div className="i-grid-2">
          <Card>
            <CardHead>Check a guest in</CardHead>
            <CardBody>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Tabs value={mode} onValueChange={setMode} label="How to find the guest"
                  options={[{ value: 'scan', label: 'QR token', icon: QrCode }, { value: 'search', label: 'AZM-ID', icon: Search }]} />

                {mode === 'scan' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <Input
                      label="QR token"
                      placeholder="Paste or scan the QR token"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleVerify()}
                    />
                    <div><Button variant="primary" icon={CheckCircle2} onClick={handleVerify} busy={verifyMut.isPending} disabled={!token.trim()}>Verify and check in</Button></div>
                    <p className="i-small">Ask the guest to show their QR code in the app, then enter the token above.</p>
                  </div>
                )}

                {mode === 'search' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <Input
                      label="Customer AZM-ID"
                      placeholder="e.g. AZM-1234..."
                      value={azamanId}
                      onChange={(e) => setAzamanId(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                    />
                    <div><Button variant="primary" icon={Search} onClick={handleSearch} busy={searchMut.isPending} disabled={!azamanId.trim()}>Find the guest</Button></div>
                    <p className="i-small">Search by AZM-ID to find the guest and their stays waiting to check in.</p>
                  </div>
                )}
              </div>
            </CardBody>
          </Card>

          <Card style={{ minWidth: 0 }}>
            <CardHead>Here now</CardHead>
            {!canRead ? (
              <CardBody><Failed inline title="Seeing who is here needs a reservations or front-desk right." /></CardBody>
            ) : recentQuery.isLoading ? (
              <CardBody><div style={{ display: 'grid', gap: 8 }}>{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-10" />)}</div></CardBody>
            ) : recentFailure ? (
              <CardBody><Failed inline title={recentFailure.title} onRetry={recentFailure.refused ? undefined : () => recentQuery.refetch()} /></CardBody>
            ) : recent.length === 0 ? (
              <Empty icon={Clock} title="Nobody is checked in now" body="Guests you check in are listed here until they leave, newest first." />
            ) : (
              <div className="i-table-wrap">
                <table className="i-table" data-testid="recent-checkins">
                  <thead>
                    <tr><th>Stay</th><th data-numeric>Guests</th><th>Arrived</th><th data-numeric>Stay price</th></tr>
                  </thead>
                  <tbody>
                    {recent.map((ci) => (
                      <tr key={ci.id}>
                        <td><Code>{ci.reservationRef}</Code></td>
                        <td data-numeric>{ci.partySize ?? '—'}</td>
                        <td title={ci.checkedInAt ? formatDateTime(ci.checkedInAt) : undefined}>{ci.checkedInAt ? relativeTime(ci.checkedInAt) : 'Time not recorded'}</td>
                        <td data-numeric>{fmtGhs(ci.amountGhs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Search results */}
      <Dialog open={view !== null && idCheck === null} onClose={() => setSearchResults(null)} title="Guest found" width={520}>
        {view && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Avatar name={view.name || view.azamanId || '?'} src={view.photoUrl || undefined} size={44} />
              <div style={{ minWidth: 0 }}>
                <div className="i-h3">{view.name || 'Guest'}</div>
                <div className="i-small"><Code>{view.azamanId}</Code></div>
              </div>
            </div>

            <div>
              <div className="i-caption" style={{ marginBottom: 4 }}>Reservations here</div>
              {view.reservations.length === 0 ? (
                <p className="i-muted" style={{ padding: '12px 0' }}>No reservations waiting to check in.</p>
              ) : (
                <div className="i-rows">
                  {view.reservations.map((r) => (
                    <div key={r.id} className="i-row">
                      <div className="i-row__main">
                        <div className="i-row__title"><Code>{r.ref}</Code></div>
                        <div className="i-row__meta">{r.at ? formatDateTime(r.at) : ''}{r.paid ? ' · Paid in Azaman' : ''}</div>
                      </div>
                      <div className="i-row__end">
                        {r.status !== 'CONFIRMED' ? (
                          <Tag tone={r.status === 'CHECKED_IN' ? 'go' : 'stop'}>{statusWords(r.status)}</Tag>
                        ) : !r.paid ? (
                          <Button size="sm" icon={UserCheck} onClick={() => directCheckInMut.mutate(r.id)} busy={directCheckInMut.isPending}>
                            Check in
                          </Button>
                        ) : view.idCheckAllowed ? (
                          <Button size="sm" icon={IdCard} onClick={() => { setIdCheck(r); setIdMatched(false); }}>Check in by ID</Button>
                        ) : (
                          <span className="i-small" style={{ textAlign: 'right', maxWidth: 190 }}>Scan the guest's QR in their app to check in.</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {view.reservations.some((r) => r.paid && r.status === 'CONFIRMED') && (
                <p className="i-small" style={{ marginTop: 12 }}>
                  A stay paid in Azaman checks in by the guest's QR{view.idCheckAllowed ? ', or by an ID check' : ''}.
                </p>
              )}
            </div>
          </div>
        )}
      </Dialog>

      {/* ID check: staff match the guest to their photo and ID card */}
      <Dialog open={idCheck !== null} onClose={() => { setIdCheck(null); setIdMatched(false); }} title="Check in by ID" width={460}>
        {idCheck && view && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 8 }}>
              {safeImageUrl(view.photoUrl) ? (
                <img src={safeImageUrl(view.photoUrl)} alt="The guest's Azaman photo" style={{ width: 112, height: 112, borderRadius: 'var(--r4)', objectFit: 'cover', border: '1px solid var(--line)' }} />
              ) : (
                <Well className="i-small" style={{ width: 112, height: 112, display: 'grid', placeItems: 'center', textAlign: 'center', padding: 12 }}>
                  No photo on this account. Rely on the ID card.
                </Well>
              )}
              <div className="i-h3">{view.name || 'Guest'}</div>
              <div className="i-small"><Code>{view.azamanId}</Code> · <Code>{idCheck.ref}</Code></div>
            </div>
            <ol className="i-text" style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4, listStyle: 'decimal' }}>
              <li>Ask for a photo ID card (Ghana Card, passport or driving licence).</li>
              <li>Check the face matches the guest and this photo.</li>
              <li>Check the name matches the booking.</li>
            </ol>
            <label className="i-text" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, color: 'var(--text)', cursor: 'pointer' }}>
              <input type="checkbox" style={{ marginTop: 3, width: 16, height: 16, accentColor: 'var(--accent-ink)' }} checked={idMatched} onChange={(e) => setIdMatched(e.target.checked)} />
              <span>I checked the guest's photo ID and it matches.</span>
            </label>
            <p className="i-small">
              The payment stays held until the guest confirms in their app that it was them, or for 24 hours. If they say it wasn't them, the payment is held for review.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => { setIdCheck(null); setIdMatched(false); }}>Back</Button>
              <Button
                variant="primary" icon={CheckCircle2}
                disabled={!idMatched || idCheckMut.isPending}
                onClick={() => idCheckMut.mutate({ reservationId: idCheck.id, azamanId: view.azamanId })}
              >
                {idCheckMut.isPending ? 'Checking in...' : 'Check in'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Check-in success */}
      <Dialog open={checkInResult !== null} onClose={() => setCheckInResult(null)} title="Check-in successful" width={420}>
        {checkInResult && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 6, padding: '4px 0' }}>
            <span style={{ width: 48, height: 48, display: 'grid', placeItems: 'center', borderRadius: '50%', background: 'var(--go-bg)', color: 'var(--go)', marginBottom: 6 }}>
              <CheckCircle2 size={20} strokeWidth={1.75} />
            </span>
            <div className="i-h2">{checkInResult.name || checkInResult.azamanId || 'Guest'}</div>
            {checkInResult.name && <div className="i-small"><Code>{checkInResult.azamanId}</Code></div>}
            {checkInResult.ref && (
              <Well style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 10, padding: '10px 16px' }}>
                <span className="i-small">Reservation</span>
                <span style={{ fontWeight: 500 }}><Code>{checkInResult.ref}</Code></span>
              </Well>
            )}
            {checkInResult.held && (
              <p className="i-small" style={{ maxWidth: 300, marginTop: 8 }}>
                The payment is held until the guest confirms in their app, or for 24 hours.
              </p>
            )}
            <Button variant="primary" style={{ marginTop: 14, width: '100%' }} onClick={() => setCheckInResult(null)}>Done</Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}

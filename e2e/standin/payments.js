// e2e/standin/payments.js
// =============================================================================
// Payments made to the business outside Azaman, as AZM-backend
// routes/outsidePaymentRoutes.js answers the shop's side of them
// (services/outsidePayments shopView). Test infrastructure only.
//
//   ?race=1        somebody else answers a payment just before this person does
//   ?rights=…      staff without a payment right get the server's 404, code NOT_FOUND
// Every name, number and message in the pictures is made up.
// =============================================================================

import { minutesAgo, ok, PEOPLE } from './kit.js';

const ROOT = '/api/external-payments/bills';
const RIGHTS = {
  INVOICE: ['invoices.manage'], TABLE: ['orders.manage'], TABLE_SHARE: ['orders.manage'], ORDER: [], STAY: ['reservations.manage'], SEAT: ['transit.counter.sell', 'transit.trips.manage'],
};
const PESEWAS = (text) => { const [c, p = ''] = String(text).split('.'); return Number(c) * 100 + Number(p.padEnd(2, '0')); };
const CEDIS = (n) => `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
const refuse = (status, code, message) => ({ status, body: { success: false, code, message } });
const missing = () => refuse(404, 'NOT_FOUND', 'This bill does not exist or is not yours.');

/** What a phone's message about a payment looks like, with the balance covered. */
function picture(amount, id, when) {
  const time = new Date(when).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const line = (y, words, weight = 400, size = 25, fill = '#1b1c1f') => `<text x="62" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}">${words}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="860" viewBox="0 0 600 860" font-family="Arial, sans-serif"><rect width="600" height="860" fill="#f3f3f1"/>
    <rect width="600" height="96" fill="#ffffff"/><circle cx="66" cy="50" r="24" fill="#ffcb05"/>${`<text x="106" y="58" font-size="26" font-weight="700" fill="#1b1c1f">MobileMoney</text>`}
    <text x="300" y="146" font-size="20" fill="#6b6d73" text-anchor="middle">Today, ${time}</text>
    <rect x="34" y="176" width="532" height="430" rx="26" fill="#ffffff"/>
    ${line(232, 'Payment made for')}${line(280, `GHS ${amount}`, 700, 38)}${line(326, 'to MAKOLA TRADING.')}${line(380, 'Current balance:')}
    <rect x="258" y="354" width="196" height="34" rx="8" fill="#1b1c1f"/>${line(434, 'Reference: 1')}${line(482, `Transaction ID: ${id}`, 700, 23)}${line(530, 'Fee charged: GHS 0.00')}${line(574, 'Dial *170# to check your approvals.', 400, 22, '#6b6d73')}</svg>`;
}

const ACCOUNT = { channel: 'MOMO', provider: 'MTN', accountName: 'MAKOLA TRADING', accountNumber: '0240000001', inUse: true };
const OLDER = { channel: 'MOMO', provider: 'TELECEL', accountName: 'MAKOLA TRADING', accountNumber: '0200000007', inUse: false };

// [kind, customer, title, amount, sent, minutes ago, extras]
const EVERY = [
  ['INVOICE', 4, 'Invoice', '320.00', '320.00', 64, { proof: 'DETAILS' }],
  ['ORDER', 7, 'Jollof rice with grilled chicken', '96.50', '96.50', 210, { state: 'PAID', by: 'Esi Quaye' }],
  ['ORDER', 9, 'Waakye special', '45.00', '45.00', 320, { state: 'PROBLEM', by: 'Kofi Boateng', problem: { reason: 'NOT_RECEIVED', received: null, note: 'Please send the message from MTN, not the transfer page.' } }],
];
const OWN = {
  RESTAURANT: [
    ['TABLE', 0, 'Table 6', '184.50', '184.50', 4, {}],
    ['TABLE_SHARE', 2, 'Your part of a shared bill', '62.00', '60.00', 11, {}],
    ['ORDER', 5, 'Banku and tilapia', '78.00', '78.00', 26, { paidTo: OLDER, oldDetails: true }],
    ['ORDER', 1, 'Red red with plantain', '55.00', '55.00', 1500, { state: 'REFUND', by: 'Abena Mensah' }],
  ],
  RETAIL: [
    ['ORDER', 0, 'Kente trainers, size 42', '450.00', '450.00', 6, {}],
    ['ORDER', 3, 'Shea butter, 500 g', '62.00', '60.00', 18, {}],
    ['ORDER', 6, 'Woven basket', '120.00', '120.00', 41, { closed: { reason: 'TAKEN', at: minutesAgo(20) } }],
    ['ORDER', 1, 'Leather sandals', '210.00', '210.00', 1500, { state: 'REFUND', by: 'Abena Mensah' }],
  ],
  HOTEL: [
    ['STAY', 0, 'Room 204, two nights', '900.00', '900.00', 5, {}],
    ['TABLE', 2, 'Room bill', '236.00', '230.00', 17, {}],
    ['STAY', 6, 'Garden room, one night', '450.00', '450.00', 1500, { state: 'REFUND', by: 'Abena Mensah' }],
  ],
  TRANSIT: [
    ['SEAT', 0, 'Seat 4A', '180.00', '180.00', 3, {}],
    ['SEAT', 2, 'Seats 7C, 7D', '360.00', '350.00', 12, {}],
    ['SEAT', 6, 'Seat 11B', '180.00', '180.00', 1500, { state: 'REFUND', by: 'Abena Mensah' }],
  ],
};

export function paymentsStandIn(q, who) {
  const me = { id: who.user.id, name: who.isOwner ? 'Abena Mensah' : 'Kofi Boateng' };
  // Their own bills where the other stand-ins have them, so a link opens a page that exists.
  const ids = {
    ORDER: (who.orders || []).filter((o) => o.status !== 'AWAITING_PAYMENT').map((o) => [o.id, o.orderRef]),
    INVOICE: (who.invoiceBook?.invoices || []).filter((i) => i.row.status === 'SENT').map((i) => [i.row.id, i.row.invoiceRef]),
  };
  const PREFIX = { INVOICE: 'INV', TABLE: 'TAB', TABLE_SHARE: 'SB', ORDER: 'ORD', STAY: 'RES', SEAT: 'BUS' };
  const business = { id: 'biz-1', bizId: 'BIZ-1', name: who.bizProfile.businessName, logoUrl: null, accentColor: null };

  const rows = who.empty ? [] : [...(OWN[who.type] || OWN.RETAIL), ...EVERY].map(([kind, person, title, amount, sent, age, x], n) => {
    const [id, reference] = ids[kind]?.[n] || [`pay-${kind.toLowerCase()}-${n}`, `${PREFIX[kind]}-261225-${(0x4c1f + n * 0x1a3).toString(16).toUpperCase()}`];
    const state = x.state || 'WAITING';
    const at = minutesAgo(age);
    const answered = state === 'WAITING' ? null : minutesAgo(age - 3);
    const picturesOf = x.proof === 'DETAILS' ? [] : [{ number: 1, sha256: `sha-${n}` }];
    return {
      kind, id, reference, title, business, currency: 'GHS', amount, received: ['PAID', 'REFUND'].includes(state) ? amount : '0.00', due: state === 'WAITING' || state === 'PROBLEM' ? amount : '0.00',
      state, billOpen: !x.closed, closed: x.closed || null, version: 1, test: false, notice: null, updatedAt: answered || at, confirmedAt: state === 'PAID' ? answered : null, role: 'BUSINESS',
      customer: { id: 301 + person, username: PEOPLE[person].toLowerCase().replace(' ', '.'), displayName: PEOPLE[person], profilePictureUrl: null },
      direct: null, askAzaman: null, fingerprint: null,
      refund: state === 'REFUND' ? { state: 'OWED', amount, reference: null, owedAt: answered, sentAt: null, receivedAt: null, left: amount, missing: false, sent: [] } : null,
      attempts: [{
        number: 1, proof: x.proof || 'PICTURE', status: state === 'WAITING' ? 'WAITING' : state === 'PROBLEM' ? 'PROBLEM' : 'CONFIRMED', sentAt: at, due: amount, amount: sent,
        transactionId: `7${String(4182930571 + n * 90211)}`, reference: null, senderName: PEOPLE[person].toUpperCase(), senderNumber: `024****${String(118 + n * 37).slice(-3)}`,
        paidAt: minutesAgo(age + 3), typed: x.proof === 'DETAILS' ? ['transactionId'] : [], incomplete: false, missing: [], pictures: picturesOf,
        paidToOldDetails: Boolean(x.oldDetails), paidTo: x.paidTo || ACCOUNT, method: 'MOMO', amountDiffers: sent !== amount, usedBefore: [],
        reviewedAt: answered, reviewedBy: x.by ? { id: 900 + n, name: x.by } : null, received: state === 'PAID' || state === 'REFUND' ? amount : null, problem: x.problem || null,
      }],
      log: [{ actor: 0, username: null, action: 'ISSUED', amount: null, reason: null, revision: null, at: minutesAgo(age + 30), hash: 'a' }, { actor: 301 + person, username: PEOPLE[person], action: 'PROOF_SENT', amount: sent, reason: null, revision: null, at, hash: 'b' }],
    };
  });

  const seen = (row) => who.isOwner || RIGHTS[row.kind].some((right) => who.holds(right));
  const allowed = () => !who.isAdmin && (who.isOwner || Object.values(RIGHTS).flat().some((right) => who.holds(right)));
  const latest = (row) => row.attempts.at(-1);
  const backOf = (row) => (row.refund?.sent || []).reduce((sum, one) => sum + (one.state === 'MISSING' ? 0 : PESEWAS(one.amount)), 0);
  /** What the server works out for each reader (shopView). */
  const view = ({ log, ...row }) => {
    const undecided = ['WAITING', 'PROBLEM'].includes(row.state);
    const most = ['PAID', 'REFUND', 'REFUNDED'].includes(row.state) ? PESEWAS(row.received) - backOf(row) : 0;
    const left = row.refund ? PESEWAS(row.refund.left) : 0;
    return {
      ...row, expected: undecided ? row.amount : null, then: undecided && row.closed ? [...(row.kind === 'ORDER' ? ['HAND_OVER'] : []), 'REFUND'] : [],
      next: [...(undecided ? ['CONFIRM', 'PROBLEM'] : []), ...(['OWED', 'SENT'].includes(row.refund?.state) ? ['REFUND_SENT'] : []), ...(row.state === 'PAID' && !left && most > 0 ? ['GIVE_BACK'] : [])],
      canGiveBack: CEDIS(most), customerWord: undecided ? 'This is what the customer says. Check your own account before you confirm.' : null,
    };
  };
  const counts = () => ({ waiting: rows.filter((r) => seen(r) && r.state === 'WAITING').length, refundsOwed: rows.filter((r) => seen(r) && r.refund?.state === 'OWED').length });
  const find = (m) => rows.find((r) => r.kind === m[1] && r.id === decodeURIComponent(m[2]) && seen(r)) || null;
  const settle = (row, change, action, by, amount = null) => {
    Object.assign(row, change, { version: row.version + 1, updatedAt: new Date().toISOString() });
    row.log.push({ actor: by.id, username: by.name, action, amount, reason: null, revision: null, at: row.updatedAt, hash: String(row.log.length) });
  };
  const confirm = (row, by, method) => {
    Object.assign(latest(row), { status: 'CONFIRMED', received: row.amount, reviewedAt: new Date().toISOString(), reviewedBy: by, problem: null, method: method || latest(row).method });
    settle(row, { state: 'PAID', received: row.amount, due: '0.00', confirmedAt: new Date().toISOString(), billOpen: false, closed: null }, 'CONFIRMED', by, row.amount);
  };
  let raced = !q.has('race');

  const review = (m, body) => {
    const row = find(m);
    if (!row) return missing();
    if (!raced) { raced = true; confirm(row, { id: 933, name: 'Kwame Nkansah' }); }
    if (row.state === 'PAID' && body.type === 'CONFIRM') return ok({ success: true, already: true, payment: view(row) });
    if (['PAID', 'REFUNDED'].includes(row.state)) return refuse(409, 'ALREADY_PAID', 'This bill is already paid.');
    if (row.state === 'REFUND') return refuse(409, 'REFUND_OPEN', 'You already said this money goes back to the customer.');
    if (body.version !== row.version) return refuse(409, 'STALE_RECORD', 'This payment changed. Read it again before you answer.');
    if (body.type === 'PROBLEM') {
      Object.assign(latest(row), { status: 'PROBLEM', received: body.received || null, reviewedAt: new Date().toISOString(), reviewedBy: me, problem: { reason: body.reason, received: body.received || null, note: body.note || null } });
      settle(row, { state: 'PROBLEM' }, 'PROBLEM', me, body.received);
    } else if (body.then === 'REFUND') {
      Object.assign(latest(row), { status: 'CONFIRMED', received: body.received, reviewedAt: new Date().toISOString(), reviewedBy: me });
      settle(row, { state: 'REFUND', received: body.received, due: '0.00', refund: { state: 'OWED', amount: body.received, reference: null, owedAt: new Date().toISOString(), sentAt: null, receivedAt: null, left: body.received, missing: false, sent: [] } }, 'REFUND_OWED', me, body.received);
    } else if (row.closed && body.then !== 'HAND_OVER') return refuse(409, 'BILL_CLOSED', 'This was closed before the money came. Send the money back.');
    else confirm(row, me, body.method);
    return ok({ success: true, payment: view(row) });
  };

  const sent = (m, body) => {
    const row = find(m);
    if (!row) return missing();
    if (body.version !== row.version) return refuse(409, 'STALE_RECORD', 'This payment changed. Read it again before you answer.');
    const most = PESEWAS(row.received) - backOf(row);
    const refund = row.refund ? { ...row.refund, sent: [...row.refund.sent] } : { state: 'OWED', amount: '0.00', left: '0.00', missing: false, sent: [], owedAt: new Date().toISOString() };
    const amount = body.amount ? PESEWAS(body.amount) : PESEWAS(refund.left);
    if (!amount) refund.sent[refund.sent.length - 1] = { ...refund.sent.at(-1), method: body.method, sentOn: body.sentOn, reference: body.reference || null };
    else {
      if (amount > most) return refuse(409, 'TOO_MUCH_BACK', `You can give back at most GH₵ ${CEDIS(most)} of this payment.`);
      const left = PESEWAS(refund.left);
      refund.amount = CEDIS(PESEWAS(refund.amount) + Math.max(amount - left, 0));
      refund.left = CEDIS(Math.max(left - amount, 0));
      refund.sent.push({ number: refund.sent.length + 1, amount: CEDIS(amount), method: body.method, sentOn: body.sentOn, reference: body.reference || null, state: 'SENT', sentAt: new Date().toISOString(), answeredAt: null });
    }
    Object.assign(refund, { state: PESEWAS(refund.left) ? 'OWED' : 'SENT', missing: false, sentAt: new Date().toISOString(), reference: body.reference || null });
    settle(row, { refund }, 'REFUND_SENT', me, amount ? CEDIS(amount) : null);
    return ok({ success: true, payment: view(row) });
  };

  const list = (m, body, url) => {
    if (!allowed()) return missing();
    const p = new URL(url, 'http://stand-in.invalid').searchParams;
    const status = p.get('status');
    const bills = p.get('ids')?.split(',');
    const chosen = rows.filter((r) => seen(r) && (!bills || (r.kind === p.get('kind') && bills.includes(r.id)))
      && (!status || (status === 'ANSWERED' ? r.state !== 'WAITING' : status === 'REFUND' ? Boolean(r.refund) : r.state === status)));
    const newest = (a, b) => b.updatedAt.localeCompare(a.updatedAt);
    chosen.sort(p.get('sort') === 'newest' ? newest : (a, b) => (b.state === 'WAITING') - (a.state === 'WAITING') || (a.state === 'WAITING' ? -newest(a, b) : newest(a, b)));
    return ok({ success: true, payments: chosen.map((r) => { const v = view(r); return { ...v, attempts: v.attempts.slice(-1) }; }), more: false, counts: counts() });
  };

  const on = (verb, path, answer) => ({ verb, pattern: new RegExp(`^${ROOT}${path}$`), feed: 'payments', answer });
  const bill = '/([A-Z_]+)/([^/]+)';
  return {
    rows,
    routes: [
      on('GET', '/business/[^/]+', list),
      on('GET', '/business/[^/]+/counts', () => (allowed() ? ok({ success: true, counts: counts() }) : missing())),
      on('GET', bill, (m) => { const row = find(m); return row ? ok({ success: true, payment: view(row) }) : missing(); }),
      on('GET', `${bill}/history`, (m) => { const row = find(m); return row ? ok({ success: true, intact: true, fingerprint: null, history: row.log }) : missing(); }),
      on('GET', `${bill}/proof/(\\d+)/pictures/(\\d+)`, (m) => {
        const row = find(m);
        const attempt = row?.attempts.find((a) => a.number === Number(m[3]));
        return attempt?.pictures.length ? { status: 200, text: picture(attempt.amount, attempt.transactionId, attempt.paidAt), contentType: 'image/svg+xml' } : refuse(404, 'NO_PICTURE', 'There is no picture with this proof.');
      }),
      on('POST', `${bill}/review`, review),
      on('POST', `${bill}/refund/sent`, sent),
    ],
  };
}

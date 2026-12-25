/**
 * Messaging: connect WhatsApp Business and an SMS gateway, send a test, see
 * this month's cost, and choose which channel each kind of message uses.
 *
 * The server (routes/businessOSRoutes.js):
 *   GET  /messaging-config              { open, waConnected, waPhoneNumber, smsConnected, smsSenderId, ... }
 *   GET  /messaging-config/preferences  { preferences: { <type>: { app, whatsapp, sms } } }
 *   GET  /messaging-stats               { whatsapp, sms, messages, failed } (cedi cost as numbers)
 *   POST /messaging-config/whatsapp | /sms  { action: 'connect' | 'disconnect', ... }   (settings.manage)
 *   POST /messaging-config/test         { phoneNumber, channel }                         (settings.manage)
 *   PATCH /messaging-config/preferences { preferences }  merged into the stored row     (settings.manage)
 * The three GETs find the business by the caller's own ownership, so for anyone
 * but the owner they answer "not connected" and zeros; the page says so.
 * Every write goes out with its own method and body (apiCore.request takes
 * (path, options)).
 */
import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarCheck, DollarSign, Eye, EyeOff, Info, MessageSquare, Phone, Send, ShoppingBag, Star, XCircle } from '@/components/icons';
import { request } from '@/lib/apiCore';
import { useAuth } from '@/lib/AuthContext';
import { Card, CardHead, CardBody, PageHead, StatCard, Button, Input, Select, Tag, Switch, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { Problem } from '@/components/growth/Problem';
import { ghs, count, useMay, plainError, PAGE_STYLE } from '@/lib/growthShared';

const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) });
const NOTIFY = [
  { id: 'booking_confirmed', label: 'Booking confirmed', icon: CalendarCheck, desc: 'A reservation or booking is confirmed' },
  { id: 'order_ready', label: 'Order ready', icon: ShoppingBag, desc: 'An order is ready for pickup' },
  { id: 'order_update', label: 'Order update', icon: Bell, desc: 'An order changes status' },
  { id: 'review_received', label: 'New review', icon: Star, desc: 'A customer leaves a review' },
  { id: 'payment_received', label: 'Payment received', icon: DollarSign, desc: 'A payment is confirmed' },
];
const CHANNELS = [{ id: 'app', label: 'In the app' }, { id: 'whatsapp', label: 'WhatsApp' }, { id: 'sms', label: 'SMS' }];
const DEFAULT_ROUTE = { app: true, whatsapp: false, sms: false };

function Secret({ label, value, onChange, ...props }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <div className="i-field">
      <label className="i-label" htmlFor={id}>{label}</label>
      <div style={{ position: 'relative' }}>
        <input id={id} className="i-input" type={shown ? 'text' : 'password'} value={value} onChange={onChange} autoComplete="off" style={{ paddingRight: 44, fontFamily: 'var(--mono)' }} {...props} />
        <Button type="button" variant="ghost" size="sm" iconOnly icon={shown ? EyeOff : Eye} aria-label={shown ? 'Hide' : 'Show'} onClick={() => setShown((s) => !s)}
          style={{ position: 'absolute', right: 4, top: '50%', translate: '0 -50%' }} />
      </div>
    </div>
  );
}

export default function MessagingChannels() {
  const { bizProfile, user, actsAsOwner } = useAuth() || {};
  const { ready, may } = useMay();
  const qc = useQueryClient();
  const canManage = may('settings.manage');
  const owner = Boolean(actsAsOwner || (bizProfile && user && bizProfile.userId === user.id));

  const configQ = useQuery({ queryKey: ['messaging-config'], queryFn: () => request('/api/business-os/messaging-config'), enabled: ready, staleTime: 60_000 });
  const routingQ = useQuery({ queryKey: ['messaging-routing'], queryFn: () => request('/api/business-os/messaging-config/preferences'), enabled: ready, staleTime: 60_000 });
  const statsQ = useQuery({ queryKey: ['messaging-stats'], queryFn: () => request('/api/business-os/messaging-stats'), enabled: ready, staleTime: 5 * 60_000 });
  const cfg = configQ.data || {};
  const refreshConfig = () => qc.invalidateQueries({ queryKey: ['messaging-config'] });

  const [wa, setWa] = useState({ number: '', key: '' });
  const [sms, setSms] = useState({ sender: '', key: '' });
  const [test, setTest] = useState({ number: '', channel: 'whatsapp' });
  useEffect(() => {
    if (configQ.data) {
      setWa((w) => ({ ...w, number: configQ.data.waPhoneNumber || w.number }));
      setSms((s) => ({ ...s, sender: configQ.data.smsSenderId || s.sender }));
      setTest((t) => ({ ...t, channel: configQ.data.waConnected ? 'whatsapp' : 'sms' }));
    }
  }, [configQ.data]);

  const connectWa = useMutation({
    mutationFn: () => post('/api/business-os/messaging-config/whatsapp', { action: 'connect', phoneNumber: wa.number, apiKey: wa.key }),
    onSuccess: () => { toast.go('WhatsApp Business connected'); setWa((w) => ({ ...w, key: '' })); refreshConfig(); },
    onError: (e) => toast.stop(plainError(e, 'WhatsApp could not be connected.')),
  });
  const disconnectWa = useMutation({
    mutationFn: () => post('/api/business-os/messaging-config/whatsapp', { action: 'disconnect' }),
    onSuccess: () => { toast.go('WhatsApp disconnected'); refreshConfig(); },
    onError: (e) => toast.stop(plainError(e, 'WhatsApp could not be disconnected.')),
  });
  const connectSms = useMutation({
    mutationFn: () => post('/api/business-os/messaging-config/sms', { action: 'connect', apiKey: sms.key, senderId: sms.sender, provider: 'africas_talking' }),
    onSuccess: () => { toast.go('SMS gateway connected'); setSms((s) => ({ ...s, key: '' })); refreshConfig(); },
    onError: (e) => toast.stop(plainError(e, 'The SMS gateway could not be connected.')),
  });
  const disconnectSms = useMutation({
    mutationFn: () => post('/api/business-os/messaging-config/sms', { action: 'disconnect' }),
    onSuccess: () => { toast.go('SMS gateway disconnected'); refreshConfig(); },
    onError: (e) => toast.stop(plainError(e, 'The SMS gateway could not be disconnected.')),
  });
  const sendTest = useMutation({
    mutationFn: () => post('/api/business-os/messaging-config/test', { phoneNumber: test.number, channel: test.channel }),
    onSuccess: () => { toast.go(`Test message sent to ${test.number}`); refreshConfig(); },
    onError: (e) => toast.stop(plainError(e, 'The test message could not be sent.')),
  });
  const saveRoute = useMutation({
    mutationFn: (patch) => request('/api/business-os/messaging-config/preferences', { method: 'PATCH', body: JSON.stringify({ preferences: patch }) }),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: ['messaging-routing'] });
      const before = qc.getQueryData(['messaging-routing']);
      qc.setQueryData(['messaging-routing'], (old) => ({ ...(old || {}), preferences: { ...(old?.preferences || {}), ...patch } }));
      return { before };
    },
    onError: (e, _patch, ctx) => { qc.setQueryData(['messaging-routing'], ctx?.before); toast.stop(plainError(e, 'The routing could not be saved.')); },
    onSuccess: () => toast.go('Routing saved'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['messaging-routing'] }),
  });

  const routes = routingQ.data?.preferences || {};
  const toggle = (type, channel) => {
    const current = { ...DEFAULT_ROUTE, ...(routes[type] || {}) };
    saveRoute.mutate({ [type]: { ...current, [channel]: !current[channel] } });
  };
  const loading = configQ.isLoading || !ready;
  // Whether each channel is connected is known only from an answer that
  // arrived. A failed read is not "Not connected", and Connect waits for it.
  const known = configQ.isSuccess && Boolean(configQ.data) && typeof configQ.data === 'object';
  const anyConnected = known && Boolean(cfg.waConnected || cfg.smsConnected);

  const channelCard = ({ icon: Icon, title, blurb, connected, children, onConnect, onDisconnect, busyConnect, busyDisconnect, canConnect }) => (
    <Card style={{ height: '100%' }}>
      <CardHead style={{ flexWrap: 'wrap', rowGap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 220px' }}>
          <span style={{ width: 36, height: 36, flex: 'none', borderRadius: 'var(--r2)', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}><Icon size={18} strokeWidth={1.75} /></span>
          <div style={{ minWidth: 0 }}><h2 className="i-h3">{title}</h2><p className="i-small" style={{ margin: '2px 0 0', fontWeight: 400 }}>{blurb}</p></div>
        </div>
        {loading ? <Skel w={90} h={24} />
          : !known ? <Tag tone="stop">Not known</Tag>
            : <Tag tone={connected ? 'go' : 'neutral'}>{connected ? 'Connected' : 'Not connected'}</Tag>}
      </CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 14 }}>
          {children}
          {!known && !loading && (
            <p className="i-small" style={{ margin: 0 }}>Whether {title} is connected could not be read, so it cannot be connected or disconnected until it is.</p>
          )}
          {connected
            ? <div><Button variant="danger" icon={XCircle} disabled={!known || !canManage || busyDisconnect} busy={busyDisconnect} onClick={() => { if (window.confirm(`Disconnect ${title}?`)) onDisconnect(); }}>Disconnect</Button></div>
            : <div><Button disabled={!known || !canManage || !canConnect || busyConnect} busy={busyConnect} onClick={onConnect}>Connect</Button></div>}
        </div>
      </CardBody>
    </Card>
  );

  // No gateway sends for a business's own number yet, and the server says so
  // (`open`). Until it does, no key is asked for and nothing is called sent; a
  // key given earlier can be taken away.
  if (known && cfg.open !== true) {
    const given = [
      cfg.waConnected && { id: 'wa', title: 'WhatsApp', stop: disconnectWa },
      cfg.smsConnected && { id: 'sms', title: 'SMS', stop: disconnectSms },
    ].filter(Boolean);
    return (
      <div style={PAGE_STYLE} data-testid="messaging-not-open">
        <PageHead title="Messaging" lede="Messages to customers from your own WhatsApp or SMS account are not open yet." />
        <Card>
          <CardBody>
            <div style={{ display: 'grid', gap: 14 }}>
              <p style={{ margin: 0 }}>Customers get every confirmation and update as a notice in Azaman, and you can write to them in Messages. Nothing is sent by WhatsApp or SMS from your account, and nothing is charged.</p>
              {given.map(({ id, title, stop }) => (
                <div key={id} style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>A {title} key from you is still stored. It is not used.</span>
                  <Button variant="danger" icon={XCircle} disabled={!canManage || stop.isPending} busy={stop.isPending} onClick={() => stop.mutate()}>Remove it</Button>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div style={PAGE_STYLE}>
      <PageHead title="Messaging" lede="Send confirmations and alerts to customers on WhatsApp and SMS, and choose which channel each message uses." />

      {!owner && ready && (
        <div className="i-banner i-banner--cool" role="status" data-testid="messaging-owner-note">
          <Info size={16} strokeWidth={1.75} />
          <div className="i-banner__body">The server reads the connection and the cost from the owner's own account. When you are not the owner they can show as not connected and zero even if they are not.</div>
        </div>
      )}
      {!canManage && ready && <p className="i-small" style={{ margin: 0 }}>Connecting, testing and routing need the settings.manage right.</p>}
      {configQ.isError && <Problem error={configQ.error} what="the messaging connections" right="settings.manage" onRetry={() => configQ.refetch()} testId="messaging-config-failed" />}

      <div className="i-grid-2" style={{ alignItems: 'stretch' }}>
        {channelCard({
          icon: Phone, title: 'WhatsApp Business', blurb: 'Booking confirmations, order alerts and broadcasts', connected: Boolean(cfg.waConnected),
          onConnect: () => connectWa.mutate(), onDisconnect: () => disconnectWa.mutate(), busyConnect: connectWa.isPending, busyDisconnect: disconnectWa.isPending,
          canConnect: Boolean(wa.number.trim() && wa.key.trim()),
          children: (
            <>
              <Input label="WhatsApp Business number" placeholder="+233 20 000 0000" value={wa.number} onChange={(e) => setWa((w) => ({ ...w, number: e.target.value }))} disabled={!canManage || cfg.waConnected} maxLength={20} />
              {!cfg.waConnected && <Secret label="API key or access token" value={wa.key} onChange={(e) => setWa((w) => ({ ...w, key: e.target.value }))} disabled={!canManage} />}
              <p className="i-small" style={{ margin: 0 }}>Needs a WhatsApp Business API account. WhatsApp charges per conversation; see your provider's prices.</p>
            </>
          ),
        })}
        {channelCard({
          icon: MessageSquare, title: 'SMS gateway', blurb: "For customers who are not on WhatsApp, sent through Africa's Talking", connected: Boolean(cfg.smsConnected),
          onConnect: () => connectSms.mutate(), onDisconnect: () => disconnectSms.mutate(), busyConnect: connectSms.isPending, busyDisconnect: disconnectSms.isPending,
          canConnect: Boolean(sms.sender.trim() && sms.key.trim()),
          children: (
            <>
              <Input label="Sender name" placeholder="AzamanBiz" value={sms.sender} onChange={(e) => setSms((s) => ({ ...s, sender: e.target.value }))} disabled={!canManage || cfg.smsConnected} maxLength={20} />
              {!cfg.smsConnected && <Secret label="API key" value={sms.key} onChange={(e) => setSms((s) => ({ ...s, key: e.target.value }))} disabled={!canManage} />}
            </>
          ),
        })}
      </div>

      {anyConnected && (
        <Card>
          <CardHead><div><h2 className="i-h3">Send a test message</h2><p className="i-small" style={{ margin: '2px 0 0', fontWeight: 400 }}>Checks that the connection works</p></div></CardHead>
          <CardBody>
            <div className="i-toolbar">
              <div style={{ flex: '0 1 180px', minWidth: 140 }}>
                <Select id="test-channel" label="Channel" value={test.channel} onChange={(e) => setTest((t) => ({ ...t, channel: e.target.value }))}>
                  {cfg.waConnected && <option value="whatsapp">WhatsApp</option>}
                  {cfg.smsConnected && <option value="sms">SMS</option>}
                </Select>
              </div>
              <div style={{ flex: '1 1 220px', minWidth: 0 }}><Input label="Phone number" placeholder="+233 20 000 0000" value={test.number} onChange={(e) => setTest((t) => ({ ...t, number: e.target.value }))} maxLength={20} /></div>
              <Button icon={Send} disabled={!canManage || !test.number.trim() || sendTest.isPending} busy={sendTest.isPending} onClick={() => sendTest.mutate()}>Send test</Button>
            </div>
          </CardBody>
        </Card>
      )}

      <section className="i-section">
        <div className="i-section__head"><div><h2 className="i-h2">This month</h2><p className="i-section__lede">What your messages cost, in cedis</p></div></div>
        {statsQ.isError ? <Card><Problem error={statsQ.error} what="this month's messaging cost" inline={false} onRetry={() => statsQ.refetch()} testId="messaging-stats-failed" /></Card> : (
          <div className="i-stat-row">
            <StatCard label="WhatsApp" loading={statsQ.isLoading || !ready} value={ghs(statsQ.data?.whatsapp)} />
            <StatCard label="SMS" loading={statsQ.isLoading || !ready} value={ghs(statsQ.data?.sms)} />
            <StatCard label="Messages sent" loading={statsQ.isLoading || !ready} value={count(statsQ.data?.messages)} hint={statsQ.data?.failed ? `${count(statsQ.data.failed)} failed` : undefined} />
          </div>
        )}
      </section>

      <Card>
        <CardHead><div><h2 className="i-h3">Which channel for which message</h2><p className="i-small" style={{ margin: '2px 0 0', fontWeight: 400 }}>Each change is saved as you make it</p></div></CardHead>
        {routingQ.isError ? <CardBody><Problem error={routingQ.error} what="the channel routing" onRetry={() => routingQ.refetch()} testId="messaging-routing-failed" /></CardBody>
          : routingQ.isLoading || !ready ? <CardBody><Skel h={280} /></CardBody> : (
            <div className="i-table-wrap">
              <table className="i-table" style={{ minWidth: 540 }}>
                <thead><tr><th>Message</th>{CHANNELS.map((c) => <th key={c.id} data-numeric>{c.label}</th>)}</tr></thead>
                <tbody>
                  {NOTIFY.map((n) => {
                    const route = { ...DEFAULT_ROUTE, ...(routes[n.id] || {}) };
                    return (
                      <tr key={n.id}>
                        <td style={{ paddingTop: 10, paddingBottom: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 14px/1.4 var(--font)', color: 'var(--text)' }}><n.icon size={16} strokeWidth={1.75} color="var(--text-3)" />{n.label}</div>
                          <div className="i-small" style={{ marginLeft: 24 }}>{n.desc}</div>
                        </td>
                        {CHANNELS.map((c) => (
                          <td key={c.id} data-numeric><Switch label={`${n.label}: ${c.label}`} checked={Boolean(route[c.id])} onChange={() => toggle(n.id, c.id)} disabled={c.id === 'app' || !canManage || saveRoute.isPending} /></td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  );
}

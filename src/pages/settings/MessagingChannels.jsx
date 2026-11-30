/**
 * Messaging: connect WhatsApp Business and an SMS gateway, send a test, see
 * this month's cost, and choose which channel each kind of message uses.
 *
 * The server (routes/businessOSRoutes.js):
 *   GET  /messaging-config              { waConnected, waPhoneNumber, smsConnected, smsSenderId, ... }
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
import { Bell, CalendarCheck, DollarSign, Eye, EyeOff, Info, MessageSquare, Phone, Send, ShoppingBag, Star, XCircle } from 'lucide-react';
import { request } from '@/lib/apiCore';
import { useAuth } from '@/lib/AuthContext';
import { Card, CardHead, CardBody, PageHead, StatCard, Button, Input, Tag, Switch, Skel } from '@/components/instrument';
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
        <input id={id} className="i-input" type={shown ? 'text' : 'password'} value={value} onChange={onChange} autoComplete="off" style={{ paddingRight: 36, fontFamily: 'var(--mono)' }} {...props} />
        <button type="button" aria-label={shown ? 'Hide' : 'Show'} onClick={() => setShown((s) => !s)}
          style={{ position: 'absolute', right: 8, top: '50%', translate: '0 -50%', border: 0, background: 'none', color: 'var(--text-3)', cursor: 'pointer' }}>
          {shown ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
    </div>
  );
}

export default function MessagingChannels() {
  const { bizProfile, user } = useAuth() || {};
  const { ready, may } = useMay();
  const qc = useQueryClient();
  const canManage = may('settings.manage');
  const owner = Boolean(bizProfile && user && bizProfile.userId === user.id);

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
    <Card>
      <CardHead>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 34, height: 34, borderRadius: 11, display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', color: 'var(--accent-ink)' }}><Icon size={17} /></span>
          <div><h2 className="i-h2">{title}</h2><p className="i-section__lede">{blurb}</p></div>
        </div>
        {loading ? <Skel w={90} h={22} />
          : !known ? <Tag tone="stop">Not known</Tag>
            : <Tag tone={connected ? 'go' : 'neutral'}>{connected ? 'Connected' : 'Not connected'}</Tag>}
      </CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 12 }}>
          {children}
          {!known && !loading && (
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-3)' }}>Whether {title} is connected could not be read, so it cannot be connected or disconnected until it is.</p>
          )}
          {connected
            ? <div><Button variant="outline" icon={XCircle} disabled={!known || !canManage || busyDisconnect} busy={busyDisconnect} onClick={() => { if (window.confirm(`Disconnect ${title}?`)) onDisconnect(); }}>Disconnect</Button></div>
            : <div><Button variant="primary" disabled={!known || !canManage || !canConnect || busyConnect} busy={busyConnect} onClick={onConnect}>Connect</Button></div>}
        </div>
      </CardBody>
    </Card>
  );

  return (
    <div style={PAGE_STYLE}>
      <PageHead title="Messaging" lede="Send confirmations and alerts to customers on WhatsApp and SMS, and choose which channel each message uses." />

      {!owner && ready && (
        <div className="i-failed i-failed--inline" role="status" data-testid="messaging-owner-note">
          <Info size={15} style={{ flex: 'none' }} />
          <span>The server reads the connection and the cost from the owner's own account. When you are not the owner they can show as not connected and zero even if they are not.</span>
        </div>
      )}
      {!canManage && ready && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>Connecting, testing and routing need the settings.manage right.</p>}
      {configQ.isError && <Problem error={configQ.error} what="the messaging connections" right="settings.manage" onRetry={() => configQ.refetch()} testId="messaging-config-failed" />}

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))' }}>
        {channelCard({
          icon: Phone, title: 'WhatsApp Business', blurb: 'Booking confirmations, order alerts and broadcasts', connected: Boolean(cfg.waConnected),
          onConnect: () => connectWa.mutate(), onDisconnect: () => disconnectWa.mutate(), busyConnect: connectWa.isPending, busyDisconnect: disconnectWa.isPending,
          canConnect: Boolean(wa.number.trim() && wa.key.trim()),
          children: (
            <>
              <Input label="WhatsApp Business number" placeholder="+233 20 000 0000" value={wa.number} onChange={(e) => setWa((w) => ({ ...w, number: e.target.value }))} disabled={!canManage || cfg.waConnected} maxLength={20} />
              {!cfg.waConnected && <Secret label="API key or access token" value={wa.key} onChange={(e) => setWa((w) => ({ ...w, key: e.target.value }))} disabled={!canManage} />}
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-3)' }}>Needs a WhatsApp Business API account. WhatsApp charges per conversation; see your provider's prices.</p>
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
          <CardHead><div><h2 className="i-h2">Send a test message</h2><p className="i-section__lede">Checks that the connection works</p></div></CardHead>
          <CardBody>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div className="i-field">
                <label className="i-label" htmlFor="test-channel">Channel</label>
                <select id="test-channel" className="i-input" value={test.channel} onChange={(e) => setTest((t) => ({ ...t, channel: e.target.value }))}>
                  {cfg.waConnected && <option value="whatsapp">WhatsApp</option>}
                  {cfg.smsConnected && <option value="sms">SMS</option>}
                </select>
              </div>
              <div style={{ flex: 1, minWidth: 200 }}><Input label="Phone number" placeholder="+233 20 000 0000" value={test.number} onChange={(e) => setTest((t) => ({ ...t, number: e.target.value }))} maxLength={20} /></div>
              <Button variant="primary" icon={Send} disabled={!canManage || !test.number.trim() || sendTest.isPending} busy={sendTest.isPending} onClick={() => sendTest.mutate()}>Send test</Button>
            </div>
          </CardBody>
        </Card>
      )}

      <section className="i-section">
        <div className="i-section__head"><div><h2 className="i-h2">This month</h2><p className="i-section__lede">What your messages cost, in cedis</p></div></div>
        {statsQ.isError ? <Card><Problem error={statsQ.error} what="this month's messaging cost" onRetry={() => statsQ.refetch()} testId="messaging-stats-failed" /></Card> : (
          <div className="i-stat-row">
            <StatCard label="WhatsApp" loading={statsQ.isLoading || !ready} value={ghs(statsQ.data?.whatsapp)} />
            <StatCard label="SMS" loading={statsQ.isLoading || !ready} value={ghs(statsQ.data?.sms)} />
            <StatCard label="Messages sent" loading={statsQ.isLoading || !ready} value={count(statsQ.data?.messages)} hint={statsQ.data?.failed ? `${count(statsQ.data.failed)} failed` : undefined} />
          </div>
        )}
      </section>

      <Card flush>
        <CardHead><div><h2 className="i-h2">Which channel for which message</h2><p className="i-section__lede">Each change is saved as you make it</p></div></CardHead>
        {routingQ.isError ? <div style={{ padding: 12 }}><Problem error={routingQ.error} what="the channel routing" onRetry={() => routingQ.refetch()} testId="messaging-routing-failed" /></div>
          : routingQ.isLoading || !ready ? <CardBody><Skel h={140} /></CardBody> : (
            <table className="i-table">
              <thead><tr><th>Message</th>{CHANNELS.map((c) => <th key={c.id} data-numeric>{c.label}</th>)}</tr></thead>
              <tbody>
                {NOTIFY.map((n) => {
                  const route = { ...DEFAULT_ROUTE, ...(routes[n.id] || {}) };
                  return (
                    <tr key={n.id}>
                      <td><div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}><n.icon size={14} color="var(--accent-ink)" />{n.label}</div><div style={{ fontSize: 12, color: 'var(--text-3)', marginLeft: 22 }}>{n.desc}</div></td>
                      {CHANNELS.map((c) => (
                        <td key={c.id} data-numeric><Switch checked={Boolean(route[c.id])} onChange={() => toggle(n.id, c.id)} disabled={c.id === 'app' || !canManage || saveRoute.isPending} /></td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </Card>
    </div>
  );
}

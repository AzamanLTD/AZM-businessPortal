// src/pages/ResetPassword.jsx
// A new password for someone who forgot theirs: ask for a link or a code, then
// give it back with the new password. Open to everyone, signed in or not; it
// signs nobody in.
//
// The link's secret is after the # of the address, where no server sees it, and
// is taken out of the address as soon as the page has read it.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { AlertCircle } from '@/components/icons';
import { Button, Card, CardBody, Failed, Input, Skel } from '@/components/instrument';
import { askForReset, confirmReset, resetOptions, SUPPORT, tokenIn } from '@/lib/passwordReset';

const MIN = 8;
// The server wants the authenticator too; the same proof is sent again with it.
const ASKS_CODE = new Set(['RESET_TOTP_REQUIRED', 'RESET_TOTP_DENIED']);

const Support = () => <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>;
const SIGN_IN = { display: 'grid', placeItems: 'center', minHeight: 44, marginTop: 12 };

function Problem({ children }) {
  if (!children) return null;
  return (
    <div className="i-banner i-banner--stop" role="alert">
      <AlertCircle size={16} strokeWidth={1.75} />
      <div className="i-banner__body">{children}</div>
    </div>
  );
}

function Ask({ options, onSent }) {
  const [channel, setChannel] = useState(options.email ? 'email' : 'text');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const byEmail = channel === 'email';

  const send = async (e) => {
    e.preventDefault();
    setError('');
    if (!to.trim()) { setError(byEmail ? 'Enter your email address.' : 'Enter your phone number.'); return; }
    setBusy(true);
    try {
      const answer = await askForReset(byEmail ? { channel, email: to.trim() } : { channel, phoneNumber: to.trim() });
      onSent({ channel, message: answer.message, requestId: answer.requestId });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={send} style={{ display: 'grid', gap: 16 }}>
      {byEmail
        ? <Input key="email" label="Email address" type="email" autoComplete="email" value={to} onChange={(e) => setTo(e.target.value)} />
        : <Input key="text" label="Phone number" type="tel" autoComplete="tel" hint="The number you confirmed in the Azaman app" value={to} onChange={(e) => setTo(e.target.value)} />}
      <Problem>{error}</Problem>
      <Button type="submit" variant="primary" busy={busy} style={{ width: '100%', minHeight: 44 }}>
        {byEmail ? 'Email me a link' : 'Text me a code'}
      </Button>
      {options.email && options.text && (
        <Button type="button" variant="ghost" disabled={busy} style={{ minHeight: 44 }} onClick={() => { setChannel(byEmail ? 'text' : 'email'); setTo(''); setError(''); }}>
          {byEmail ? 'Use my phone number instead' : 'Use my email instead'}
        </Button>
      )}
    </form>
  );
}

/** `proof` is { token } from a link or { requestId } of a texted code. */
function Choose({ proof, onDone, onAgain }) {
  const texted = !proof.token;
  const [form, setForm] = useState({ code: '', password: '', again: '', totp: '' });
  const [asksCode, setAsksCode] = useState(false);
  const [ended, setEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (texted && !form.code.trim()) { setError('Enter the code we texted you.'); return; }
    if (form.password.length < MIN) { setError(`Use at least ${MIN} characters.`); return; }
    if (form.password !== form.again) { setError('The two passwords are not the same.'); return; }
    if (asksCode && !form.totp.trim()) { setError('Enter your authenticator code.'); return; }
    setBusy(true);
    try {
      await confirmReset({
        ...proof,
        ...(texted && { code: form.code.trim() }),
        newPassword: form.password,
        ...(asksCode && { totpToken: form.totp.trim() }),
      });
      onDone();
    } catch (err) {
      setBusy(false);
      if (ASKS_CODE.has(err.code)) {
        setAsksCode(true);
        setForm((now) => ({ ...now, totp: '' }));
        // Being asked the first time is not an error.
        if (err.code === 'RESET_TOTP_REQUIRED') return;
      } else if (err.code === 'RESET_INVALID') {
        // A mistyped code can be typed again; a link that is over cannot.
        setEnded(!texted);
      }
      setError(err.message);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'grid', gap: 16 }}>
      {!ended && (<>
        {texted && <Input label="Code from the text" inputMode="numeric" autoComplete="one-time-code" {...field('code')} />}
        <Input label="New password" type="password" autoComplete="new-password" hint={`At least ${MIN} characters`} {...field('password')} />
        <Input label="New password again" type="password" autoComplete="new-password" {...field('again')} />
        {asksCode && (
          <Input label="Authenticator code" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false}
            hint="From your authenticator app, or one of your backup codes" {...field('totp')} />
        )}
      </>)}
      <Problem>{error}</Problem>
      {!ended && <Button type="submit" variant="primary" busy={busy} style={{ width: '100%', minHeight: 44 }}>{busy ? 'Saving' : 'Save new password'}</Button>}
      <Button type="button" variant="ghost" disabled={busy} onClick={onAgain} style={{ minHeight: 44 }}>{texted ? 'Ask for a new code' : 'Ask for a new link'}</Button>
    </form>
  );
}

export default function ResetPassword() {
  const [token, setToken] = useState(() => tokenIn(window.location.hash));
  const [sent, setSent] = useState(null);
  const [done, setDone] = useState(false);
  const choosing = token || sent?.channel === 'text';
  const options = useQuery({ queryKey: ['password-reset-options'], queryFn: resetOptions, enabled: !choosing && !sent, retry: false });

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);

  const again = () => { setToken(null); setSent(null); };
  const none = options.data && !options.data.email && !options.data.text;

  let words = 'We send you a link or a code, and you choose a new password.';
  let body;
  if (done) {
    words = 'Your password is changed and every device is signed out. Sign in with the new one.';
    body = null;
  } else if (choosing) {
    words = sent?.message || 'Choose a new password for your Azaman account. Every device will be signed out.';
    body = <Choose key={token || sent.requestId} proof={token ? { token } : { requestId: sent.requestId }} onDone={() => setDone(true)} onAgain={again} />;
  } else if (sent) {
    words = sent.message;
    body = <Button type="button" variant="ghost" onClick={again} style={{ width: '100%', minHeight: 44 }}>Nothing came? Ask again</Button>;
  } else if (options.isError) {
    body = <Failed inline testId="reset-failed" title="This page could not be loaded just now." onRetry={() => options.refetch()} />;
  } else if (!options.data) {
    body = <Skel h={120} />;
  } else if (none) {
    words = 'We cannot send a reset link or a code yet.';
    body = <p className="i-text" style={{ margin: 0 }}>Write to <Support /> from the email of your account and we will help you.</p>;
  } else {
    body = <Ask options={options.data} onSent={setSent} />;
  }

  return (
    <main className="min-h-screen flex items-center justify-center" style={{ background: 'var(--bg)', padding: 24 }}>
      <div className="w-full" style={{ maxWidth: 400 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
          <img src="/azaman-logo.png" alt="Azaman" style={{ width: 36, height: 36, borderRadius: 'var(--r2)', objectFit: 'contain' }} />
          <p style={{ margin: 0, font: '600 15px/1.3 var(--font)', color: 'var(--text)' }}>Azaman <span className="i-small">Business portal</span></p>
        </div>
        <Card>
          <CardBody>
            <h1 style={{ margin: '0 0 6px', font: '600 22px/1.25 var(--font)', letterSpacing: '-0.015em', color: 'var(--text)' }}>{done ? 'Password changed' : 'Reset your password'}</h1>
            <p className="i-muted" role="status" style={{ margin: '0 0 24px' }}>{words}</p>
            {body}
            {/* A full load: whatever this browser held of the old session is gone. */}
            <a href="/login" className={done ? 'i-btn i-btn--primary' : 'i-small'} style={SIGN_IN}>{done ? 'Sign in' : 'Back to sign in'}</a>
          </CardBody>
        </Card>
        {!done && !none && (
          <p className="i-small" style={{ margin: '20px 0 0', textAlign: 'center' }}>
            Joined with Google or Apple? You have no password to reset: use that button to sign in. For help write to <Support />.
          </p>
        )}
      </div>
    </main>
  );
}

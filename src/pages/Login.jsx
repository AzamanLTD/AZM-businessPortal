import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { Eye, EyeOff, AlertCircle, Check } from '@/components/icons';
import { Button, Card, CardBody, Input } from '@/components/instrument';
import ProviderButtons from '@/components/ProviderButtons';
import { askProvider, offeredProviders, providerName } from '@/lib/providerSignIn';

// What the portal is for, said on the brand panel.
const POINTS = [
  ['Your shop', 'Products, menus, prices and photos'],
  ['Your orders', 'What came in and where each one stands'],
  ['Your team and books', 'Staff, shifts and your figures, in cedis'],
];

const SUPPORT = 'support@azaman.me';

// The server knows the identity but wants more before it opens the account:
// the password, the authenticator code, or both (POST /api/auth/business-session/sso).
// A sign-in with email and password can be asked for the code the same way.
const ASKS = {
  SSO_LINK_REQUIRED: { password: true },
  SSO_LINK_AND_TOTP_REQUIRED: { password: true, totp: true },
  SSO_TOTP_REQUIRED: { totp: true },
};
const WHY = {
  SSO_LINK_REQUIRED: 'This email already has a password. Enter it once to connect the two.',
  SSO_LINK_AND_TOTP_REQUIRED: 'This email already has a password and an authenticator. Enter both once to connect them.',
  SSO_TOTP_REQUIRED: 'Enter the code from your authenticator app.',
};
// A wrong password or code: the same questions stay open.
const WRONG = new Set(['SSO_LINK_DENIED', 'SSO_TOTP_DENIED']);

function refusal(err, provider) {
  const name = providerName(provider);
  if (err.code === 'SSO_NO_ACCOUNT') return `No Azaman account uses this ${name} sign-in. Create your account in the Azaman app first.`;
  if (err.statusCode === 404) return `${name} sign-in is not ready yet. Use your email and password.`;
  return err.message || `${name} sign-in did not finish. Try again.`;
}

function Brand({ small = false }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <img src="/azaman-logo.png" alt="Azaman" style={{ width: small ? 36 : 40, height: small ? 36 : 40, borderRadius: 'var(--r2)', objectFit: 'contain' }} />
      <div>
        <p style={{ margin: 0, font: '600 15px/1.3 var(--font)', color: 'var(--text)' }}>Azaman</p>
        <p className="i-small" style={{ margin: 0 }}>Business portal</p>
      </div>
    </div>
  );
}

export default function Login() {
  const navigate = useNavigate();
  const { login, loginWithProvider } = useAuth();
  const passwordId = useId();

  const [email, setEmail]     = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw]   = useState(false);
  const [error, setError]     = useState('');
  const [forgot, setForgot]   = useState(false);
  const [provider, setProvider] = useState(null); // the one being asked now, or 'email'
  const [step, setStep]       = useState(null);   // the attempt and the server's `code`: more proof wanted
  const [proof, setProof]     = useState({ password: '', totp: '' });
  const offered = offeredProviders();
  const asks = step ? ASKS[step.code] : null;

  const enterWith = async (attempt, more = {}) => {
    const byEmail = attempt.provider === 'email';
    setProvider(attempt.provider);
    try {
      if (byEmail) await login(attempt.email, attempt.password, ...(more.totpToken ? [more.totpToken] : []));
      else await loginWithProvider({ provider: attempt.provider, idToken: attempt.idToken, ...more });
      navigate('/');
    } catch (err) {
      if (ASKS[err.code]) {
        setStep({ ...attempt, code: err.code });
      } else {
        // Anything but a wrong answer ends this attempt; the person starts again.
        if (!WRONG.has(err.code)) setStep(null);
        setError(byEmail ? err.message || 'Login failed. Please check your credentials.' : refusal(err, attempt.provider));
      }
    } finally {
      setProof({ password: '', totp: '' });
      setProvider(null);
    }
  };

  const pick = async (name) => {
    setError('');
    setProvider(name);
    let idToken = null;
    try {
      idToken = await askProvider(name);
    } catch (err) {
      setError(err.message);
    }
    if (!idToken) { setProvider(null); return; }
    await enterWith({ provider: name, idToken });
  };

  const sendProof = (e) => {
    e.preventDefault();
    setError('');
    if ((asks.password && !proof.password) || (asks.totp && !proof.totp.trim())) { setError('Fill in what is asked to go on.'); return; }
    enterWith(step, {
      ...(asks.password && { password: proof.password }),
      ...(asks.totp && { totpToken: proof.totp.trim() }),
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!email || !password) { setError('Please enter your email and password.'); return; }
    await enterWith({ provider: 'email', email, password });
  };

  const problem = error && (
    <div className="i-banner i-banner--stop" role="alert">
      <AlertCircle size={16} strokeWidth={1.75} />
      <div className="i-banner__body">{error}</div>
    </div>
  );

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--bg)' }}>

      {/* Left panel: the brand */}
      <div className="hidden lg:flex flex-col justify-between w-[420px] flex-shrink-0"
        style={{ padding: 40, borderRight: '1px solid var(--line)', background: 'var(--surface-sunk)' }}>

        <div>
          <div style={{ marginBottom: 48 }}><Brand /></div>
          <h1 style={{ margin: '0 0 12px', font: '600 30px/1.2 var(--font)', letterSpacing: '-0.022em', color: 'var(--text)' }}>
            Manage your business with ease
          </h1>
          <p className="i-muted" style={{ margin: 0 }}>
            Your products, orders, team and books in one place, in cedis.
          </p>
        </div>

        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 16 }}>
          {POINTS.map(([title, desc]) => (
            <li key={title} style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <span style={{ width: 28, height: 28, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 'var(--r2)', background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--text-2)' }}>
                <Check size={16} strokeWidth={1.75} />
              </span>
              <div>
                <p style={{ margin: 0, font: '500 14px/1.4 var(--font)', color: 'var(--text)' }}>{title}</p>
                <p className="i-small" style={{ margin: 0 }}>{desc}</p>
              </div>
            </li>
          ))}
        </ul>

        <p className="i-small" style={{ margin: 0 }}>© 2026 Azaman. All rights reserved.</p>
      </div>

      {/* Right panel: the form, on a card */}
      <div className="flex-1 flex items-center justify-center" style={{ padding: 24 }}>
        <div className="w-full" style={{ maxWidth: 400 }}>
          {/* The brand, on a screen too narrow for its panel */}
          <div className="lg:hidden" style={{ marginBottom: 24 }}><Brand small /></div>

          <Card>
            <CardBody>
              <h2 style={{ margin: '0 0 6px', font: '600 22px/1.25 var(--font)', letterSpacing: '-0.015em', color: 'var(--text)' }}>Welcome back</h2>
              <p className="i-muted" style={{ margin: '0 0 24px' }}>{step ? WHY[step.code] : 'Sign in to your business account'}</p>

              {step ? (
                <form onSubmit={sendProof} style={{ display: 'grid', gap: 16 }}>
                  {asks.password && (
                    <Input label="Azaman password" type="password" autoComplete="current-password"
                      value={proof.password} onChange={e => setProof({ ...proof, password: e.target.value })} />
                  )}
                  {asks.totp && (
                    <Input label="Authenticator code" inputMode="numeric" autoComplete="one-time-code"
                      value={proof.totp} onChange={e => setProof({ ...proof, totp: e.target.value })} />
                  )}
                  {problem}
                  <Button type="submit" variant="primary" busy={Boolean(provider)} style={{ width: '100%' }}>
                    {provider ? 'Signing in' : 'Continue'}
                  </Button>
                  <Button type="button" variant="ghost" disabled={Boolean(provider)} onClick={() => { setStep(null); setError(''); }}>Back</Button>
                </form>
              ) : (<>
              {offered.length > 0 && (
                <div style={{ display: 'grid', gap: 10, marginBottom: 20 }}>
                  <ProviderButtons busy={provider} onPick={pick} />
                  <p className="i-small" style={{ margin: '6px 0 0', textAlign: 'center' }}>or with your email</p>
                </div>
              )}
              <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 16 }}>
                <Input
                  label="Email address"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  autoComplete="email"
                />

                <div className="i-field">
                  <label className="i-label" htmlFor={passwordId}>Password</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id={passwordId}
                      type={showPw ? 'text' : 'password'}
                      placeholder="••••••••"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      autoComplete="current-password"
                      className="i-input"
                      style={{ paddingRight: 44 }}
                    />
                    <Button
                      type="button" variant="ghost" size="sm" iconOnly icon={showPw ? EyeOff : Eye}
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPw(!showPw)}
                      style={{ position: 'absolute', right: 4, top: '50%', translate: '0 -50%' }}
                    />
                  </div>
                </div>

                {problem}

                <Button type="submit" variant="primary" busy={provider === 'email'} disabled={Boolean(provider)} style={{ width: '100%', marginTop: 4 }}>
                  {provider === 'email' ? 'Signing in' : 'Sign in'}
                </Button>
              </form>

              <Button type="button" variant="ghost" size="sm" aria-expanded={forgot} onClick={() => setForgot(!forgot)} style={{ width: '100%', marginTop: 12 }}>
                Forgot your password?
              </Button>
              {forgot && (
                <p className="i-small" style={{ margin: '8px 0 0' }}>
                  {offered.length > 0 && `If you joined with ${offered.map(providerName).join(' or ')}, use that button above. You can set a password afterwards in Settings. `}
                  We cannot send a reset link by email yet. Write to <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a> for help.
                </p>
              )}
              </>)}
            </CardBody>
          </Card>

          <p className="i-small" style={{ margin: '20px 0 0', textAlign: 'center' }}>
            New here? Create your account in the Azaman app, then sign in with the same details. Staff: your employer adds you by your Azaman username.
          </p>
        </div>
      </div>
    </div>
  );
}

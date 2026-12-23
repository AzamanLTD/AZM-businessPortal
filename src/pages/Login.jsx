import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { Eye, EyeOff, AlertCircle, Check } from '@/components/icons';
import { Button, Card, CardBody, Input } from '@/components/instrument';

// What the portal is for, said on the brand panel.
const POINTS = [
  ['Secure escrow payments', 'Every order is protected by smart escrow'],
  ['Real-time order tracking', 'Know exactly where every order stands'],
  ['Instant notifications', 'Get alerted the moment a customer pays'],
];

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
  const { login } = useAuth();
  const passwordId = useId();

  const [email, setEmail]     = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw]   = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!email || !password) { setError('Please enter your email and password.'); return; }
    setLoading(true);
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      setError(err.message || 'Login failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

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
            List products, receive payments, track orders, and grow your business on Ghana's most trusted P2P platform.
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
              <p className="i-muted" style={{ margin: '0 0 24px' }}>Sign in to your business account</p>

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

                {error && (
                  <div className="i-banner i-banner--stop">
                    <AlertCircle size={16} strokeWidth={1.75} />
                    <div className="i-banner__body">{error}</div>
                  </div>
                )}

                <Button type="submit" variant="primary" busy={loading} style={{ width: '100%', marginTop: 4 }}>
                  {loading ? 'Signing in' : 'Sign in'}
                </Button>
              </form>
            </CardBody>
          </Card>

          <p className="i-small" style={{ margin: '20px 0 0', textAlign: 'center' }}>
            Need access? Contact your Azaman account manager.
          </p>
        </div>
      </div>
    </div>
  );
}

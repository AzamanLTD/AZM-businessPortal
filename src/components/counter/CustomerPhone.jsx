import { useRef, useState } from 'react';
import { Avatar, Button } from '@/components/instrument';
import { Smartphone, X } from '@/components/icons';

const line = { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 };
const words = { flex: 1, minWidth: 0, display: 'grid', gap: 1 };

/** Why nobody is on the basket any more. The sale goes on either way. */
function leftWords({ by, name, asked }) {
  if (asked) return by === 'TIME' ? 'They did not answer. Ask them to show their shopping code.' : 'They said this basket is not theirs.';
  if (by === 'CUSTOMER') return `${name || 'The customer'} took this basket off their phone. Carry on as usual.`;
  return `${name || 'The customer'} no longer sees this basket. Ask them to show a new code.`;
}

/**
 * The customer's own phone, on the till's cart: a code to connect it, then who
 * is watching. A first name and a picture is all a shop ever sees of them.
 */
export default function CustomerPhone({ live }) {
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [refusal, setRefusal] = useState(null);
  const field = useRef(null);
  const { basket, behind, left, connecting } = live;

  if (basket) {
    const waiting = basket.status === 'ASKING';
    const name = basket.customer?.name || 'The customer';
    return (
      <div style={line} data-testid="customer-phone" data-status={basket.status}>
        {waiting
          ? <Smartphone size={18} strokeWidth={1.75} style={{ flex: 'none', color: 'var(--text-2)' }} />
          : <Avatar name={name} src={basket.customer?.pictureUrl} size={32} squircle />}
        <div style={words} role="status" aria-live="polite">
          <span className="i-strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{waiting ? 'Asking their phone' : name}</span>
          <span className="i-small">
            {waiting ? 'They say yes on it.' : behind ? 'The last change has not reached their phone yet.' : 'Sees this on their phone'}
          </span>
        </div>
        <Button variant="ghost" size="sm" onClick={live.letGo}>{waiting ? 'Cancel' : 'Let go'}</Button>
      </div>
    );
  }

  const connect = async (e) => {
    e.preventDefault();
    if (!code.trim() || connecting) return;
    const why = await live.connect(code);
    if (why) { setRefusal(why); field.current?.select(); return; }
    setAsking(false); setCode(''); setRefusal(null);
  };
  const shut = () => { setAsking(false); setCode(''); setRefusal(null); };

  return (
    <div style={{ display: 'grid', gap: 8 }} data-testid="customer-phone">
      {left && (
        <div style={line} role="status">
          <span className="i-small" style={{ flex: 1, minWidth: 0 }}>{leftWords(left)}</span>
          <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close this message" onClick={live.seen} />
        </div>
      )}
      {asking ? (
        <form onSubmit={connect} className="i-field">
          <label className="i-label" htmlFor="pos-customer-code">Customer's code</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input id="pos-customer-code" ref={field} className="i-input i-num" autoFocus autoComplete="off" spellCheck={false}
              value={code} onChange={(e) => { setCode(e.target.value); setRefusal(null); }}
              onKeyDown={(e) => { if (e.key === 'Escape') shut(); }}
              aria-invalid={refusal ? true : undefined} aria-describedby="pos-customer-code-help" style={{ flex: 1, minWidth: 0 }} />
            <Button type="submit" variant="primary" busy={connecting} disabled={!code.trim()}>Connect</Button>
            <Button variant="ghost" iconOnly icon={X} aria-label="Go on without the customer's phone" onClick={shut} />
          </div>
          <p id="pos-customer-code-help" role={refusal ? 'alert' : undefined} className="i-small" style={{ margin: 0, color: refusal ? 'var(--stop)' : undefined }}>
            {refusal || 'Scan the shopping code in their Azaman app, or type its six digits.'}
          </p>
        </form>
      ) : (
        <Button size="sm" icon={Smartphone} onClick={() => setAsking(true)} style={{ justifySelf: 'start' }}>Show it on their phone</Button>
      )}
    </div>
  );
}

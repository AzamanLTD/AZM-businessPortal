import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Button } from '@/components/instrument';
import { Smartphone, X } from '@/components/icons';
import { useAuth } from '@/lib/AuthContext';
import { isPresenceCode, presenceBranches } from '@/lib/tillLive';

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
export default function CustomerPhone({ live, outletId }) {
  const { bizProfile, user, isOwner } = useAuth();
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [branchId, setBranchId] = useState('');
  const [refusal, setRefusal] = useState(null);
  const field = useRef(null);
  const { basket, behind, left, connecting, letGo } = live;
  const nearby = isPresenceCode(code.trim());
  const branches = useQuery({
    queryKey: ['pos-presence-branches', bizProfile?.id, user?.id, isOwner],
    queryFn: () => presenceBranches(bizProfile.id, user.id, isOwner),
    enabled: Boolean((nearby || basket?.branch) && bizProfile?.id && user?.id),
    staleTime: 0,
    retry: false,
  });
  const options = branches.isError ? [] : (branches.data?.options ?? []).filter(b => !outletId || b.id === outletId);
  const selected = outletId || basket?.branch?.id || branchId;
  const branch = selected ? options.find((b) => b.id === selected) : branches.data?.sole ? options[0] : null;
  const checking = branches.isFetching;
  const canConnect = !connecting && !!code.trim() && (!nearby || (!checking && !!branch));

  // A refreshed list must never silently move a pending or live request.
  useEffect(() => {
    if ((basket?.branch || (connecting && nearby)) && !checking && !branch) letGo();
  }, [basket?.branch, connecting, nearby, checking, branch, letGo]);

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
            {basket.branch && <>{basket.branch.label} · </>}
            {waiting ? 'They say yes on it.' : behind ? 'The last change has not reached their phone yet.' : 'Sees this on their phone'}
          </span>
        </div>
        <Button variant="ghost" size="sm" onClick={live.letGo}>{waiting ? 'Cancel' : 'Let go'}</Button>
      </div>
    );
  }

  const connect = async (e) => {
    e.preventDefault();
    if (!canConnect) return;
    if (nearby) setBranchId(branch.id);
    const why = await live.connect(code, nearby ? branch : null);
    if (why === undefined) return;
    if (why) { setRefusal(why); field.current?.select(); return; }
    shut();
  };
  const shut = () => {
    live.cancelConnect();
    setAsking(false); setCode(''); setBranchId(''); setRefusal(null);
  };
  const help = !nearby ? 'With Nearby on, type the last four digits of their Azaman ID. Or enter the full ID, scan their shopping code or type its six digits.'
    : checking ? 'Checking branches…'
    : !options.length ? 'No branch confirmed. Ask for their shopping code instead.'
    : !branch ? 'Choose the branch for this sale. They approve on their phone.'
    : 'They approve on their phone. You can still charge without waiting.';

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
              value={code} readOnly={connecting} onChange={(e) => { setCode(e.target.value); setRefusal(null); }}
              onKeyDown={(e) => { if (e.key === 'Escape') shut(); }}
              aria-invalid={refusal ? true : undefined} aria-describedby="pos-customer-code-help" style={{ flex: 1, minWidth: 0 }} />
            <Button type="submit" variant="primary" busy={connecting} disabled={!canConnect}>Connect</Button>
            <Button type="button" variant="ghost" iconOnly icon={X} aria-label="Go on without the customer's phone" onClick={shut} />
          </div>
          {nearby && !outletId && options.length > 0 && (
            <select className="i-input" aria-label="Branch for this sale" style={{ minHeight: 48 }}
              value={branch?.id ?? ''} disabled={checking || connecting || (branches.data.sole && !!branch)}
              onChange={(e) => { setBranchId(e.target.value); setRefusal(null); }}>
              <option value="">Choose your branch</option>
              {options.map((b) => <option key={b.id} value={b.id}>{b.label}{b.address ? ' · ' + b.address : ''}</option>)}
            </select>
          )}
          <p id="pos-customer-code-help" role={refusal ? 'alert' : undefined} className="i-small" style={{ margin: 0, color: refusal ? 'var(--stop)' : undefined }}>
            {refusal || help}
          </p>
        </form>
      ) : (
        <Button size="sm" icon={Smartphone} onClick={() => setAsking(true)} style={{ justifySelf: 'start' }}>Show it on their phone</Button>
      )}
    </div>
  );
}

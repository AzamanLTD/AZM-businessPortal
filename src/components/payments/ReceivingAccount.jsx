// Where customers pay the business directly: what is saved, a new number with
// the name on it looked up, and proof that it is the owner who changes it.
// Nobody types a name here. One that is not the business's is asked about,
// because customers read it before they pay.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { security } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { askProvider, offeredProviders } from '@/lib/providerSignIn';
import { NETWORKS, likelyNetwork, momoNumber, printed, readSaved, receivingAccount as api } from '@/lib/receivingAccount';
import ProviderButtons from '@/components/ProviderButtons';
import { Button, Card, CardBody, CardHead, Failed, Input, Select, Skel, Spinner, Tabs, Tag, toast } from '@/components/instrument';

const PAUSE = 500;
const GRID = { display: 'grid', gap: 14 };
const WIDE = { ...GRID, maxWidth: 440 };

function Account({ account, tone, state }) {
  return (
    <div style={{ display: 'grid', gap: 4, justifyItems: 'start' }}>
      <Tag tone={tone}>{state}</Tag>
      <div className="i-small">{account.provider || '—'}</div>
      <div style={{ font: '600 22px/1.2 var(--font)', fontVariantNumeric: 'tabular-nums' }}>{printed(account.accountNumber, account.channel)}</div>
      <div className="i-text">{account.accountName || 'Name not checked yet'}</div>
    </div>
  );
}

/** What the name means, in words. */
function Verdict({ checked, inUse }) {
  const { match, name, businessName, message, liveAtOnce } = checked;
  return (
    <div role="status" style={GRID}>
      {name && <div><div className="i-small">Name on the account</div><div style={{ font: '600 20px/1.3 var(--font)' }}>{name}</div></div>}
      {match === 'BUSINESS' && <p className="i-text" style={{ margin: 0 }}>The same name as your business.</p>}
      {match === 'OWNER' && <p className="i-text" style={{ margin: 0 }}>Your own name, as on your ID.</p>}
      {match === 'DIFFERENT' && (
        <div className="i-banner i-banner--hold"><div className="i-banner__body">
          <strong>This is not the name of your business.</strong> Customers of {businessName} will see {name} when they pay. Go on only if this is the right account.
        </div></div>
      )}
      {match === 'UNCHECKED' && <div className="i-banner i-banner--hold"><div className="i-banner__body">{message || 'The name was not checked. Azaman can check this number for you.'}</div></div>}
      <p className="i-small" style={{ margin: 0 }}>
        {liveAtOnce ? 'Customers see it as soon as you save it.'
          : inUse ? `Azaman checks it first. Customers keep paying ${printed(inUse.accountNumber, inUse.channel)} until then.`
            : 'Azaman checks it before customers see it.'}
      </p>
    </div>
  );
}

function NewAccount({ business, inUse, onUse, onCancel }) {
  const [channel, setChannel] = useState('MOMO');
  const [typed, setTyped] = useState('');
  const [picked, setPicked] = useState('');
  const [bank, setBank] = useState('');
  const banks = useQuery({ queryKey: ['receiving-banks'], queryFn: api.banks, enabled: channel === 'BANK', staleTime: 3600000 });

  const momo = channel === 'MOMO';
  const number = momo ? momoNumber(typed) : typed.replace(/\D/g, '');
  const network = picked || likelyNetwork(number || typed.replace(/\D/g, ''));
  const ready = momo ? Boolean(number && network) : Boolean(bank && number.length >= 6);
  const asked = ready ? (momo ? { channel, network, accountNumber: number } : { channel, bankCode: bank, accountNumber: number }) : null;
  const key = asked && JSON.stringify(asked);

  const check = useMutation({ mutationFn: (body) => api.check(business, JSON.parse(body)) });
  // Only an answer to what is typed now counts.
  const current = check.variables === key ? check : null;
  const checked = current?.data;
  const ask = useRef(check.mutate);
  ask.current = check.mutate;
  // A mobile number is complete at ten digits, so it is looked up by itself.
  useEffect(() => {
    if (!momo || !key) return undefined;
    const timer = setTimeout(() => ask.current(key), PAUSE);
    return () => clearTimeout(timer);
  }, [momo, key]);

  return (
    <form style={WIDE} onSubmit={(e) => { e.preventDefault(); if (key && !current?.isPending) check.mutate(key); }}>
      <Tabs label="Kind of account" value={channel} onValueChange={(v) => { setChannel(v); setTyped(''); }}
        options={[{ value: 'MOMO', label: 'Mobile money' }, { value: 'BANK', label: 'Bank' }]} />
      {momo ? <>
        <Input label="Mobile money number" inputMode="tel" autoComplete="tel" maxLength={16} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Select label="Network" value={network} onChange={(e) => setPicked(e.target.value)} options={[{ value: '', label: 'Select the network' }, ...NETWORKS]} />
      </> : banks.isLoading ? <Skel h={90} />
        : banks.isError ? <Failed inline title={banks.error?.message || 'The banks could not be loaded.'} onRetry={() => banks.refetch()} />
          : !banks.data?.on ? <p className="i-text" style={{ margin: 0 }}>Bank accounts cannot be added just now. Use a mobile money number.</p>
            : <>
              <Select label="Bank" value={bank} onChange={(e) => setBank(e.target.value)}
                options={[{ value: '', label: 'Select your bank' }, ...banks.data.banks.map((b) => ({ value: b.code, label: b.name }))]} />
              <Input label="Account number" inputMode="numeric" maxLength={24} value={typed} onChange={(e) => setTyped(e.target.value)} />
            </>}
      {current?.isPending && <p className="i-text" role="status" style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center' }}><Spinner size={16} /> Looking for the name</p>}
      {current?.isError && <p className="i-text" role="alert" style={{ margin: 0, color: 'var(--stop)' }}>{current.error.message}</p>}
      {checked && <Verdict checked={checked} inUse={inUse} />}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {checked
          ? <Button type="button" variant="primary" onClick={() => onUse({ ...checked, channel })}>{checked.name ? 'Use this account' : 'Send it to Azaman to check'}</Button>
          : (!momo || current?.isError) && <Button type="submit" variant="primary" disabled={!ready || current?.isPending}>Check the name</Button>}
        {checked?.reason === 'UNAVAILABLE' && <Button type="submit">Try the name again</Button>}
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** The Azaman PIN, or the password, or a fresh Google or Apple sign-in; and the authenticator when it is on. */
function Proof({ action, send, onAgain, onCancel }) {
  const [way, setWay] = useState('pin');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const methods = useQuery({ queryKey: ['sign-in-methods'], queryFn: security.signInMethods, enabled: way === 'account' });
  const byProvider = way === 'account' && methods.data?.hasPassword === false;
  const linked = ['google', 'apple'].filter((p) => methods.data?.[p]);

  const go = useMutation({
    mutationFn: async (provider) => {
      if (way === 'pin') return send({ pin: secret });
      if (!provider) return send({ password: secret, ...(needsCode && { totpToken: code.trim() }) });
      const ssoIdToken = await askProvider(provider);
      if (!ssoIdToken) return null; // they closed the window
      return send({ ssoProvider: provider, ssoIdToken, ...(needsCode && { totpToken: code.trim() }) });
    },
    onError: (e) => {
      if (e.code === 'CHECK_AGAIN' || e.code === 'DIFFERENT_NAME') { onAgain(e.message); return; }
      if (e.code === '2FA_REQUIRED') { setNeedsCode(true); return; }
      if (e.code === 'PIN_NOT_CONFIGURED') { setWay('account'); setSecret(''); }
      if (way === 'pin') setSecret('');
    },
  });
  const said = go.error?.code === '2FA_REQUIRED' ? null : go.error?.message;
  const swap = (next) => { setWay(next); setSecret(''); go.reset(); };

  return (
    <form style={WIDE} onSubmit={(e) => { e.preventDefault(); if (!byProvider) go.mutate(); }}>
      <p className="i-text" style={{ margin: 0 }}>Confirm it is you.</p>
      {way === 'pin'
        ? <Input key="pin" label="Azaman PIN" type="password" inputMode="numeric" autoComplete="off" maxLength={4} autoFocus value={secret} onChange={(e) => setSecret(e.target.value.replace(/\D/g, ''))} />
        : methods.isLoading ? <Skel h={60} />
          : !byProvider && <Input key="password" label="Password" type="password" autoComplete="current-password" autoFocus value={secret} onChange={(e) => setSecret(e.target.value)} />}
      {way === 'account' && needsCode && <Input label="Authenticator code" inputMode="numeric" autoComplete="one-time-code" maxLength={11} value={code} onChange={(e) => setCode(e.target.value)} />}
      {byProvider && (offeredProviders().some((p) => linked.includes(p))
        ? <ProviderButtons only={linked} busy={go.isPending ? go.variables : null} onPick={(p) => go.mutate(p)} />
        : <p className="i-text" style={{ margin: 0 }}>This page cannot confirm your sign-in yet. Set a PIN in the Azaman app, under Security, and use it here.</p>)}
      {said && <p className="i-text" role="alert" style={{ margin: 0, color: 'var(--stop)' }}>{said}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {!byProvider && <Button type="submit" variant="primary" busy={go.isPending} disabled={go.isPending || (way === 'pin' ? secret.length !== 4 : !secret) || (way === 'account' && needsCode && !code.trim())}>{action}</Button>}
        <Button type="button" onClick={() => swap(way === 'pin' ? 'account' : 'pin')} disabled={go.isPending}>{way === 'pin' ? 'No PIN? Another way' : 'Use my PIN'}</Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={go.isPending}>Cancel</Button>
      </div>
    </form>
  );
}

function Panel({ business }) {
  const qc = useQueryClient();
  const queryKey = ['receiving-account', business];
  const q = useQuery({ queryKey, queryFn: () => api.saved(business) });
  // null, { step: 'new' }, { step: 'proof', checked } or { step: 'remove' }
  const [at, setAt] = useState(null);
  const [again, setAgain] = useState('');
  if (q.isLoading) return <Skel h={120} />;
  if (q.isError) return <Failed inline title="Where you are paid could not be loaded just now." onRetry={() => q.refetch()} />;
  if (!q.data.owner) return <p className="i-text" style={{ margin: 0 }}>Only the owner can see and change where customers pay.</p>;

  const { inUse, waiting } = readSaved(q.data.account);
  const nothing = !inUse && !waiting;
  const step = at?.step || (nothing ? 'new' : 'saved');
  const back = () => { setAt(null); setAgain(''); };
  const done = async (words) => {
    await qc.invalidateQueries({ queryKey });
    back();
    toast.go(words);
  };

  if (step === 'proof') {
    return (
      <div style={GRID}>
        <Account account={{ provider: at.checked.provider, accountNumber: at.checked.accountNumber, accountName: at.checked.name, channel: at.checked.channel }}
          tone={at.checked.liveAtOnce ? 'go' : 'hold'} state={at.checked.liveAtOnce ? 'Ready to use' : 'Azaman will check it'} />
        <Proof action="Save" onCancel={back} onAgain={(why) => { setAgain(why); setAt({ step: 'new' }); }}
          send={async (proof) => {
            const saved = await api.save(business, at.checked, proof);
            await done(saved.approved ? 'Customers now see this account' : 'Sent to Azaman to check');
          }} />
      </div>
    );
  }
  if (step === 'remove') {
    return (
      <div style={GRID}>
        <p className="i-text" style={{ margin: 0 }}>Customers will no longer see where to pay you, and are told to pay at your business.</p>
        <Proof action="Remove the account" onCancel={back} onAgain={back}
          send={async (proof) => { await api.remove(business, proof); await done('The account was removed'); }} />
      </div>
    );
  }
  if (step === 'new') {
    return (
      <div style={GRID}>
        <p className="i-text" style={{ margin: 0 }}>Customers see this number and the name on it when they pay you directly.</p>
        {again && <div className="i-banner i-banner--hold" role="status"><div className="i-banner__body">{again}</div></div>}
        <NewAccount business={business} inUse={inUse} onUse={(checked) => setAt({ step: 'proof', checked })} onCancel={nothing ? null : back} />
      </div>
    );
  }
  return (
    <div style={{ ...GRID, gap: 20 }}>
      {inUse && <Account account={inUse} tone="go" state="Customers see this" />}
      {waiting && <Account account={waiting} tone="hold" state="Azaman is checking this" />}
      {waiting && !inUse && <p className="i-small" style={{ margin: 0 }}>Until then customers are told to pay at your business.</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Button variant="primary" onClick={() => setAt({ step: 'new' })}>Change the account</Button>
        <Button onClick={() => setAt({ step: 'remove' })}>Remove it</Button>
      </div>
    </div>
  );
}

export default function ReceivingAccount() {
  const { bizProfile } = useAuth() || {};
  if (!bizProfile?.id) return null;
  return (
    <Card>
      <CardHead><h2 className="i-h3">Where customers pay you</h2></CardHead>
      <CardBody><Panel key={bizProfile.id} business={bizProfile.id} /></CardBody>
    </Card>
  );
}

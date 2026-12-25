// src/pages/settings/SignIn.jsx
// Settings, Sign-in: how this person signs in, and a first password for one
// who joined with Google or Apple.
//
//   GET  /api/security/sign-in-methods  { email, hasPassword, google, apple, canSetPassword }
//   POST /api/security/set-password     { newPassword, provider, idToken }
//
// The server wants a fresh Google or Apple sign-in, not only this session, and
// signs every other device out. This page keeps the new session it answers.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { security } from '@/lib/api';
import { askProvider, offeredProviders, providerName } from '@/lib/providerSignIn';
import { Card, CardBody, CardHead, Failed, Input, Skel, Tag } from '@/components/instrument';
import BackupCodes from '@/components/BackupCodes';
import ProviderButtons from '@/components/ProviderButtons';
import { toast } from '@/lib/toast';

const KEY = ['sign-in-methods'];

function SetPassword({ methods }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const linked = ['google', 'apple'].filter((p) => methods[p]);
  const offered = offeredProviders().filter((p) => linked.includes(p));

  const save = useMutation({
    mutationFn: async (provider) => {
      const idToken = await askProvider(provider);
      if (!idToken) return null; // they closed the window
      return security.setPassword({ newPassword: password, provider, idToken });
    },
    onSuccess: (answer) => {
      if (!answer) return;
      toast.go('Password saved', { description: 'You can now sign in with your email and password. Your other devices were signed out.' });
      setPassword(''); setAgain('');
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => {
      toast.stop('The password was not saved', { description: e?.message });
      qc.invalidateQueries({ queryKey: KEY });
    },
  });
  const pick = (provider) => {
    if (password.length < 8) { toast.stop('Use at least 8 characters.'); return; }
    if (password !== again) { toast.stop('The two passwords are not the same.'); return; }
    save.mutate(provider);
  };

  if (offered.length === 0) {
    return <p className="i-text" style={{ margin: 0 }}>To set a password you confirm it is you with {linked.map(providerName).join(' or ')}, which this page cannot do yet.</p>;
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); pick(offered[0]); }} style={{ display: 'grid', gap: 14, maxWidth: 400 }}>
      <Input label="New password" type="password" autoComplete="new-password" hint="At least 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} />
      <Input label="New password again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      <p className="i-small" style={{ margin: 0 }}>Confirm it is you to save it. Your other devices will be signed out.</p>
      <ProviderButtons only={offered} busy={save.isPending ? save.variables : null} onPick={pick} />
    </form>
  );
}

export default function SignIn() {
  const q = useQuery({ queryKey: KEY, queryFn: security.signInMethods });
  const m = q.data;
  const ways = m ? [m.google && 'Google', m.apple && 'Apple', m.hasPassword && 'Email and password'].filter(Boolean) : [];
  return (
    <Card>
      <CardHead><h2 className="i-h3">How you sign in</h2></CardHead>
      <CardBody>
        {q.isLoading ? <Skel h={90} />
          : q.isError || typeof m?.hasPassword !== 'boolean' ? <Failed inline testId="sign-in-failed" title="How you sign in could not be loaded just now." onRetry={() => q.refetch()} />
            : (
              <div style={{ display: 'grid', gap: 18 }}>
                <div style={{ display: 'grid', gap: 8 }}>
                  <p className="i-text" style={{ margin: 0 }}>{m.email}</p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{ways.map((w) => <Tag key={w}>{w}</Tag>)}</div>
                </div>
                {m.hasPassword ? <p className="i-small" style={{ margin: 0 }}>Change your password in the Azaman app, under Security.</p>
                  : m.canSetPassword ? <SetPassword methods={m} />
                    : <p className="i-small" style={{ margin: 0 }}>Your account is protected by an authenticator code, so it keeps signing in with Google or Apple.</p>}
                <BackupCodes />
              </div>
            )}
      </CardBody>
    </Card>
  );
}

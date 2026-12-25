// Backup codes for the authenticator: how many are left, and a new set.
//
//   GET  /api/security/2fa/backup-codes   { authenticatorOn, left, total }
//   POST /api/security/2fa/backup-codes   { token } -> the ten codes, once
//
// The codes live only in this component while they are on screen. A server
// without the route shows nothing here.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { security } from '@/lib/api';
import { Copy, Download } from '@/components/icons';
import { Button, Failed, Input, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';

const KEY = ['backup-codes'];
const FEW = 3;
const fileText = (codes) => `Azaman backup codes\n\nEach code signs you in once when you do not have your authenticator.\nKeep them somewhere only you can reach.\n\n${codes.join('\n')}\n`;

function save(codes) {
  const url = URL.createObjectURL(new Blob([fileText(codes)], { type: 'text/plain' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'azaman-backup-codes.txt' });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** The codes, shown once. */
export function CodesOnce({ codes, onKept }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      toast.go('Backup codes copied');
    } catch {
      toast.stop('Your browser did not allow copying. Download them or write them down.');
    }
  };
  return (
    <div style={{ display: 'grid', gap: 14 }} data-testid="backup-codes-once">
      <p className="i-text" style={{ margin: 0 }}>Keep these somewhere safe. Each one signs you in once. They are not shown again.</p>
      <ul aria-label="Backup codes" style={{ listStyle: 'none', margin: 0, padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, borderRadius: 'var(--r2)', background: 'var(--surface-sunk)' }}>
        {codes.map((code) => <li key={code} style={{ font: '500 15px/1.6 var(--mono, ui-monospace, monospace)', color: 'var(--text)', userSelect: 'all' }}>{code}</li>)}
      </ul>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Button type="button" icon={Copy} onClick={copy} style={{ minHeight: 44 }}>Copy</Button>
        <Button type="button" icon={Download} onClick={() => save(codes)} style={{ minHeight: 44 }}>Download</Button>
        <Button type="button" variant="primary" onClick={onKept} style={{ minHeight: 44 }}>I have kept them</Button>
      </div>
    </div>
  );
}

export default function BackupCodes() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    // An older server has no such route: null, and nothing is offered.
    queryFn: () => security.backupCodes().catch((e) => { if (e.statusCode === 404) return null; throw e; }),
  });
  const [asking, setAsking] = useState(false);
  const [token, setToken] = useState('');
  const [codes, setCodes] = useState(null);
  const make = useMutation({
    mutationFn: () => security.makeBackupCodes(token.trim()),
    onSuccess: (answer) => { setCodes(answer.backupCodes); setAsking(false); setToken(''); qc.invalidateQueries({ queryKey: KEY }); },
    onError: () => setToken(''),
  });

  if (q.isLoading) return <Skel h={60} />;
  if (q.isError) return <Failed inline testId="backup-codes-failed" title="Your backup codes could not be loaded just now." onRetry={() => q.refetch()} />;
  if (!q.data) return null;
  const { authenticatorOn, left } = q.data;

  let body;
  if (codes) body = <CodesOnce codes={codes} onKept={() => setCodes(null)} />;
  else if (!authenticatorOn) body = <p className="i-small" style={{ margin: 0 }}>Backup codes sign you in when you do not have your authenticator. Turn the authenticator on in the Azaman app, under Security, to get them.</p>;
  else {
    body = (<>
      <p className="i-text" style={{ margin: 0 }}>
        {left === 0 ? 'You have none. Without them, losing your authenticator can lock you out.'
          : `You have ${left} left. Each one signs you in once when you do not have your authenticator.${left <= FEW ? ' Make new ones soon.' : ''}`}
      </p>
      {asking ? (
        <form onSubmit={(e) => { e.preventDefault(); if (token.trim()) make.mutate(); }} style={{ display: 'grid', gap: 14, maxWidth: 400 }}>
          <Input label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" value={token} onChange={(e) => setToken(e.target.value)}
            hint={left > 0 ? 'Your old backup codes stop working.' : undefined} />
          {make.isError && <p role="alert" className="i-text" style={{ margin: 0, color: 'var(--stop)' }}>{make.error.message}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <Button type="submit" variant="primary" busy={make.isPending} disabled={!token.trim()} style={{ minHeight: 44 }}>Make codes</Button>
            <Button type="button" variant="ghost" disabled={make.isPending} onClick={() => { setAsking(false); make.reset(); }} style={{ minHeight: 44 }}>Cancel</Button>
          </div>
        </form>
      ) : <div><Button type="button" onClick={() => setAsking(true)} style={{ minHeight: 44 }}>{left === 0 ? 'Make backup codes' : 'Make new ones'}</Button></div>}
    </>);
  }
  return <section aria-label="Backup codes" style={{ display: 'grid', gap: 12 }}><h3 className="i-h3" style={{ margin: 0 }}>Backup codes</h3>{body}</section>;
}

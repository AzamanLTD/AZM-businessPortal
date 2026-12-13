// src/components/storefront/VersionHistorySidebar.jsx
//
// The designs this business has published, newest first, and a way back to one.
//
// Restoring a version puts it in the DRAFT. The live storefront does not change
// until the owner publishes, through the same Publish button and the same
// rights as any other change. This panel never publishes.
//
// Nothing is said to have happened before the server has said so: "restored"
// appears after the restore call has answered, and "your previous draft is
// back" after the save of it has. The restore replaces the draft on the
// server, so the draft as it was is kept in the editor for this visit and can
// be put back (see `backup`).
import { Button, Card, Empty, Failed, Skel } from '@/components/instrument';
import { History, RotateCcw, X } from '@/components/icons';
import { useCallback, useEffect, useState } from 'react';
import { storefrontApi } from '@/services/storefrontApi';
import { describeVersions } from '@/lib/storefrontVersions';

const LIMIT = 40;

const whenText = (d) => (d ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const byText = (id) => (id === null ? '—' : `Staff member ${id}`);
const tilesText = (n) => (n === null ? '—' : `${n} ${n === 1 ? 'tile' : 'tiles'}`);

export default function VersionHistorySidebar({ businessId, onRevert, onClose, backup = null, onPutBack }) {
  const [versions, setVersions] = useState(null);
  const [loading, setLoading] = useState(true);
  // A history that could not be read is said as such, never as "no versions".
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(null); // the row waiting for "Yes, restore"
  const [busy, setBusy] = useState(null);     // 'restore:<id>' or 'putback'
  const [outcome, setOutcome] = useState(null); // { ok, text }

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const rows = describeVersions(await storefrontApi.getHistory(LIMIT));
      if (rows === null) setFailed(true);
      setVersions(rows);
    } catch (e) {
      console.error(e);
      setFailed(true);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [businessId, load]);

  const restore = async (v) => {
    setBusy(`restore:${v.id}`); setOutcome(null);
    try {
      await onRevert(v.id);
      setAsking(null);
      setOutcome({ ok: true, text: `Version ${v.version ?? '—'} is now your draft. It is not live yet. Look it over, then press Publish when you want customers to see it.` });
    } catch (err) {
      setAsking(null);
      setOutcome({ ok: false, text: `Not restored. ${err?.message || 'The server did not accept it.'} Your draft was not changed.` });
    } finally { setBusy(null); }
  };

  const putBack = async () => {
    setBusy('putback'); setOutcome(null);
    try {
      await onPutBack();
      setOutcome({ ok: true, text: 'Your previous draft is back. It is saved as your draft; the live storefront was not touched.' });
    } catch (err) {
      setOutcome({ ok: false, text: `Your previous draft was not put back. ${err?.message || 'The server did not accept it.'}` });
    } finally { setBusy(null); }
  };

  return (
    <>
      <div className="i-scrim" onClick={onClose} />
      <aside
        role="dialog" aria-modal="true" aria-label="Version history"
        className="fixed top-0 right-0 bottom-0 flex flex-col"
        style={{
          zIndex: 81, width: 'min(384px, 92vw)', background: 'var(--surface-raise)',
          borderLeft: '1px solid var(--line-firm)', boxShadow: 'var(--shadow-float)',
        }}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4" style={{ borderBottom: '1px solid var(--line)' }}>
          <h3 className="i-h2">Version history</h3>
          <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close" onClick={onClose} />
        </div>
        <div className="flex-1 overflow-y-auto p-5 grid gap-4 content-start">
          <p className="i-small" style={{ margin: 0 }}>
            Every design you have published. Restoring one puts it in your draft; nothing goes live until you publish.
          </p>

          {outcome && (
            <div className={`i-banner ${outcome.ok ? 'i-banner--go' : 'i-banner--stop'}`} role={outcome.ok ? 'status' : 'alert'} data-testid="version-outcome">
              <div className="i-banner__body">{outcome.text}</div>
            </div>
          )}

          {backup && onPutBack && (
            <div className="i-banner i-banner--hold" data-testid="version-backup">
              <div className="i-banner__body">
                The draft you had before is kept for this visit only.
                <div style={{ marginTop: 8 }}>
                  <Button size="sm" onClick={putBack} disabled={busy !== null} data-testid="version-putback">
                    {busy === 'putback' ? 'Putting back…' : 'Put my previous draft back'}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="grid gap-3"><Skel h={56} /><Skel h={56} /><Skel h={56} /></div>
          ) : failed ? (
            <Failed title="Version history could not be loaded just now." onRetry={load} />
          ) : versions.length === 0 ? (
            <Empty icon={History} title="No published versions yet." />
          ) : (
            <Card>
              <div className="i-rows px-5">
                {versions.map((v) => (
                  <div key={v.id} className="i-row" data-testid={`version-${v.id}`}>
                    <div className="i-row__main">
                      <span className="i-row__title">
                        Version <span className="i-num">{v.version ?? '—'}</span>{v.latest ? ' · latest published' : ''}
                      </span>
                      <span className="i-row__meta">{whenText(v.when)} · {tilesText(v.tiles)} · {byText(v.by)}</span>
                      {asking === v.id && (
                        <span className="i-small" data-testid="version-confirm" style={{ marginTop: 6, display: 'block' }}>
                          This replaces your current draft with version {v.version ?? '—'}. Your live storefront does not change.
                        </span>
                      )}
                    </div>
                    <div className="i-row__end">
                      {asking === v.id ? (
                        <>
                          <Button size="sm" variant="primary" onClick={() => restore(v)} disabled={busy !== null} data-testid="version-confirm-yes">
                            {busy === `restore:${v.id}` ? 'Restoring…' : 'Yes, restore'}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setAsking(null)} disabled={busy !== null}>Cancel</Button>
                        </>
                      ) : (
                        <Button size="sm" icon={RotateCcw} onClick={() => { setOutcome(null); setAsking(v.id); }} disabled={busy !== null} data-testid={`version-restore-${v.id}`}>
                          Restore as draft
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </aside>
    </>
  );
}

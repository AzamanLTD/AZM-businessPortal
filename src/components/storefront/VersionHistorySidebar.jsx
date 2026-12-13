// src/components/storefront/VersionHistorySidebar.jsx
import { Button, Card, Empty, Failed, Skel } from '@/components/instrument';
import { History, RotateCcw, X } from '@/components/icons';
import { useCallback, useEffect, useState } from 'react';
import { storefrontApi } from '@/services/storefrontApi';

export default function VersionHistorySidebar({ businessId, onRevert, onClose }) {
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  // A history that could not be read is said as such, never as "no versions".
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const data = await storefrontApi.getHistory(10);
      setVersions(data?.versions ?? []);
    } catch (e) {
      console.error(e);
      setFailed(true);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [businessId, load]);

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
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="grid gap-3"><Skel h={56} /><Skel h={56} /><Skel h={56} /></div>
          ) : failed ? (
            <Failed title="Version history could not be loaded just now." onRetry={load} />
          ) : versions.length === 0 ? (
            <Empty icon={History} title="No published versions yet." />
          ) : (
            <Card>
              <div className="i-rows px-5">
                {versions.map(v => (
                  <div key={v.id} className="i-row">
                    <div className="i-row__main">
                      <span className="i-row__title">Version <span className="i-num">{v.version}</span></span>
                      <span className="i-row__meta">{new Date(v.createdAt).toLocaleDateString()}</span>
                    </div>
                    <div className="i-row__end">
                      <Button size="sm" icon={RotateCcw} onClick={() => onRevert(v.id)}>Revert to this version</Button>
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

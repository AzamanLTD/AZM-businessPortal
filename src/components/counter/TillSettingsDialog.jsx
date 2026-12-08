/**
 * The business's own till switches: take cash, take Azaman pay by QR. Staff
 * who may change the store's settings (retail.manage, storefront.manage or
 * settings.manage, as the server checks) can flip them; anyone else who runs
 * the till sees them, read only. A switch Azaman has not allowed for this
 * business is shown off, with why, and cannot be turned on here.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, Switch, Skel, Button } from '@/components/instrument';
import { usePermission } from '@/hooks/usePermission';
import { toast } from '@/lib/toast';
import { TILL_SETTINGS_WRITE, tillApi } from '@/lib/tillPay';

const ROWS = [
  { key: 'cash', title: 'Cash at the till', body: 'The cashier takes notes and coins, and the till works out the change.',
    notAllowed: 'Azaman has not opened cash at the till for this business.' },
  { key: 'qr', title: 'Azaman pay QR at the till', body: 'The till shows a QR. The customer scans it with the Azaman app and pays from their cedi wallet.',
    notAllowed: 'Azaman has not opened QR pay at the till yet.' },
];

export default function TillSettingsDialog({ onClose }) {
  const qc = useQueryClient();
  const { hasPermission } = usePermission();
  const canChange = hasPermission(TILL_SETTINGS_WRITE);
  const query = useQuery({ queryKey: ['pos-settings'], queryFn: tillApi.settings, retry: false });
  const save = useMutation({
    mutationFn: (patch) => tillApi.saveSettings(patch),
    onSuccess: (answer) => {
      qc.setQueryData(['pos-settings'], answer);
      qc.invalidateQueries({ queryKey: ['pos-settlement'] });
      toast.go('Till settings saved');
    },
    onError: (err) => toast.stop(err?.statusCode === 403 ? 'Changing the till settings needs the right to manage the store or its settings.' : `Not saved: ${err.message}`),
  });
  const settings = query.data?.settings;
  const allowed = query.data?.allowed;
  return (
    <Dialog open onClose={onClose} title="Till settings" width={460}>
      <div data-testid="till-settings" style={{ display: 'grid', gap: 16 }}>
        {query.isLoading && <Skel h={120} />}
        {query.isError && <p className="i-text" role="status" style={{ margin: 0 }}>The till settings could not be loaded just now.</p>}
        {settings && ROWS.map((row) => {
          const isAllowed = allowed?.[row.key] !== false;
          const on = isAllowed && settings[row.key] !== false;
          return (
            <div key={row.key} data-testid={`till-setting-${row.key}`} style={{ display: 'flex', gap: 14, alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <div style={{ minWidth: 0 }}>
                <div className="i-strong">{row.title}</div>
                <div className="i-small">{isAllowed ? row.body : row.notAllowed}</div>
              </div>
              <Switch checked={on} label={row.title} disabled={!canChange || !isAllowed || save.isPending}
                onChange={(next) => save.mutate({ [row.key]: next })} />
            </div>
          );
        })}
        {settings && !canChange && (
          <p data-testid="till-settings-readonly" className="i-small" style={{ margin: 0 }}>
            Only the owner, or staff who may manage the store or its settings, can change these.
          </p>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={onClose}>Done</Button></div>
      </div>
    </Dialog>
  );
}

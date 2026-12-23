/**
 * Table codes: the QR code printed on each table, and the owner's two
 * dine-in switches.
 *
 * Read as the server sends it:
 *   - tables: GET /api/business-os/restaurant/tables → { tables: [{ id, label, locationId, ... }] }
 *   - a code: GET /api/business-os/restaurant/tables/:id/qr → { qr: { tableId, label, token, url } }
 *   - replace: POST …/qr/rotate → the new code; the printed one stops working at once
 *     (a tab already open at the table is not touched)
 *   - switches: BusinessProfile.selfServiceDineIn ("guests can scan the table")
 *     and acceptsReservations ("accept table bookings"), set by the owner only
 *     through PATCH /api/business/profile.
 *
 * A code is only useful when guests may scan: with the switch off the app
 * does not offer the scan, so the page says so above the codes.
 */
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Printer, QrCode, RefreshCw } from '@/components/icons';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { business as businessApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { Button, Card, CardBody, Dialog, Empty, Failed, PageHead, Skel, Switch } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { failureText, useRight } from '@/lib/restaurantModel';

export const SWITCHES = [
  {
    key: 'selfServiceDineIn',
    title: 'Guests can scan the table',
    on: 'Guests with the Azaman app scan the code on their table, see the menu and order to it. Their bill opens at that table.',
    off: 'The app does not offer the scan here. The codes below do nothing until this is on.',
  },
  {
    key: 'acceptsReservations',
    title: 'Accept table bookings',
    on: 'Guests can book a table from your Eat page.',
    off: 'Your Eat page does not offer bookings.',
  },
];

function OwnerSwitches() {
  const { bizProfile, isOwner, refreshProfile } = useAuth();
  const [busy, setBusy] = useState(null);
  const flip = async (key, next) => {
    setBusy(key);
    try {
      await businessApi.update({ [key]: next });
      await refreshProfile?.();
      toast.go(next ? 'Switched on' : 'Switched off');
    } catch (err) {
      toast.stop(err?.message || 'The change was not saved. Try again.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card data-testid="dinein-switches">
      <CardBody>
        <div style={{ display: 'grid', gap: 16 }}>
          {SWITCHES.map((s) => {
            const on = bizProfile?.[s.key] === true;
            return (
              <div key={s.key} style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }} data-testid={`switch-${s.key}`}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p className="i-strong" style={{ margin: 0 }}>{s.title}</p>
                  <p className="i-small" style={{ margin: '2px 0 0' }}>{on ? s.on : s.off}</p>
                </div>
                <span aria-label={s.title} style={{ flex: 'none', display: 'inline-flex' }}>
                  <Switch checked={on} disabled={!isOwner || busy === s.key} onChange={(next) => flip(s.key, next)} />
                </span>
              </div>
            );
          })}
          {!isOwner && (
            <p className="i-small" style={{ margin: 0 }} data-testid="switches-owner-only">Only the owner can change these.</p>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

function TableCode({ table, onReplace }) {
  const qr = useQuery({
    queryKey: ['table-qr', table.id],
    queryFn: () => restaurantOpsApi.getTableQr(table.id),
    staleTime: 60_000,
  });
  const code = qr.data?.qr;
  const print = () => {
    document.body.dataset.printTable = table.id;
    document.querySelectorAll('.table-code').forEach((n) => n.classList.toggle('print-me', n.dataset.tableId === table.id));
    const done = () => { delete document.body.dataset.printTable; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  };
  return (
    <div className="table-code" data-table-id={table.id} data-testid={`table-code-${table.id}`}
      style={{ display: 'grid', gap: 10, justifyItems: 'center', padding: 16, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)', minWidth: 0 }}>
      <p className="i-strong" style={{ margin: 0, fontSize: 18 }}>{table.label}</p>
      {/* A QR code is read on white whatever the theme, so its box stays white. */}
      <div style={{ padding: 10, borderRadius: 'var(--r2)', background: '#ffffff', lineHeight: 0, minHeight: 160, minWidth: 160, display: 'grid', placeItems: 'center' }}>
        {qr.isLoading ? <Skel h={140} w={140} />
          : code?.url ? <QRCodeSVG value={code.url} size={140} bgColor="#ffffff" fgColor="#0a0a12" level="M" data-testid={`qr-${table.id}`} />
            : <span className="i-small" style={{ lineHeight: 1.4, color: '#555', textAlign: 'center' }}>{qr.isError ? 'The code could not be loaded.' : 'No code'}</span>}
      </div>
      <p className="i-small print-hint" style={{ margin: 0, textAlign: 'center' }}>Scan with the Azaman app to order to this table</p>
      <div className="no-print" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Button size="sm" icon={Printer} onClick={print} disabled={!code}>Print</Button>
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => onReplace(table)} disabled={!code} data-testid={`replace-${table.id}`}>Replace code</Button>
        {qr.isError && <Button size="sm" variant="ghost" onClick={() => qr.refetch()}>Try again</Button>}
      </div>
    </div>
  );
}

export default function RestaurantTableCodes() {
  const right = useRight('restaurant.tables.manage');
  const qc = useQueryClient();
  const { bizProfile } = useAuth();
  const [replacing, setReplacing] = useState(null);
  const tables = useQuery({ queryKey: ['restaurant-tables'], queryFn: () => restaurantOpsApi.getTables(), enabled: right.ask });
  const list = tables.data?.tables || [];

  const rotate = useMutation({
    mutationFn: (table) => restaurantOpsApi.rotateTableQr(table.id),
    onSuccess: (data, table) => {
      qc.setQueryData(['table-qr', table.id], data);
      toast.go(`${table.label} has a new code. Print it and replace the old one: the old one no longer works.`);
      setReplacing(null);
    },
    onError: (err) => toast.stop(err?.message || 'The code was not replaced. Try again.'),
  });

  if (right.denied) {
    return (
      <div data-testid="table-codes">
        <PageHead title="Table codes" lede="The QR code on each table." />
        <Card><CardBody>
          <Failed title="You do not have access to table codes" body="Table codes need the right “restaurant.tables.manage”. Ask the owner to give it to you." />
        </CardBody></Card>
      </div>
    );
  }

  const failure = tables.isError ? failureText(tables.error, 'the tables') : null;
  const scanOff = bizProfile && bizProfile.selfServiceDineIn !== true;

  return (
    <div data-testid="table-codes">
      {/* Printing shows only the codes: one table, or all of them. */}
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .table-codes-grid, .table-codes-grid * { visibility: visible; }
          .table-codes-grid { position: absolute; inset: 0; display: grid !important; grid-template-columns: repeat(2, 1fr) !important; gap: 24px !important; }
          body[data-print-table] .table-code { display: none !important; }
          body[data-print-table] .table-code.print-me { display: grid !important; }
          .table-code { break-inside: avoid; border: 1px solid #000 !important; background: #fff !important; color: #000 !important; }
          .no-print { display: none !important; }
        }
      `}</style>
      <PageHead
        title="Table codes"
        lede="The QR code on each table. Print them, and replace one if it is lost or copied."
        actions={list.length > 0 ? <Button icon={Printer} onClick={() => window.print()}>Print all</Button> : null}
      />
      <div className="i-stack">
        <OwnerSwitches />
        {scanOff && (
          <p className="i-small" data-testid="scan-off-note" style={{ margin: 0 }}>
            Guests cannot scan yet: switch on “Guests can scan the table” above for these codes to work.
          </p>
        )}
        <Card style={{ minWidth: 0 }}>
          {right.pending || tables.isLoading ? (
            <CardBody><div style={{ display: 'grid', gap: 10 }}><Skel h={160} /><Skel h={160} /></div></CardBody>
          ) : failure ? (
            <CardBody><Failed title={failure.title} body={failure.body} onRetry={() => tables.refetch()} /></CardBody>
          ) : list.length === 0 ? (
            <Empty icon={QrCode} title="No tables yet" body="Add tables on the floor plan first; each gets its own code." />
          ) : (
            <CardBody>
              <div className="table-codes-grid" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
                {list.map((t) => (
                  <TableCode key={t.id} table={t} onReplace={setReplacing} />
                ))}
              </div>
            </CardBody>
          )}
        </Card>
      </div>

      <Dialog open={!!replacing} onClose={() => setReplacing(null)} title={replacing ? `Replace the code for ${replacing.label}?` : ''}>
        <div style={{ display: 'grid', gap: 12 }} data-testid="replace-dialog">
          <p style={{ margin: 0 }}>
            The code printed on {replacing?.label} stops working at once.
            A bill already open at the table is not touched. Print the new code and put it on the table.
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setReplacing(null)}>Keep the code</Button>
            <Button variant="danger" busy={rotate.isPending} onClick={() => rotate.mutate(replacing)} data-testid="replace-confirm">Replace code</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

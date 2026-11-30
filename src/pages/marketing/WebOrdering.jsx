/**
 * Web ordering: the public page where customers order without the app, its
 * link, and a QR code for each table, room or route.
 *
 * What the server sends (routes/businessOSRoutes.js): tables { tables: [{ id, label }] }
 * (restaurant.tables.manage), rooms { rooms: [{ id, roomNumber }] } (hotel.rooms.view),
 * routes { templates: [{ id, name }] } (transit.trips.view). The accent is the
 * business's adAccentColor (PATCH /api/business/profile, settings.manage).
 * The server has no switch for turning web ordering on or off.
 */
import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Copy, Download, ExternalLink, Globe, Info } from 'lucide-react';
import { QRCodeSVG as QRCode } from 'qrcode.react';
import { request } from '@/lib/apiCore';
import { business as businessApi } from '@/lib/api';
import { storefrontApi } from '@/services/storefrontApi';
import { useAuth } from '@/lib/AuthContext';
import { getBusinessType } from '@/lib/businessTypes';
import { toast } from '@/lib/toast';
import { Card, CardHead, CardBody, PageHead, Button, Skel, Tabs, Input } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { Problem } from '@/components/growth/Problem';
import { useMay, plainError, onColour, listRights, PAGE_STYLE } from '@/lib/growthShared';
import { safeImageUrl, safeUrl } from '@/lib/safeUrl';

const PUBLIC_ORDER_BASE = 'https://order.azaman.app';
const LISTS = {
  RESTAURANT: { noun: 'table', path: '/api/business-os/restaurant/tables', right: 'restaurant.tables.manage' },
  HOTEL: { noun: 'room', path: '/api/business-os/hotel/rooms', right: 'hotel.rooms.view' },
  TRANSIT: { noun: 'route', path: '/api/business-os/transit/routes', right: 'transit.trips.view' },
};

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm" variant="ghost" iconOnly icon={copied ? Check : Copy} aria-label="Copy the link"
      onClick={() => { navigator.clipboard?.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1800); }}
    />
  );
}

/** Downloads the QR drawn inside `node` as an SVG file. */
function downloadQr(node, name) {
  const svg = node?.querySelector('svg');
  if (!svg) return;
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-qr.svg`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

function QrTile({ item, colour }) {
  const box = useRef(null);
  return (
    <div style={{ display: 'grid', justifyItems: 'center', gap: 8, padding: 14, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)' }}>
      <div ref={box} style={{ padding: 8, borderRadius: 'var(--r3)', background: 'white' }}>
        <QRCode value={item.url} size={96} fgColor={colour} bgColor="white" level="M" />
      </div>
      <div style={{ fontWeight: 650, fontSize: 12.5, textAlign: 'center' }}>{item.label}</div>
      <Button size="xs" variant="ghost" icon={Download} onClick={() => downloadQr(box.current, item.label)}>Download</Button>
    </div>
  );
}

export default function WebOrdering() {
  const { bizProfile, isAdminView } = useAuth() || {};
  const { ready, may } = useMay();
  const [tab, setTab] = useState('setup');
  const bizId = bizProfile?.id;
  const type = getBusinessType(bizProfile?.businessType || bizProfile?.category);
  const list = LISTS[type] || null;
  const mayList = list ? may(list.right) : false;
  const canBrand = may('settings.manage') && !isAdminView;
  const publicUrl = bizId ? `${PUBLIC_ORDER_BASE}/${bizId}` : '';

  // The published storefront's colour: used until the business picks its own.
  const themeQ = useQuery({
    queryKey: ['web-ordering-theme', bizId], queryFn: () => storefrontApi.getPublishedLayout(bizId), enabled: !!bizId && !isAdminView, retry: false,
  });
  const [picked, setPicked] = useState(null);
  const accent = picked || bizProfile?.adAccentColor || themeQ.data?.theme?.tokenSet?.accent || '#6C4FD1';

  const listQ = useQuery({
    queryKey: ['web-ordering-list', list?.path], queryFn: () => request(list.path), enabled: ready && !!list && mayList, staleTime: 5 * 60_000,
  });
  const rows = (() => {
    const d = listQ.data;
    if (!d) return [];
    if (type === 'RESTAURANT') return (d.tables || []).map((t) => ({ id: t.id, label: t.label ? String(t.label) : 'Table', url: `${publicUrl}?table=${t.id}` }));
    if (type === 'HOTEL') return (d.rooms || []).map((r) => ({ id: r.id, label: `Room ${r.roomNumber}`, url: `${publicUrl}?room=${r.id}` }));
    return (d.templates || []).map((r) => ({ id: r.id, label: r.name, url: `${publicUrl}?route=${r.id}` }));
  })();
  const items = [{ id: 'main', label: 'Main page', url: publicUrl }, ...rows];

  const save = useMutation({
    mutationFn: () => businessApi.update({ adAccentColor: accent }),
    onSuccess: () => toast.go('Accent colour saved'),
    onError: (e) => toast.stop(plainError(e, 'The accent colour could not be saved.')),
  });

  const tabs = [{ value: 'setup', label: 'Link and colour' }, { value: 'qr', label: 'QR codes' }, { value: 'preview', label: 'Preview' }];

  return (
    <div style={PAGE_STYLE}>
      <PageHead title="Web ordering" lede="A public page where customers order without the app: share the link or print a QR code.">
        <Tabs value={tab} onValueChange={setTab} options={tabs} label="Web ordering sections" />
      </PageHead>
      {isAdminView && <OwnerOnlyRefusal label="Your business profile (the public web-ordering page renders from the owner's profile)" testId="webordering-owner-only" />}

      {tab === 'setup' && (
        <>
          <Card>
            <CardBody>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Globe size={20} color="var(--accent-ink)" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-3)' }}>Public link</div>
                  <div style={{ fontFamily: 'var(--mono)', fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{publicUrl || 'Not available yet'}</div>
                </div>
                {publicUrl && <CopyButton text={publicUrl} />}
                {safeUrl(publicUrl) && <a className="i-btn i-btn--ghost i-btn--sm i-btn--icon" href={safeUrl(publicUrl)} target="_blank" rel="noopener noreferrer" aria-label="Open the page"><ExternalLink size={14} /></a>}
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHead><div><h2 className="i-h2">Accent colour</h2><p className="i-section__lede">Buttons and highlights on your page, and the tint of your card in the marketplace</p></div></CardHead>
            <CardBody>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <input type="color" value={accent} onChange={(e) => setPicked(e.target.value)} disabled={!canBrand} aria-label="Accent colour" style={{ width: 44, height: 44, border: 0, background: 'transparent' }} />
                <Input value={accent} onChange={(e) => setPicked(e.target.value)} disabled={!canBrand} style={{ width: 130, fontFamily: 'var(--mono)' }} aria-label="Colour code" />
                <Button variant="primary" size="sm" onClick={() => save.mutate()} busy={save.isPending} disabled={!canBrand || picked === null}>Save colour</Button>
                {!canBrand && <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{isAdminView ? 'Only the business can change its colour.' : 'Saving needs the settings.manage right.'}</span>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 12, color: 'var(--text-3)' }}>
                <Info size={13} /> The logo is set in Settings. Turning web ordering on or off is not available yet.
              </div>
            </CardBody>
          </Card>
        </>
      )}

      {tab === 'qr' && (
        <Card>
          <CardHead><div><h2 className="i-h2">QR codes</h2><p className="i-section__lede">Print one for the main page{list ? ` and one for each ${list.noun}` : ''}; customers scan to order</p></div></CardHead>
          <CardBody>
            {list && !mayList ? (
              <div className="i-failed i-failed--inline" role="status" data-testid="qr-no-right" style={{ marginBottom: 12 }}>
                <span>You do not have the right to list your {list.noun}s, so only the main page has a code. It needs {listRights(list.right)}.</span>
              </div>
            ) : null}
            {list && mayList && listQ.isError && <div style={{ marginBottom: 12 }}><Problem error={listQ.error} what={`your ${list.noun}s`} right={list.right} onRetry={() => listQ.refetch()} testId="qr-list-failed" /></div>}
            {list && mayList && listQ.isLoading ? <Skel h={140} /> : (
              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
                {publicUrl ? items.map((item) => <QrTile key={item.id} item={item} colour={accent} />) : null}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {tab === 'preview' && (
        <Card>
          <CardHead><div><h2 className="i-h2">Preview</h2><p className="i-section__lede">The top of your page, in your colour</p></div></CardHead>
          <CardBody>
            <div style={{ width: 280, maxWidth: '100%', margin: '0 auto', borderRadius: 28, overflow: 'hidden', border: '1px solid var(--line-firm)' }}>
              <div style={{ height: 120, display: 'flex', alignItems: 'flex-end', gap: 10, padding: 14, background: `linear-gradient(135deg, ${accent}, color-mix(in oklab, ${accent} 60%, black))`, color: onColour(accent) }}>
                {safeImageUrl(bizProfile?.logoUrl)
                  ? <img src={safeImageUrl(bizProfile.logoUrl)} alt="" style={{ width: 40, height: 40, borderRadius: 12, objectFit: 'cover' }} />
                  : <span style={{ width: 40, height: 40, borderRadius: 12, display: 'grid', placeItems: 'center', fontWeight: 700, background: 'rgb(255 255 255 / 0.2)' }}>{(bizProfile?.businessName || 'B').charAt(0)}</span>}
                <div>
                  <div style={{ fontWeight: 700 }}>{bizProfile?.businessName || 'Your business'}</div>
                  <div style={{ fontSize: 12, opacity: 0.8 }}>Order online</div>
                </div>
              </div>
              <div style={{ padding: 16, fontSize: 12.5, color: 'var(--text-3)', minHeight: 120 }}>Your products appear here, as your customers see them.</div>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

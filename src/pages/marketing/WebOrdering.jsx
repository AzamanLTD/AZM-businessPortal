/**
 * Store link: the address a business shares. It opens the store in the app; a
 * phone without the app sees a page with the store's name and picture. There
 * is no ordering outside the app.
 *
 * A hotel also gets a code for each room, read from { rooms: [{ id, roomNumber }] }
 * (routes/businessOSRoutes.js, hotel.rooms.view). A restaurant's tables have
 * their own codes, issued by the server, on the Table codes page. The accent is
 * the business's adAccentColor (PATCH /api/business/profile, settings.manage).
 */
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Copy, Download, ExternalLink, Globe, Info } from '@/components/icons';
import { QRCodeSVG as QRCode } from 'qrcode.react';
import { request } from '@/lib/apiCore';
import { business as businessApi } from '@/lib/api';
import { storefrontApi } from '@/services/storefrontApi';
import { useAuth } from '@/lib/AuthContext';
import { businessTypeOf } from '@/lib/capabilities';
import { toast } from '@/lib/toast';
import { Card, CardHead, CardBody, PageHead, Button, Skel, Tabs, Input } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { Problem } from '@/components/growth/Problem';
import { useMay, plainError, listRights, PAGE_STYLE } from '@/lib/growthShared';
import { safeImageUrl, safeUrl } from '@/lib/safeUrl';

const STORE_LINK_BASE = 'https://azaman.tech/business';
const LISTS = {
  HOTEL: { noun: 'room', path: '/api/business-os/hotel/rooms', right: 'hotel.rooms.view' },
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
    <div style={{ display: 'grid', gridTemplateRows: 'auto 1fr auto', justifyItems: 'center', gap: 10, padding: 16, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)' }}>
      <div ref={box} style={{ padding: 8, borderRadius: 'var(--r2)', background: 'white', border: '1px solid var(--line)' }}>
        <QRCode value={item.url} size={96} fgColor={colour} bgColor="white" level="M" />
      </div>
      <div style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)', textAlign: 'center', overflowWrap: 'anywhere' }}>{item.label}</div>
      <Button size="sm" variant="ghost" icon={Download} onClick={() => downloadQr(box.current, item.label)}>Download the code</Button>
    </div>
  );
}

/** A card's title and one quiet line under it. */
function CardTitle({ title, lede }) {
  return (
    <div style={{ minWidth: 0 }}>
      <h2 className="i-h3">{title}</h2>
      {lede && <p className="i-small" style={{ margin: '2px 0 0' }}>{lede}</p>}
    </div>
  );
}

export default function WebOrdering() {
  const { bizProfile, isAdminView } = useAuth() || {};
  const { ready, may } = useMay();
  const [tab, setTab] = useState('setup');
  const bizId = bizProfile?.id;
  const type = businessTypeOf(bizProfile);
  const list = LISTS[type] || null;
  const mayList = list ? may(list.right) : false;
  const canBrand = may('settings.manage') && !isAdminView;
  // Customers know a store by its public number (BIZ-…). The record's own id
  // opens nothing.
  const publicUrl = bizProfile?.bizId ? `${STORE_LINK_BASE}/${encodeURIComponent(bizProfile.bizId)}` : '';

  // The published storefront's colour: used until the business picks its own.
  const themeQ = useQuery({
    queryKey: ['web-ordering-theme', bizId], queryFn: () => storefrontApi.getPublishedLayout(bizId), enabled: !!bizId && !isAdminView, retry: false,
  });
  const [picked, setPicked] = useState(null);
  const accent = picked || bizProfile?.adAccentColor || themeQ.data?.theme?.tokenSet?.accent || '#6C4FD1';

  const listQ = useQuery({
    queryKey: ['web-ordering-list', list?.path], queryFn: () => request(list.path), enabled: ready && !!list && mayList, staleTime: 5 * 60_000,
  });
  const rows = (listQ.data?.rooms || []).map((r) => ({ id: r.id, label: `Room ${r.roomNumber}`, url: `${publicUrl}?room=${encodeURIComponent(r.id)}` }));
  const items = [{ id: 'main', label: 'Your store', url: publicUrl }, ...rows];

  const save = useMutation({
    mutationFn: () => businessApi.update({ adAccentColor: accent }),
    onSuccess: () => toast.go('Accent colour saved'),
    onError: (e) => toast.stop(plainError(e, 'The accent colour could not be saved.')),
  });

  const tabs = [{ value: 'setup', label: 'Link and colour' }, { value: 'qr', label: 'QR codes' }, { value: 'preview', label: 'Preview' }];

  return (
    <div style={PAGE_STYLE}>
      <PageHead title="Store link" lede="Share your store or print its code. It opens in the Azaman app; anyone without the app sees your name and picture.">
        <Tabs value={tab} onValueChange={setTab} options={tabs} label="Store link sections" />
      </PageHead>
      {isAdminView && <OwnerOnlyRefusal label="Your business profile (the store link is made from the owner's profile)" testId="webordering-owner-only" />}

      {tab === 'setup' && (
        <>
          <Card>
            <CardBody>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <span style={{ width: 40, height: 40, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}>
                  <Globe size={18} strokeWidth={1.75} />
                </span>
                <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2 }}>
                  <div className="i-caption">Your link</div>
                  <div className="i-code" style={{ fontSize: 14, color: 'var(--text-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{publicUrl || 'Not available yet'}</div>
                </div>
                {publicUrl && <CopyButton text={publicUrl} />}
                {safeUrl(publicUrl) && <a className="i-btn i-btn--ghost i-btn--sm i-btn--icon" href={safeUrl(publicUrl)} target="_blank" rel="noopener noreferrer" aria-label="Open the page"><ExternalLink size={16} strokeWidth={1.75} /></a>}
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHead><CardTitle title="Accent colour" lede="The tint of your store in the marketplace" /></CardHead>
            <CardBody>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <input type="color" value={accent} onChange={(e) => setPicked(e.target.value)} disabled={!canBrand} aria-label="Accent colour" style={{ width: 44, height: 44, padding: 0, border: 0, borderRadius: 'var(--r2)', background: 'transparent' }} />
                <Input value={accent} onChange={(e) => setPicked(e.target.value)} disabled={!canBrand} style={{ width: 130, fontFamily: 'var(--mono)' }} aria-label="Colour code" />
                <Button variant="primary" size="sm" onClick={() => save.mutate()} busy={save.isPending} disabled={!canBrand || picked === null}>Save colour</Button>
                {!canBrand && <span className="i-small">{isAdminView ? 'Only the business can change its colour.' : 'Saving needs the settings.manage right.'}</span>}
              </div>
              <div className="i-small" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 16 }}>
                <Info size={16} strokeWidth={1.75} style={{ flex: 'none' }} /> The logo and cover picture are set in Settings.
              </div>
            </CardBody>
          </Card>
        </>
      )}

      {tab === 'qr' && (
        <Card>
          <CardHead><CardTitle title="QR codes" lede={`Print one for your store${list ? ` and one for each ${list.noun}` : ''}; customers scan it to open you in the app`} /></CardHead>
          <CardBody>
            {type === 'RESTAURANT' && (
              <p className="i-small" style={{ margin: '0 0 16px' }}>
                Each table has its own code that opens the table's bill. <Link to="/restaurant-table-codes">Print the table codes</Link>
              </p>
            )}
            {list && !mayList ? (
              <div className="i-failed i-failed--inline" role="status" data-testid="qr-no-right" style={{ marginBottom: 16 }}>
                <span>You do not have the right to list your {list.noun}s, so only your store has a code. It needs {listRights(list.right)}.</span>
              </div>
            ) : null}
            {list && mayList && listQ.isError && <div style={{ marginBottom: 16 }}><Problem error={listQ.error} what={`your ${list.noun}s`} right={list.right} onRetry={() => listQ.refetch()} testId="qr-list-failed" /></div>}
            {list && mayList && listQ.isLoading ? <Skel h={140} /> : (
              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
                {publicUrl ? items.map((item) => <QrTile key={item.id} item={item} colour={accent} />) : null}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {tab === 'preview' && (
        <Card>
          <CardHead><CardTitle title="Preview" lede="What someone without the app sees when they open your link" /></CardHead>
          <CardBody>
            <div style={{ width: 280, maxWidth: '100%', margin: '0 auto', padding: 16, display: 'grid', gap: 12, borderRadius: 'var(--r5)', border: '1px solid var(--line-firm)', background: 'var(--surface)' }}>
              {safeImageUrl(bizProfile?.coverPhotoUrl || bizProfile?.logoUrl) && (
                <img src={safeImageUrl(bizProfile.coverPhotoUrl || bizProfile.logoUrl)} alt="" style={{ width: '100%', aspectRatio: '4 / 3', borderRadius: 'var(--r4)', objectFit: 'cover' }} />
              )}
              <div style={{ font: '600 18px/1.3 var(--font)', overflowWrap: 'anywhere' }}>{bizProfile?.businessName || 'Your business'}</div>
              {bizProfile?.description && <div className="i-small" style={{ overflowWrap: 'anywhere' }}>{bizProfile.description}</div>}
              <div style={{ padding: 12, borderRadius: 'var(--r4)', textAlign: 'center', font: '500 14px/1.3 var(--font)', background: 'var(--text)', color: 'var(--surface)' }}>Open in Azaman</div>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}

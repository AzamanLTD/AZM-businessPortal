// src/pages/settings/DangerZone.jsx
// Settings, Danger zone: pause or resume the business, and take a copy of its
// data.
//
// PATCH /api/business-os/pause (settings.manage) answers { success,
// isPausedByOwner }. GET /api/business-os/export (settings.manage or
// finance.export) answers a zip, so it is fetched with the session's token
// (the same one every other request carries) rather than through the JSON
// helper. The server has no route for closing an account.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, Pause, Play, TriangleAlert } from '@/components/icons';
import { businessOS } from '@/lib/api';
import { getAccessToken } from '@/lib/apiCore';
import { useAuth } from '@/lib/AuthContext';
import { Card, CardBody, Button, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { NoRight } from '@/components/growth/Problem';
import { useMay, plainError } from '@/lib/growthShared';

// A card's words at the start, its action at the end; they stack on a phone.
const ROW = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' };
const WORDS = { display: 'grid', gap: 6, maxWidth: 560, minWidth: 0, flex: '1 1 280px' };

const BASE_URL =import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://azm-backend-9o0b.onrender.com' : 'http://localhost:3000');

async function downloadExport() {
  const headers = { Authorization: `Bearer ${getAccessToken()}` };
  const adminBiz = typeof localStorage !== 'undefined' ? localStorage.getItem('admin_selected_biz') : null;
  if (adminBiz) headers['x-admin-business-id'] = adminBiz;
  const res = await fetch(`${BASE_URL}/api/business-os/export`, { headers, credentials: 'include' });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || data.error || 'The export could not be made.');
  }
  const blob = await res.blob();
  const name = /filename="?([^";]+)"?/i.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'business_data_export.zip';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

export default function DangerZone() {
  const { bizProfile, refreshProfile } = useAuth() || {};
  const { ready, may } = useMay();
  const canPause = may('settings.manage');
  const canExport = may(['settings.manage', 'finance.export']);
  const [paused, setPaused] = useState(null);
  const isPaused = paused ?? Boolean(bizProfile?.isPausedByOwner);

  const pause = useMutation({
    mutationFn: (next) => businessOS.togglePause(next),
    onSuccess: (data) => {
      setPaused(Boolean(data.isPausedByOwner));
      toast.go(data.isPausedByOwner ? 'Business paused: new orders and bookings are stopped.' : 'Business resumed: it takes orders and bookings again.');
      refreshProfile?.();
    },
    onError: (e) => toast.stop(plainError(e, 'The business could not be paused or resumed.')),
  });
  const exporting = useMutation({
    mutationFn: downloadExport,
    onSuccess: () => toast.go('Your data export is ready'),
    onError: (e) => toast.stop(plainError(e, 'The export could not be made.')),
  });

  if (ready && !canPause && !canExport) return <NoRight what="the danger zone" right={['settings.manage', 'finance.export']} inline={false} testId="danger-no-right" />;

  return (
    <div className="i-stack">
      <div className="i-section__head">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <TriangleAlert size={18} strokeWidth={1.75} color="var(--text-3)" />
          <div><h2 className="i-h2">Danger zone</h2><p className="i-section__lede">Actions with a big effect. Each one asks before it goes ahead.</p></div>
        </div>
      </div>

      <Card>
        <CardBody>
          <div style={ROW}>
            <div style={WORDS}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {isPaused ? <Play size={16} strokeWidth={1.75} color="var(--text-2)" /> : <Pause size={16} strokeWidth={1.75} color="var(--text-2)" />}
                <span className="i-h3">{isPaused ? 'Resume the business' : 'Pause the business'}</span>
                {isPaused && <Tag tone="hold" mark="paused">Paused</Tag>}
              </div>
              <p className="i-muted" style={{ margin: 0 }}>
                {isPaused
                  ? 'The business is paused. Resume it to take new orders and bookings again.'
                  : 'Stop taking new orders and bookings for now. Nothing is deleted: orders, employees and settings stay as they are.'}
              </p>
              {!canPause && ready && <p className="i-small" style={{ margin: 0 }}>This needs the settings.manage right.</p>}
            </div>
            <Button
              variant={isPaused ? 'primary' : 'danger'} icon={isPaused ? Play : Pause} disabled={!canPause || pause.isPending} busy={pause.isPending}
              onClick={() => { if (window.confirm(isPaused ? 'Resume taking orders and bookings?' : 'Pause the business? New orders and bookings stop until you resume.')) pause.mutate(!isPaused); }}
            >
              {isPaused ? 'Resume business' : 'Pause business'}
            </Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div style={ROW}>
            <div style={WORDS}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Download size={16} strokeWidth={1.75} color="var(--text-2)" />
                <span className="i-h3">Export your data</span>
              </div>
              <p className="i-muted" style={{ margin: 0 }}>
                A zip of your orders, invoices, reviews, products and employee records, for accounting or moving elsewhere.
              </p>
              {!canExport && ready && <p className="i-small" style={{ margin: 0 }}>This needs the settings.manage or finance.export right.</p>}
            </div>
            <Button icon={Download} disabled={!canExport || exporting.isPending} busy={exporting.isPending} onClick={() => exporting.mutate()}>Export data</Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div style={WORDS}>
            <span className="i-h3">Close the account</span>
            <p className="i-muted" style={{ margin: 0 }}>
              Closing an account is not done from here. Contact Azaman support and they will take you through it.
            </p>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

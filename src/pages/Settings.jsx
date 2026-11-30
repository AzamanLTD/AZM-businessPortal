// src/pages/Settings.jsx
// Settings: the business's profile and brand, who may do what, notifications,
// the activity log, and the danger zone. One tab each.
//
// The profile is saved with PATCH /api/business/profile (owner, or staff with
// settings.manage; an admin looking in is refused). The server keeps only the
// fields in services/businessService.js UPDATABLE_FIELDS: businessMeta is not
// among them, so the page does not send it.
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Bell, Building2, Code2, Eye, History, Palette, Save, Shield, TriangleAlert, Users, BadgeCheck } from 'lucide-react';
import { business as businessApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { KYB_STATUS_META } from '@/lib/utils';
import { Card, CardHead, CardBody, PageHead, Button, Input, Textarea, Select, Tag, Tabs } from '@/components/instrument';
import { toast } from '@/lib/toast';
import PublicProfilePreview from '@/components/PublicProfilePreview';
import RolesPermissions from '@/pages/settings/RolesPermissions';
import NotificationPrefs from '@/pages/settings/NotificationPrefs';
import ActivityLog from '@/pages/settings/ActivityLog';
import DangerZone from '@/pages/settings/DangerZone';
import TeamAccess from '@/pages/settings/TeamAccess';
import BusinessMeta from '@/pages/settings/BusinessMeta';
import Developer from '@/pages/settings/Developer';
import { useMay, plainError, PAGE_STYLE } from '@/lib/growthShared';
import { safeImageUrl } from '@/lib/safeUrl';

// The categories the server accepts (services/businessService.js VALID_CATEGORIES).
const CATEGORIES = [
  { value: 'LOGISTICS', label: 'Transit and transport' },
  { value: 'FOOD_BEVERAGE', label: 'Restaurants' },
  { value: 'HOSPITALITY', label: 'Hotels and stays' },
  { value: 'REAL_ESTATE', label: 'Real estate' },
  { value: 'RETAIL', label: 'Retail' },
  { value: 'HEALTH_WELLNESS', label: 'Health and wellness' },
  { value: 'EDUCATION', label: 'Education' },
  { value: 'ENTERTAINMENT', label: 'Entertainment' },
  { value: 'FREELANCE_SERVICES', label: 'Services' },
  { value: 'TECHNOLOGY', label: 'Technology' },
  { value: 'FINANCIAL_SERVICES', label: 'Financial services' },
  { value: 'OTHER', label: 'Other' },
];
const KYB_TONE = { VERIFIED: 'go', PENDING: 'hold', REJECTED: 'stop', UNVERIFIED: 'neutral' };

const formOf = (b) => ({
  businessName: b?.businessName || '', description: b?.description || '', website: b?.website || '', phoneNumber: b?.phoneNumber || '',
  contactEmail: b?.contactEmail || '', address: b?.address || '', country: b?.country || '', category: b?.category || '',
  logoUrl: b?.logoUrl || '', coverPhotoUrl: b?.coverPhotoUrl || '', adAccentColor: b?.adAccentColor || '',
});

export function ProfileTab() {
  const { bizProfile, refreshProfile, isAdminView } = useAuth() || {};
  const { may } = useMay();
  const canManage = may('settings.manage') && !isAdminView;
  const [form, setFormState] = useState(() => formOf(bizProfile));
  // Whether the person has changed the form since it was last filled from the
  // profile. The profile is re-read after every focus and every save; an
  // untouched form follows it, a touched one keeps what the person typed.
  // Only another business (another id) always refills the form.
  const [touched, setTouched] = useState(false);
  const seededFor = useRef(bizProfile?.id ?? null);
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    const id = bizProfile?.id ?? null;
    if (id !== seededFor.current) {
      seededFor.current = id;
      setTouched(false);
      setFormState(formOf(bizProfile));
      return;
    }
    if (!touched) setFormState(formOf(bizProfile));
  }, [bizProfile, touched]);
  const setForm = (update) => { setTouched(true); setFormState(update); };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  // The form as it is now, for a save that finishes after more was typed.
  const formNow = useRef(form);
  formNow.current = form;

  const save = useMutation({
    // `sent` is the form as it was when Save was pressed.
    mutationFn: (sent) => businessApi.update({ ...sent, adAccentColor: sent.adAccentColor || null }),
    onSuccess: async (_answer, sent) => {
      toast.go('Settings saved');
      // Once the saved profile is back, each field still as it was saved
      // follows the profile (the server may have tidied it); a field typed
      // into while the save was in flight keeps what was typed, and the form
      // stays touched so the next profile read does not wipe it. If the
      // re-read fails, the form keeps what it has.
      let fresh;
      try { fresh = (await refreshProfile?.())?.business; } catch { return; }
      const editedSince = Object.keys(sent).some((k) => formNow.current[k] !== sent[k]);
      if (!editedSince) { setTouched(false); return; }
      if (fresh && fresh.id === bizProfile?.id) {
        const saved = formOf(fresh);
        setFormState((current) => Object.fromEntries(
          Object.entries(current).map(([k, v]) => [k, v === sent[k] ? saved[k] : v]),
        ));
      }
    },
    onError: (e) => toast.stop(plainError(e, 'The settings could not be saved.')),
  });

  const kyb = bizProfile?.kybStatus || 'UNVERIFIED';
  const copyBizId = async () => {
    if (!bizProfile?.bizId) return;
    try { await navigator.clipboard.writeText(bizProfile.bizId); toast.go('Business ID copied'); } catch { /* the browser refused the clipboard */ }
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))' }}>
        <Card>
          <CardHead><h2 className="i-h2">Logo</h2></CardHead>
          <CardBody>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span style={{ width: 64, height: 64, borderRadius: 18, overflow: 'hidden', flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', color: 'var(--accent-ink)', fontWeight: 700, fontSize: 22 }}>
                {safeImageUrl(form.logoUrl) ? <img src={safeImageUrl(form.logoUrl)} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (form.businessName || 'B').charAt(0)}
              </span>
              <Input placeholder="Logo address" value={form.logoUrl} onChange={set('logoUrl')} disabled={!canManage} />
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHead><h2 className="i-h2">Cover photo</h2></CardHead>
          <CardBody>
            <div style={{ display: 'grid', gap: 10 }}>
              {safeImageUrl(form.coverPhotoUrl) && <img src={safeImageUrl(form.coverPhotoUrl)} alt="Cover" style={{ width: '100%', height: 80, objectFit: 'cover', borderRadius: 'var(--r3)' }} />}
              <Input placeholder="Cover photo address" value={form.coverPhotoUrl} onChange={set('coverPhotoUrl')} disabled={!canManage} />
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHead><h2 className="i-h2">Business information</h2></CardHead>
        <CardBody>
          <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))' }}>
            <Input label="Business name" value={form.businessName} onChange={set('businessName')} disabled={!canManage} maxLength={100} />
            <Select label="Category" value={form.category} onChange={set('category')} disabled={!canManage} options={[{ value: '', label: 'Select a category' }, ...CATEGORIES]} />
            <Input label="Website" value={form.website} onChange={set('website')} disabled={!canManage} />
            <Input label="Phone" value={form.phoneNumber} onChange={set('phoneNumber')} disabled={!canManage} maxLength={20} />
            <Input label="Email" value={form.contactEmail} onChange={set('contactEmail')} disabled={!canManage} />
            <Input label="Address" value={form.address} onChange={set('address')} disabled={!canManage} maxLength={255} />
            <Input label="Country" hint="Two letters, such as GH" value={form.country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value.toUpperCase().slice(0, 2) }))} disabled={!canManage} maxLength={2} />
          </div>
          <div style={{ marginTop: 14 }}>
            <Textarea label="Description" value={form.description} onChange={set('description')} disabled={!canManage} rows={3} maxLength={500} hint={`${form.description.length} of 500`} />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <Palette size={18} color="var(--accent-ink)" />
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontWeight: 650, fontSize: 13.5 }}>Marketplace colour</div>
              <div style={{ fontSize: 12, color: 'var(--text-3)' }}>Tints your card in the marketplace</div>
            </div>
            <input type="color" value={form.adAccentColor || '#6C5FC7'} onChange={set('adAccentColor')} disabled={!canManage} aria-label="Marketplace colour" style={{ width: 44, height: 36, border: 0, background: 'transparent' }} />
            {form.adAccentColor && canManage && <Button size="xs" variant="ghost" onClick={() => setForm((f) => ({ ...f, adAccentColor: '' }))}>Use the default</Button>}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <BadgeCheck size={18} color="var(--accent-ink)" />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 12, color: 'var(--text-3)' }}>Verification</div>
              <Tag tone={KYB_TONE[kyb] || 'neutral'}>{KYB_STATUS_META[kyb]?.label || kyb}</Tag>
            </div>
            {bizProfile?.bizId && <Tag><span style={{ fontFamily: 'var(--mono)' }}>{bizProfile.bizId}</span></Tag>}
            {bizProfile?.bizId && <Button size="sm" variant="ghost" onClick={copyBizId}>Copy business ID</Button>}
          </div>
        </CardBody>
      </Card>

      <BusinessMeta meta={bizProfile?.businessMeta} category={form.category || bizProfile?.category} />

      {bizProfile?.isPausedByOwner && (
        <div className="i-failed i-failed--inline" role="status" data-testid="paused-note">
          <TriangleAlert size={15} style={{ flex: 'none' }} />
          <span>Your business is paused. Resume it in the Danger zone tab.</span>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        {!canManage && <span style={{ fontSize: 12, color: 'var(--text-3)', marginRight: 'auto' }}>{isAdminView ? 'Only the business can change its profile.' : 'Changing the profile needs the settings.manage right.'}</span>}
        <Button variant="ghost" icon={Eye} onClick={() => setPreview(true)} disabled={!bizProfile?.bizId}>Preview</Button>
        <Button variant="primary" icon={Save} onClick={() => save.mutate({ ...form })} disabled={!canManage || save.isPending} busy={save.isPending}>Save changes</Button>
      </div>

      <PublicProfilePreview open={preview} onClose={() => setPreview(false)} bizId={bizProfile?.bizId} />
    </div>
  );
}

export default function Settings() {
  const { bizProfile } = useAuth() || {};
  const tabs = [
    { label: 'Profile', icon: Building2, content: <ProfileTab /> },
    { label: 'Roles and rights', icon: Shield, content: <RolesPermissions /> },
    { label: 'Team access', icon: Users, content: <TeamAccess /> },
    { label: 'Notifications', icon: Bell, content: <NotificationPrefs /> },
    { label: 'Activity log', icon: History, content: <ActivityLog /> },
    { label: 'Danger zone', icon: TriangleAlert, content: <DangerZone /> },
    { label: 'Developer', icon: Code2, content: <Developer embedded /> },
  ];
  return (
    <div style={PAGE_STYLE}>
      <PageHead
        title="Settings"
        lede="Your profile and brand, who can do what, and how you hear about things."
        actions={bizProfile?.isPausedByOwner ? <Tag tone="hold">Paused</Tag> : null}
      />
      <Tabs tabs={tabs} label="Settings sections" />
    </div>
  );
}

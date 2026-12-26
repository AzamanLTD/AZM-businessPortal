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
import { Bell, Building2, Code2, Eye, History, KeyRound, Palette, Save, Shield, TriangleAlert, Users, BadgeCheck, Wallet } from '@/components/icons';
import { business as businessApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import PictureChoice from '@/components/PictureChoice';
import { Card, CardHead, CardBody, PageHead, Button, Input, Textarea, Select, Tag, Tabs } from '@/components/instrument';
import { toast } from '@/lib/toast';
import PublicProfilePreview from '@/components/PublicProfilePreview';
import RolesPermissions from '@/pages/settings/RolesPermissions';
import NotificationPrefs from '@/pages/settings/NotificationPrefs';
import ActivityLog from '@/pages/settings/ActivityLog';
import DangerZone from '@/pages/settings/DangerZone';
import TeamAccess from '@/pages/settings/TeamAccess';
import SignIn from '@/pages/settings/SignIn';
import ReceivingAccount from '@/components/payments/ReceivingAccount';
import BusinessMeta from '@/pages/settings/BusinessMeta';
import Developer from '@/pages/settings/Developer';
import { useMay, plainError, PAGE_STYLE } from '@/lib/growthShared';
import { safeImageUrl } from '@/lib/safeUrl';
import { isTestingBusiness } from '@/lib/testingBusiness';

// The categories the server accepts (services/businessService.js VALID_CATEGORIES).
const CATEGORIES = [
  { value: 'LOGISTICS', label: 'Transit and transport' },
  { value: 'FOOD_BEVERAGE', label: 'Restaurants' },
  { value: 'HOSPITALITY', label: 'Hotels and stays' },
  { value: 'RETAIL', label: 'Retail' },
  { value: 'HEALTH_WELLNESS', label: 'Health and wellness' },
  { value: 'EDUCATION', label: 'Education' },
  { value: 'ENTERTAINMENT', label: 'Entertainment' },
  { value: 'FREELANCE_SERVICES', label: 'Services' },
  { value: 'TECHNOLOGY', label: 'Technology' },
  { value: 'FINANCIAL_SERVICES', label: 'Financial services' },
  { value: 'OTHER', label: 'Other' },
];

/**
 * The category choices, with the business's stored category among them even
 * when it is not one of these: otherwise the field would show the first
 * choice instead (the placeholder cannot be chosen), a category the business
 * does not have. Saving unchanged keeps what is stored.
 */
function categoryOptions(current) {
  const list = [{ value: '', label: 'Select a category' }, ...CATEGORIES];
  if (current && !CATEGORIES.some((c) => c.value === current)) {
    const words = current.charAt(0) + current.slice(1).toLowerCase().replace(/_/g, ' ');
    list.splice(1, 0, { value: current, label: `${words} (as stored)` });
  }
  return list;
}
const KYB_TONE = { VERIFIED: 'go', PENDING: 'hold', REJECTED: 'stop', UNVERIFIED: 'neutral' };
// The verification states in words, in sentence case.
const KYB_LABEL = { VERIFIED: 'Verified', PENDING: 'Under review', REJECTED: 'Rejected', UNVERIFIED: 'Not started' };
const sentence = (s) => { const t = String(s).replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
// A quiet well for an icon beside a card's words.
const WELL = { width: 36, height: 36, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', color: 'var(--text-2)' };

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
    <div className="i-stack">
      <div className="i-grid-2" style={{ alignItems: 'stretch' }}>
        <Card>
          <CardHead><h2 className="i-h3">Logo</h2></CardHead>
          <CardBody>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span style={{ width: 56, height: 56, borderRadius: 'var(--r4)', overflow: 'hidden', flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)', font: '600 20px/1 var(--font)' }}>
                {safeImageUrl(form.logoUrl) ? <img src={safeImageUrl(form.logoUrl)} alt="Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (form.businessName || 'B').charAt(0)}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <PictureChoice what="logo" value={form.logoUrl} onChange={(logoUrl) => setForm((f) => ({ ...f, logoUrl }))} disabled={!canManage} />
              </div>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHead><h2 className="i-h3">Cover photo</h2></CardHead>
          <CardBody>
            <div style={{ display: 'grid', gap: 10 }}>
              {safeImageUrl(form.coverPhotoUrl) && <img src={safeImageUrl(form.coverPhotoUrl)} alt="Cover" style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 'var(--r2)' }} />}
              <PictureChoice what="cover photo" value={form.coverPhotoUrl} onChange={(coverPhotoUrl) => setForm((f) => ({ ...f, coverPhotoUrl }))} disabled={!canManage} />
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHead><h2 className="i-h3">Business information</h2></CardHead>
        <CardBody>
          <div className="i-grid-3">
            <Input label="Business name" value={form.businessName} onChange={set('businessName')} disabled={!canManage} maxLength={100} />
            <Select label="Category" value={form.category} onChange={set('category')} disabled={!canManage} options={categoryOptions(form.category)} />
            <Input label="Website" value={form.website} onChange={set('website')} disabled={!canManage} />
            <Input label="Phone" value={form.phoneNumber} onChange={set('phoneNumber')} disabled={!canManage} maxLength={20} />
            <Input label="Email" value={form.contactEmail} onChange={set('contactEmail')} disabled={!canManage} />
            <Input label="Address" value={form.address} onChange={set('address')} disabled={!canManage} maxLength={255} />
            <Input label="Country" hint="Two letters, such as GH" value={form.country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value.toUpperCase().slice(0, 2) }))} disabled={!canManage} maxLength={2} />
          </div>
          <div style={{ marginTop: 16 }}>
            <Textarea label="Description" value={form.description} onChange={set('description')} disabled={!canManage} rows={3} maxLength={500} hint={`${form.description.length} of 500`} />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <span style={WELL}><Palette size={18} strokeWidth={1.75} /></span>
            <div style={{ flex: 1, minWidth: 180 }}>
              <div className="i-h3">Marketplace colour</div>
              <div className="i-small">Tints your card in the marketplace</div>
            </div>
            <input type="color" value={form.adAccentColor || '#6C5FC7'} onChange={set('adAccentColor')} disabled={!canManage} aria-label="Marketplace colour" style={{ width: 44, height: 36, border: 0, background: 'transparent', cursor: canManage ? 'pointer' : 'default' }} />
            {form.adAccentColor && canManage && <Button size="sm" variant="ghost" onClick={() => setForm((f) => ({ ...f, adAccentColor: '' }))}>Use the default</Button>}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <span style={WELL}><BadgeCheck size={18} strokeWidth={1.75} /></span>
            <div style={{ flex: 1, minWidth: 180, display: 'grid', gap: 4, justifyItems: 'start' }}>
              <div className="i-h3">Verification</div>
              {isTestingBusiness(bizProfile)
                ? <Tag tone="hold">Testing: never verified</Tag>
                : <Tag tone={KYB_TONE[kyb] || 'neutral'}>{KYB_LABEL[kyb] || sentence(kyb)}</Tag>}
            </div>
            {bizProfile?.bizId && <span className="i-code" style={{ color: 'var(--text-2)', fontSize: 14 }}>{bizProfile.bizId}</span>}
            {bizProfile?.bizId && <Button size="sm" onClick={copyBizId}>Copy business ID</Button>}
          </div>
        </CardBody>
      </Card>

      <BusinessMeta meta={bizProfile?.businessMeta} category={form.category || bizProfile?.category} />

      {bizProfile?.isPausedByOwner && (
        <div className="i-banner i-banner--hold" role="status" data-testid="paused-note">
          <TriangleAlert size={16} strokeWidth={1.75} />
          <div className="i-banner__body">Your business is paused. Resume it in the Danger zone tab.</div>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        {!canManage && <span className="i-small" style={{ marginRight: 'auto' }}>{isAdminView ? 'Only the business can change its profile.' : 'Changing the profile needs the settings.manage right.'}</span>}
        <Button icon={Eye} onClick={() => setPreview(true)} disabled={!bizProfile?.bizId}>Preview</Button>
        <Button variant="primary" icon={Save} onClick={() => save.mutate({ ...form })} disabled={!canManage || save.isPending} busy={save.isPending}>Save changes</Button>
      </div>

      <PublicProfilePreview open={preview} onClose={() => setPreview(false)} bizId={bizProfile?.bizId} />
    </div>
  );
}

export default function Settings() {
  const { bizProfile } = useAuth() || {};
  // Other pages open a section by name: /settings?section=getting-paid
  const [section, setSection] = useState(() => (new URLSearchParams(window.location.search).get('section') === 'getting-paid' ? 1 : 0));
  const tabs = [
    { label: 'Profile', icon: Building2, content: <ProfileTab /> },
    { label: 'Getting paid', icon: Wallet, content: <ReceivingAccount /> },
    { label: 'Roles and rights', icon: Shield, content: <RolesPermissions /> },
    { label: 'Team access', icon: Users, content: <TeamAccess /> },
    { label: 'Sign-in', icon: KeyRound, content: <SignIn /> },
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
        actions={bizProfile?.isPausedByOwner ? <Tag tone="hold" mark="paused">Paused</Tag> : null}
      />
      <Tabs tabs={tabs} value={section} onValueChange={setSection} label="Settings sections" />
    </div>
  );
}

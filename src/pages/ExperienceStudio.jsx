import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { productsFor } from '@/lib/api';
import { hotelOpsApiFor, transit } from '@/lib/marketplaceApi';
import { storefrontAt } from '@/lib/storefrontWorkplace';
import ExperienceLivePreview from '@/components/ExperienceLivePreview';
import { experiencePolicyForCategory } from '@/lib/experiencePolicy';
import { useAuth } from '@/lib/AuthContext';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { Button, Card, Empty, Failed, PageHead, Skel } from '@/components/instrument';
import { AlertCircle, Check, Sparkles } from '@/components/icons';
import { cn } from '@/lib/utils';

const PRESET_META = {
  DINING_JOURNEY: { title: 'Dining journey', description: 'Customers browse like a menu, open dishes into a focused order view, and add choices into a living tray.' },
  SHOP_FLOOR: { title: 'Shop floor', description: 'Customers move through collections like aisles, pull products forward, and build a bag without losing their place.' },
  BUILDING_WALK: { title: 'Building walk', description: 'Customers travel through floors and room clusters, then open a room into a visual stay dossier.' },
  TRAVEL_JOURNEY: { title: 'Travel journey', description: 'Customers follow the journey from departure context into the vehicle and seat-selection experience.' },
  SERVICE_JOURNEY: { title: 'Service journey', description: 'A calm, guided path from service discovery to a clear appointment or service commitment.' },
};

const NAVIGATION_LABELS = { CONTEXTUAL: 'Contextual guidance', FLOOR_TRAVERSE: 'Traverse by floor', AISLE_TRAVERSE: 'Traverse by collection', JOURNEY_TIMELINE: 'Journey timeline' };
const DETAIL_LABELS = { MORPH: 'Focused detail', DISH_DOSSIER: 'Dish dossier', PRODUCT_DOSSIER: 'Product dossier', ROOM_DOSSIER: 'Room dossier', SEAT_DOSSIER: 'Seat dossier', SERVICE_DOSSIER: 'Service dossier' };
const LEDE = 'Design how customers move through your business. This is not a page builder: AZM owns the interaction grammar and accessibility; you control the character, context and transaction feel.';

const COMMIT_LABELS = { MATERIAL: 'Material commit', PAPER_RIP: 'Paper rip into tray', LIFT_INTO_TRAY: 'Lift into tray / bag' };

function Section({ title, description, children }) {
  return (
    <section className="i-card" style={{ padding: 20 }}>
      <div className="mb-4">
        <h2 className="i-h3">{title}</h2>
        {description && <p className="i-small" style={{ margin: '4px 0 0' }}>{description}</p>}
      </div>
      {children}
    </section>
  );
}

// A choice among a few: drawn as a card that is pressed when chosen.
const choiceClass = (active) => cn(
  'text-left border transition-colors rounded-[var(--r4)]',
  active ? 'border-[color:var(--accent-ink)] bg-[var(--accent-soft)]' : 'border-[color:var(--line)] bg-[var(--surface)] hover:border-[color:var(--line-firm)]',
);

function Toggle({ label, checked, onChange, disabled = false }) {
  return (
    <label
      className={`flex items-center justify-between gap-4 px-4 py-3 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}
      style={{ border: '1px solid var(--line)', borderRadius: 'var(--r4)' }}
    >
      <span className="i-text" style={{ color: 'var(--text)' }}>{label}</span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)}
        style={{ width: 16, height: 16, flex: 'none', accentColor: 'var(--accent-ink)' }} />
    </label>
  );
}

function SelectPolicy({ label, value, options, labels, onChange }) {
  const safeValue = options.includes(value) ? value : options[0];
  return (
    <label className="i-field px-4 py-3" style={{ border: '1px solid var(--line)', borderRadius: 'var(--r4)' }}>
      <span className="i-label">{label}</span>
      <select value={safeValue} onChange={(event) => onChange(event.target.value)} className="i-input" style={{ cursor: 'pointer', appearance: 'auto' }}>
        {options.map((option) => <option key={option} value={option}>{labels[option] || option}</option>)}
      </select>
    </label>
  );
}

export default function ExperienceStudio() {
  const { bizProfile, user, isAdminView } = useAuth();
  if (isAdminView) {
    return <div><OwnerOnlyRefusal label="The experience configuration and live content preview (product catalog and trip list)" testId="experience-owner-only" /></div>;
  }
  if (!bizProfile?.id) return <Skel h={420} />;
  const scope = JSON.stringify([user?.id, bizProfile.id]);
  return <BusinessExperience key={scope} businessId={bizProfile.id} scope={scope} />;
}

function BusinessExperience({ businessId, scope }) {
  const queryClient = useQueryClient();
  const [api] = useState(() => storefrontAt(businessId));
  const edits = useRef(0);
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState('');

  const experienceQuery = useQuery({
    queryKey: ['experience-studio', scope, 'experience'],
    // The experience contract is owner-only data; never fetched in admin view.
    placeholderData: () => undefined,
    queryFn: () => api.getExperience(),
  });

  useEffect(() => {
    if (!edits.current && experienceQuery.data?.blueprint) setDraft(experienceQuery.data.blueprint);
  }, [experienceQuery.data?.blueprint]);

  const category = experienceQuery.data?.category?.trim().toUpperCase() || '';
  const policy = experiencePolicyForCategory(category);

  const previewQuery = useQuery({
    queryKey: ['experience-studio', scope, 'preview', category],
    // The preview pulls the product catalog / legacy trip list, both owner-only
    // on the server. Never fire it in admin view.
    enabled: Boolean(category),
    placeholderData: () => undefined,
    queryFn: async () => {
      if (category === 'FOOD_BEVERAGE' || category === 'RESTAURANT' || category === 'RETAIL' || category === 'SERVICE' || category === 'OTHER') {
        const response = await productsFor(businessId).list();
        return { products: response?.products || response?.data?.products || [], rooms: [], trips: [] };
      }
      if (category === 'HOSPITALITY' || category === 'HOTEL') {
        const response = await hotelOpsApiFor(businessId).getRooms();
        return { products: [], rooms: response?.rooms || response?.data?.rooms || [], trips: [] };
      }
      if (category === 'LOGISTICS' || category === 'TRANSIT') {
        const response = await transit.list({}, businessId);
        return { products: [], rooms: [], trips: response?.trips || response?.data?.trips || [] };
      }
      return { products: [], rooms: [], trips: [] };
    },
  });

  const saveMutation = useMutation({
    mutationFn: ({ blueprint }) => api.saveExperience(blueprint),
    onSuccess: (saved, { revision }) => {
      if (revision === edits.current) {
        edits.current = 0;
        setDraft(saved);
      }
      setMessage(edits.current ? 'Earlier changes saved. Save again to include your latest changes.' : 'Saved as a storefront draft. Publish your storefront from Storefront Editor to make this experience live.');
      queryClient.setQueryData(['experience-studio', scope, 'experience'], (current) => current ? { ...current, blueprint: saved } : current);
    },
  });

  const navigationModes = (experienceQuery.data?.navigationModes || []).filter((mode) => policy.navigationModes.includes(mode));
  const detailPresentations = (experienceQuery.data?.detailPresentations || []).filter((presentation) => policy.detailPresentations.includes(presentation));
  const safeNavigationModes = navigationModes.length ? navigationModes : policy.navigationModes;
  const safeDetailPresentations = detailPresentations.length ? detailPresentations : policy.detailPresentations;
  const allowedCommitStyles = useMemo(() => {
    const values = experienceQuery.data?.commitStyles || [];
    const filtered = values.filter((value) => policy.commitStyles.includes(value));
    return filtered.length ? filtered : policy.commitStyles;
  }, [experienceQuery.data?.commitStyles, policy]);

  const patch = (path, value) => {
    edits.current += 1;
    setDraft((current) => {
      if (!current) return current;
      const next = structuredClone(current);
      let target = next;
      const parts = path.split('.');
      const leaf = parts.pop();
      for (const part of parts) target = target[part];
      target[leaf] = value;
      return next;
    });
    setMessage('');
  };

  function save() {
    if (!draft || saveMutation.isPending) return;
    setMessage('');
    saveMutation.mutate({ blueprint: draft, revision: edits.current });
  }

  // Edits not yet confirmed by the server: said beside Save, and closing the
  // window asks first.
  const saved = experienceQuery.data?.blueprint;
  const unsaved = Boolean(draft && saved) && JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const loadError = experienceQuery.error?.message || saveMutation.error?.message || '';
  if (!draft) {
    const loading = experienceQuery.isPending || experienceQuery.isFetching;
    return (
      <div>
        <PageHead title="Experience studio" lede={LEDE} />
        {loadError ? (
          <Card><Failed title="Experience Studio could not be loaded just now." body={loadError} onRetry={() => experienceQuery.refetch()} /></Card>
        ) : loading ? (
          <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]" role="status" aria-label="Loading Experience Studio…">
            <div className="i-stack--lg i-stack"><Skel h={200} /><Skel h={160} /><Skel h={160} /></div>
            <Skel h={420} />
          </div>
        ) : (
          <Card><Empty icon={Sparkles} title="Experience configuration is unavailable." /></Card>
        )}
      </div>
    );
  }

  const preview = previewQuery.data || { products: [], rooms: [], trips: [] };
  const showTableContext = policy.context.tableNumber;
  const showServiceContext = policy.context.serviceMode;
  const showPassengerContext = policy.context.passenger;
  const persistentTrayAvailable = policy.persistentTray;

  return <div>
    <PageHead
      title="Experience studio"
      lede={LEDE}
      actions={<>
        {unsaved && !saveMutation.isPending && <span className="i-small">Unsaved changes</span>}
        <Button variant="primary" onClick={save} disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Saving…' : 'Save experience'}</Button>
      </>}
    />
    <div className="grid gap-6">
    {(message || loadError) && (
      <div className={`i-banner ${loadError ? 'i-banner--stop' : 'i-banner--go'}`} role={loadError ? 'alert' : 'status'}>
        {loadError ? <AlertCircle size={18} strokeWidth={1.75} /> : <Check size={18} strokeWidth={1.75} />}
        <div className="i-banner__body">{loadError || message}</div>
      </div>
    )}
    <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] items-start">
      <div className="grid gap-6 min-w-0">
        <Section title="Journey preset" description="The preset determines the interaction language available to customers. Your business type constrains what can be selected."><div className="grid gap-3 sm:grid-cols-2">{policy.presets.map((preset) => { const meta = PRESET_META[preset]; const active = draft.preset === preset; return <button key={preset} type="button" aria-pressed={active} onClick={() => patch('preset', preset)} className={cn(choiceClass(active), 'p-4')}><div className="flex items-center justify-between gap-3"><span className="i-strong" style={{ fontSize: 14 }}>{meta?.title || preset}</span>{active && <span className="inline-flex items-center gap-1" style={{ font: '500 13px/1 var(--font)', color: 'var(--accent-ink)' }}><Check size={16} strokeWidth={1.75} />Active</span>}</div><p className="i-small" style={{ margin: '8px 0 0' }}>{meta?.description || 'Category-native journey preset.'}</p></button>; })}</div></Section>
        <Section title="Journey navigation" description="Choose how customers understand where they are without exposing an unrestricted navigation builder."><div className="grid gap-3 sm:grid-cols-2"><SelectPolicy label="Navigation mode" value={draft.navigation.mode} options={safeNavigationModes} labels={policy.navigationModes.includes('FLOOR_TRAVERSE') ? { CONTEXTUAL: 'Room gallery (flats and villas)', FLOOR_TRAVERSE: 'Building by floor' } : NAVIGATION_LABELS} onChange={(value) => patch('navigation.mode', value)} /><Toggle label="Show progress / navigation context" checked={draft.navigation.showProgress} onChange={(value) => patch('navigation.showProgress', value)} /></div></Section>
        {(showTableContext || showServiceContext || showPassengerContext) && <Section title="Customer context" description="Only context that has meaning for this business category is exposed."><div className="grid gap-2"><Toggle label="Use contextual information when available" checked={draft.customerContext.enabled} onChange={(value) => patch('customerContext.enabled', value)} />{showTableContext && <Toggle label="Offer table number for dine-in customers" checked={draft.customerContext.tableNumber === true} disabled={!draft.customerContext.enabled} onChange={(value) => patch('customerContext.tableNumber', value)} />}{showServiceContext && <Toggle label="Remember service mode (dine-in / takeaway)" checked={draft.customerContext.serviceMode === true} disabled={!draft.customerContext.enabled} onChange={(value) => patch('customerContext.serviceMode', value)} />}{showPassengerContext && <Toggle label="Attach passenger context to the journey" checked={draft.customerContext.passenger === true} disabled={!draft.customerContext.enabled} onChange={(value) => patch('customerContext.passenger', value)} />}</div></Section>}
        <Section title="Detail experience" description="Choose the presentation grammar and what a customer can inspect once they focus an item. The actual domain data remains authoritative."><div className="grid gap-3 sm:grid-cols-2"><SelectPolicy label="Detail presentation" value={draft.detail.presentation} options={safeDetailPresentations} labels={DETAIL_LABELS} onChange={(value) => patch('detail.presentation', value)} /><Toggle label="Gallery" checked={draft.detail.showGallery} onChange={(value) => patch('detail.showGallery', value)} /><Toggle label="Specifications" checked={draft.detail.showSpecifications} onChange={(value) => patch('detail.showSpecifications', value)} />{policy.itemChoices && <><Toggle label="Options / variants" checked={draft.detail.showOptions} onChange={(value) => patch('detail.showOptions', value)} /><Toggle label="Quantity" checked={draft.detail.showQuantity} onChange={(value) => patch('detail.showQuantity', value)} /></>}</div></Section>
        <Section title="Motion personality" description="Motion changes pacing, not meaning. Reduced-motion users always receive a safe non-motion equivalent."><div className="grid gap-3 sm:grid-cols-3">{(experienceQuery.data?.motionTempos || []).map((tempo) => { const active = draft.motion.tempo === tempo; return <button key={tempo} type="button" aria-pressed={active} onClick={() => patch('motion.tempo', tempo)} className={cn(choiceClass(active), 'px-4 py-3')} style={{ font: '500 14px/1.3 var(--font)', color: 'var(--text)' }}>{tempo[0] + tempo.slice(1).toLowerCase()}</button>; })}</div></Section>
        <Section title="Commit behavior" description="Choose the final physical metaphor customers experience when they commit an item. The backend still owns the actual transaction."><div className="grid gap-3"><div className="grid gap-3 sm:grid-cols-3">{allowedCommitStyles.map((style) => { const active = draft.commit.style === style; return <button key={style} type="button" aria-pressed={active} onClick={() => patch('commit.style', style)} className={cn(choiceClass(active), 'px-4 py-3')}><span className="block i-strong" style={{ fontSize: 14 }}>{COMMIT_LABELS[style] || style}</span><span className="block i-small" style={{ marginTop: 4 }}>{style === 'PAPER_RIP' ? 'Dining orders leave the menu and become part of the tray.' : style === 'LIFT_INTO_TRAY' ? 'Products visually move into the customer bag or tray.' : 'Use a restrained confirmation without a physical metaphor.'}</span></button>; })}</div><Toggle label={persistentTrayAvailable ? 'Keep a persistent customer tray / bag' : 'Persistent tray / bag is not used for this business type'} checked={persistentTrayAvailable && draft.commit.persistentTray === true} disabled={!persistentTrayAvailable} onChange={(value) => { if (persistentTrayAvailable) patch('commit.persistentTray', value); }} /></div></Section>
      </div>
      <div className="grid gap-6 min-w-0">
        <ExperienceLivePreview blueprint={draft} category={category} products={preview.products} rooms={preview.rooms} trips={preview.trips} />
        {previewQuery.isFetching && <p className="i-small" style={{ margin: 0 }}>Refreshing the live preview from your current business content…</p>}
        {previewQuery.error?.message && <Failed inline title={`Your live content could not be refreshed: ${previewQuery.error.message}`} onRetry={() => previewQuery.refetch()} />}
        <Card style={{ padding: 20 }}><h2 className="i-h3">Experience guardrails</h2><p className="i-text" style={{ margin: '8px 0 0' }}>AZM keeps the experience category-native. Your settings tune pacing, detail and context and the preview uses your own dishes, products, rooms or trips.</p></Card>
      </div>
    </div>
    </div>
  </div>;
}

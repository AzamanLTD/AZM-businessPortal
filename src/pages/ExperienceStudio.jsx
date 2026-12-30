import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { productsFor } from '@/lib/api';
import { hotelOpsApiFor, sectionsFor, transit } from '@/lib/marketplaceApi';
import { storefrontAt } from '@/lib/storefrontWorkplace';
import { readSections, walkProducts } from '@/lib/productsModel';
import { clean, dayOf, readStations } from '@/lib/stationHours';
import { layoutsFor, picksItems, presentationDifferences } from '@/lib/storefrontPresentation';
import { stylingDifferences } from '@/lib/storefrontStyling';
import { componentsDifferences } from '@/lib/storefrontComponents';
import ExperienceLivePreview, { motionDuration } from '@/components/ExperienceLivePreview';
import LayoutEditor from '@/components/storefront/layouts/LayoutEditor';
import BusinessWelcome from '@/components/storefront/BusinessWelcome';
import { PLACEMENT_LABELS, WELCOME_FIELDS } from '@/lib/storefrontWelcome';
import { experiencePolicyForCategory } from '@/lib/experiencePolicy';
import { useAuth } from '@/lib/AuthContext';
import { useExperienceDraft } from '@/hooks/useExperienceDraft';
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
const LEDE = 'Choose how your page looks and how customers move through it. Azaman keeps it easy to read and to use.';

const COMMIT_LABELS = { MATERIAL: 'Material commit', PAPER_RIP: 'Paper rip into tray', LIFT_INTO_TRAY: 'Lift into tray / bag' };

const TEMPO_LABELS = { RELAXED: 'Relaxed', BALANCED: 'Balanced', QUICK: 'Quick' };
const PRESET_LABELS = Object.fromEntries(Object.entries(PRESET_META).map(([preset, { title }]) => [preset, title]));

// Every setting by the name it has on this page.
const SETTINGS = [
  ['preset', 'Journey preset', PRESET_LABELS],
  ['navigation.mode', 'Navigation mode', NAVIGATION_LABELS],
  ['navigation.showProgress', 'Progress / navigation context'],
  ['customerContext.enabled', 'Contextual information'],
  ['customerContext.tableNumber', 'Table number'],
  ['customerContext.serviceMode', 'Service mode'],
  ['customerContext.passenger', 'Passenger context'],
  ['detail.presentation', 'Detail presentation', DETAIL_LABELS],
  ['detail.showGallery', 'Gallery'],
  ['detail.showSpecifications', 'Specifications'],
  ['detail.showOptions', 'Options / variants'],
  ['detail.showQuantity', 'Quantity'],
  ['motion.tempo', 'Motion', TEMPO_LABELS],
  ['commit.style', 'Commit behavior', COMMIT_LABELS],
  ['commit.persistentTray', 'Persistent tray / bag'],
  ...WELCOME_FIELDS.map(([key, label, options]) => ['welcome.' + key, 'Welcome ' + label.toLowerCase(), options]),
  ['welcomePlacement', 'Logo placement', PLACEMENT_LABELS],
];

const settingAt = (blueprint, path) => path === 'welcomePlacement' && blueprint.welcome
  ? blueprint.welcomePlacement ?? 'center' : path.split('.').reduce((value, key) => value?.[key], blueprint);
const settingWords = (value, labels) => {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value !== 'string' || !value) return '—';
  return labels && Object.hasOwn(labels, value) ? labels[value] : value;
};

/** Newer settings were saved elsewhere: what differs, and whose to keep. */
function ConflictNotice({ mine, newer, category, nameOf, navigationLabels, onKeepMine, onUseNewer }) {
  const actionStyle = { minHeight: 48, height: 'auto', whiteSpace: 'normal', paddingBlock: 8 };
  const differing = SETTINGS.filter(([path]) => settingAt(mine, path) !== settingAt(newer, path));
  const layout = [...presentationDifferences(mine.presentation, newer.presentation, category, nameOf), ...stylingDifferences(mine, newer, category), ...componentsDifferences(mine, newer)];
  return (
    <div className="i-banner i-banner--hold" role="alert" data-testid="experience-conflict">
      <AlertCircle size={18} strokeWidth={1.75} />
      <div className="i-banner__body">
        These settings were changed elsewhere after you opened them. Your changes are still on this page and are not saved.
        <ul style={{ margin: '8px 0 0', paddingLeft: 18, listStyle: 'disc' }}>
          {differing.map(([path, name, given]) => {
            const labels = path === 'navigation.mode' ? navigationLabels : given;
            return <li key={path}>{name}: {settingWords(settingAt(newer, path), labels)} in the newer version, {settingWords(settingAt(mine, path), labels)} in yours</li>;
          })}
          {layout.map(([name, theirs, own]) => <li key={name} style={{ overflowWrap: 'anywhere' }}>{name}: {theirs} in the newer version, {own} in yours</li>)}
        </ul>
        <div className="flex flex-wrap gap-2" style={{ marginTop: 8 }}>
          <Button style={actionStyle} disabled={!onKeepMine} onClick={onKeepMine}>Save mine over it</Button>
          <Button style={actionStyle} variant="outline" onClick={onUseNewer}>Discard mine, use the newer version</Button>
        </div>
      </div>
    </div>
  );
}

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
  return <BusinessExperience key={scope} business={bizProfile} scope={scope} />;
}

const walkCatalogue = (businessId) => walkProducts(async (params) => {
  const response = await productsFor(businessId).list(params);
  return response?.products ? response : { products: [], ...response?.data };
});

function BusinessExperience({ business, scope }) {
  const businessId = business.id;
  const [api] = useState(() => storefrontAt(businessId));
  const queryKey = ['experience-studio', scope, 'experience'];

  const experienceQuery = useQuery({
    queryKey,
    // The experience contract is owner-only data; never fetched in admin view.
    placeholderData: () => undefined,
    queryFn: () => api.getExperience(),
  });

  const { draft, patch, unsaved, conflict, message, saving, saveError, save, keepMine, takeNewer, cornerWarning } = useExperienceDraft({
    api, queryKey, answer: experienceQuery.data,
  });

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
        // Every page of the list: a layout can lead with any product on sale.
        const { products, complete } = await walkCatalogue(businessId);
        return { products, complete, rooms: [], trips: [] };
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

  // Resolve layout suggestions before the first choice, using the same scoped reads as the preview.
  const layoutReady = Boolean(businessId && layoutsFor(category).length);
  const sectionsQuery = useQuery({
    queryKey: ['experience-studio', scope, 'sections'],
    enabled: layoutReady && picksItems(category),
    placeholderData: () => undefined,
    queryFn: async () => { const answer = await sectionsFor(businessId).list(); return readSections(answer?.sections ? answer : answer?.data); },
  });
  const bizId = clean(business.bizId);
  // A header built from components can name the branch, so a shop or restaurant that chose it needs its locations.
  const namesBranch = picksItems(category) && draft?.components?.header === 'split';
  const canReadStations = layoutReady && (category === 'FUEL' || namesBranch) && Boolean(bizId);
  const stationsQuery = useQuery({
    queryKey: ['experience-studio', scope, 'stations', dayOf()],
    enabled: canReadStations,
    placeholderData: () => undefined,
    queryFn: () => readStations(bizId),
  });
  // Only the earlier Services layout lists a station's products.
  const listsProducts = category === 'FUEL' && draft?.presentation?.template === 'services';
  const stationProductsQuery = useQuery({
    queryKey: ['experience-studio', scope, 'station-products'],
    enabled: canReadStations && listsProducts,
    placeholderData: () => undefined,
    queryFn: () => walkCatalogue(businessId),
  });
  const layoutContent = useMemo(() => ({
    ...previewQuery.data, sections: sectionsQuery.data, stations: stationsQuery.data,
    ...(category === 'FUEL' ? { products: stationProductsQuery.data?.products } : {}),
  }), [previewQuery.data, sectionsQuery.data, stationsQuery.data, stationProductsQuery.data, category]);

  const navigationModes = (experienceQuery.data?.navigationModes || []).filter((mode) => policy.navigationModes.includes(mode));
  const detailPresentations = (experienceQuery.data?.detailPresentations || []).filter((presentation) => policy.detailPresentations.includes(presentation));
  const safeNavigationModes = navigationModes.length ? navigationModes : policy.navigationModes;
  const safeDetailPresentations = detailPresentations.length ? detailPresentations : policy.detailPresentations;
  const allowedCommitStyles = useMemo(() => {
    const values = experienceQuery.data?.commitStyles || [];
    const filtered = values.filter((value) => policy.commitStyles.includes(value));
    return filtered.length ? filtered : policy.commitStyles;
  }, [experienceQuery.data?.commitStyles, policy]);

  // Newer settings taken over mine start the layout editor afresh.
  const [taken, setTaken] = useState(0);

  const loadError = experienceQuery.error?.message || saveError;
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
  const contentQuery = category === 'FUEL' ? stationsQuery : previewQuery;
  const extraQuery = category !== 'FUEL' ? sectionsQuery : listsProducts ? stationProductsQuery : null;
  const catalogue = category === 'FUEL' ? extraQuery?.data : preview;
  const layoutSource = {
    content: layoutContent,
    fitPending: picksItems(category) && !sectionsQuery.data,
    state: contentQuery.data ? '' : contentQuery.isError || (category === 'FUEL' && !bizId) ? 'failed' : 'loading',
    error: contentQuery.isError ? `Your live content could not be read: ${contentQuery.error.message}` : extraQuery?.isError ? `${category === 'FUEL' ? 'Your products could not be read, so none are listed' : 'Your sections could not be read, so items are not grouped'}: ${extraQuery.error.message}` : '',
    onRetry: () => (contentQuery.isError ? contentQuery : extraQuery).refetch(),
    branchError: namesBranch && stationsQuery.isError,
    notes: [catalogue?.complete === false && `Only your ${catalogue.products.length} newest products are read here.`],
  };
  const nameOf = (id) => preview.products.find((p) => p.id === id)?.name || 'a product no longer listed';
  const showTableContext = policy.context.tableNumber;
  const showServiceContext = policy.context.serviceMode;
  const showPassengerContext = policy.context.passenger;
  const persistentTrayAvailable = policy.persistentTray;
  const navigationLabels = policy.navigationModes.includes('FLOOR_TRAVERSE') ? { CONTEXTUAL: 'Room gallery (flats and villas)', FLOOR_TRAVERSE: 'Building by floor' } : NAVIGATION_LABELS;

  return <div>
    <PageHead
      title="Experience studio"
      lede={LEDE}
      actions={<>
        {unsaved && !saving && <span className="i-small">Unsaved changes</span>}
        <Button variant="primary" onClick={save} disabled={saving || Boolean(conflict || cornerWarning)}>{saving ? 'Saving…' : 'Save experience'}</Button>
      </>}
    />
    <div className="grid gap-6">
    {cornerWarning && <p className="i-small" role="status">{cornerWarning}</p>}
    {conflict && !saving && <ConflictNotice mine={draft} newer={conflict.blueprint} category={category} nameOf={nameOf} navigationLabels={navigationLabels} onKeepMine={cornerWarning ? null : keepMine} onUseNewer={() => { takeNewer(); setTaken((n) => n + 1); }} />}
    {(message || loadError) && (
      <div className={`i-banner ${loadError ? 'i-banner--stop' : 'i-banner--go'}`} role={loadError ? 'alert' : 'status'}>
        {loadError ? <AlertCircle size={18} strokeWidth={1.75} /> : <Check size={18} strokeWidth={1.75} />}
        <div className="i-banner__body">{loadError || message}</div>
      </div>
    )}
    <BusinessWelcome key={'welcome-' + taken} category={category} scope={scope} business={business} content={layoutContent}
      placement={draft.welcomePlacement} onPlacement={(value) => patch('welcomePlacement', value)}
      value={draft.welcome} schemaVersion={draft.schemaVersion} onChange={(value) => patch('welcome', value)} />
    {layoutsFor(category).length > 0 && <LayoutEditor key={taken} category={category} value={draft.presentation} onChange={(value) => patch('presentation', value)} styling={draft.styling} onStyling={(value) => patch('styling', value)} components={draft.components} sections={draft.sections} onSections={(value) => patch('sections', value)} onComponents={(value) => { patch('components', value); if (!value && draft.sections) patch('sections', null); }} business={business} source={layoutSource} detail={draft.detail} duration={motionDuration(draft.motion?.tempo)} />}
    <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] items-start">
      <div className="grid gap-6 min-w-0">
        <Section title="Journey preset" description="The preset determines the interaction language available to customers. Your business type constrains what can be selected."><div className="grid gap-3 sm:grid-cols-2">{policy.presets.map((preset) => { const meta = PRESET_META[preset]; const active = draft.preset === preset; return <button key={preset} type="button" aria-pressed={active} onClick={() => patch('preset', preset)} className={cn(choiceClass(active), 'p-4')}><div className="flex items-center justify-between gap-3"><span className="i-strong" style={{ fontSize: 14 }}>{meta?.title || preset}</span>{active && <span className="inline-flex items-center gap-1" style={{ font: '500 13px/1 var(--font)', color: 'var(--accent-ink)' }}><Check size={16} strokeWidth={1.75} />Active</span>}</div><p className="i-small" style={{ margin: '8px 0 0' }}>{meta?.description || 'Category-native journey preset.'}</p></button>; })}</div></Section>
        <Section title="Journey navigation" description="Choose how customers understand where they are without exposing an unrestricted navigation builder."><div className="grid gap-3 sm:grid-cols-2"><SelectPolicy label="Navigation mode" value={draft.navigation.mode} options={safeNavigationModes} labels={navigationLabels} onChange={(value) => patch('navigation.mode', value)} /><Toggle label="Show progress / navigation context" checked={draft.navigation.showProgress} onChange={(value) => patch('navigation.showProgress', value)} /></div></Section>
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

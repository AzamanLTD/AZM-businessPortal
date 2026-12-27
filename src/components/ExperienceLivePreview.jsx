import { useMemo, useState } from 'react';
import { BedDouble, BusFront, Check, ChevronLeft, ChevronRight, Layers3, Minus, Plus, ShoppingBag, Utensils, X } from '@/components/icons';
import { Button, Empty } from '@/components/instrument';
import { safeImageUrl } from '@/lib/safeUrl';
import { fmtGhs, toAmount } from '@/lib/cedi';

const PRESETS = {
  DINING_JOURNEY: { label: 'Dining journey', browse: 'Menu', detail: 'Dish', commit: 'Add to tray', empty: 'Add a dish to see the tray update.' },
  SHOP_FLOOR: { label: 'Shop floor', browse: 'Collection', detail: 'Product', commit: 'Add to bag', empty: 'Choose a product to preview the bag.' },
  BUILDING_WALK: { label: 'Building walk', browse: 'Property', detail: 'Room', commit: 'Reserve room', empty: 'Choose a room to preview the booking hand-off.' },
  TRAVEL_JOURNEY: { label: 'Travel journey', browse: 'Journey', detail: 'Seat', commit: 'Choose seat', empty: 'Choose a trip to preview the boarding hand-off.' },
  SERVICE_JOURNEY: { label: 'Service journey', browse: 'Services', detail: 'Service', commit: 'Continue', empty: 'Choose an offering to preview the next step.' },
};

function images(item) {
  const value = item?.imageUrls ?? item?.images ?? (item?.vehicle?.imageUrl ? [item.vehicle.imageUrl] : []);
  return Array.isArray(value) ? value.filter((url) => typeof url === 'string' && url.trim()).slice(0, 4) : [];
}


function presetFor(category, explicitPreset) {
  if (explicitPreset && PRESETS[explicitPreset]) return explicitPreset;
  const normalized = String(category || '').trim().toUpperCase();
  if (normalized === 'FOOD_BEVERAGE' || normalized === 'RESTAURANT') return 'DINING_JOURNEY';
  if (normalized === 'RETAIL') return 'SHOP_FLOOR';
  if (normalized === 'HOSPITALITY' || normalized === 'HOTEL') return 'BUILDING_WALK';
  if (normalized === 'LOGISTICS' || normalized === 'TRANSIT') return 'TRAVEL_JOURNEY';
  return 'SERVICE_JOURNEY';
}

// The app's own durations for each tempo (marketplace_tempo.dart `standard`).
export function motionDuration(tempo) {
  if (tempo === 'QUICK') return 180;
  if (tempo === 'RELAXED') return 450;
  return 220;
}

/** What an item is called: a dish or product by name, a trip by its route, a room by its number. */
function titleOf(item, presetKey) {
  if (presetKey === 'TRAVEL_JOURNEY') return `${item.origin || 'Origin'} → ${item.destination || 'Destination'}`;
  return item.name || `Room ${item.roomNumber || '—'}`;
}

/** A trip's vehicle, as the trip list sends it (`vehicle: { type, make, model }`). */
function vehicleOf(trip) {
  const made = [trip?.vehicle?.make, trip?.vehicle?.model].filter(Boolean).join(' ');
  return made || words(trip?.vehicle?.type || trip?.vehicleType) || '—';
}

/** What the customer is asked about themselves, for the context switches that are on. */
function contextAsked(context) {
  if (!context || context.enabled === false) return [];
  return [
    context.serviceMode === true && 'Dine-in or takeaway',
    context.tableNumber === true && 'Table number',
    context.passenger === true && 'Passenger details',
  ].filter(Boolean);
}

/**
 * What a size or choice adds, in cedis, as the server sent it (`priceDeltaGhs`).
 * An older option that carries only an unlabelled `priceDelta` has no cedi
 * figure and is not converted: null, unknown. No change at all is 0.
 */
function deltaGhs(item, extra) {
  const given = toAmount(item?.priceDeltaGhs);
  if (given !== null) return given;
  const old = Number(item?.priceDelta ?? item?.price_delta ?? extra ?? 0) || 0;
  return old === 0 ? 0 : null;
}

function variantOptions(product) {
  const variants = product?.variants ?? [];
  if (Array.isArray(variants)) return variants.map((item, index) => ({ group: 'Size', id: item?.id || `variant-${index}`, name: item?.name || item?.label || 'Option', priceDelta: deltaGhs(item, item?.additionalPrice ?? item?.price) }));
  if (!variants || typeof variants !== 'object') return [];
  return Object.entries(variants).flatMap(([group, values]) => Array.isArray(values) ? values.map((item, index) => ({ group, id: item?.id || `${group}-${index}`, name: item?.name || item?.label || String(item), priceDelta: deltaGhs(item, item?.additionalPrice ?? item?.price) })) : []);
}

function modifierOptions(product) {
  const groups = product?.modifierGroups ?? product?.optionGroups ?? [];
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((group, groupIndex) => (Array.isArray(group?.options) ? group.options : []).map((item, index) => ({ group: group?.name || `Choice ${groupIndex + 1}`, id: item?.id || `${groupIndex}-${index}`, name: item?.name || item?.label || 'Option', priceDelta: deltaGhs(item, item?.additionalPrice ?? item?.price) })));
}

function Image({ src: given, alt }) {
  const src = safeImageUrl(given);
  return src ? <img src={src} alt={alt} className="h-full w-full object-cover" /> : <div className="i-small grid h-full w-full place-items-center" style={{ background: 'var(--surface-sunk)' }}>No image</div>;
}

// 'DISH_DOSSIER' → 'Dish dossier', 'FOOD_BEVERAGE' → 'food and beverage'
function words(value) {
  const text = String(value || '').trim().replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const CATEGORY_WORDS = { FOOD_BEVERAGE: 'food and beverage', HOSPITALITY: 'room', LOGISTICS: 'trip' };

// A choice the customer can press: hairline, and the business's selection colour when chosen.
function choiceStyle(active) {
  return {
    border: `1px solid ${active ? 'var(--accent-ink)' : 'var(--line)'}`,
    background: active ? 'var(--accent-soft)' : 'var(--surface)',
    borderRadius: 'var(--r2)', color: 'var(--text)', font: '500 13px/1.3 var(--font)',
  };
}

function Info({ label, value }) {
  return <div className="px-3 py-2.5" style={{ border: '1px solid var(--line)', borderRadius: 'var(--r2)', background: 'var(--surface)' }}><p className="i-small" style={{ margin: 0 }}>{label}</p><p className="truncate" style={{ margin: '2px 0 0', font: '500 14px/1.4 var(--font)', color: 'var(--text)' }}>{value}</p></div>;
}

export default function ExperienceLivePreview({ blueprint, category, products = [], rooms = [], trips = [] }) {
  const presetKey = presetFor(category, blueprint?.preset);
  const meta = PRESETS[presetKey];
  const duration = motionDuration(blueprint?.motion?.tempo);
  const [stage, setStage] = useState(0);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(null);
  const [selectedVariant, setSelectedVariant] = useState(null);
  const [selectedOptions, setSelectedOptions] = useState(new Map());
  const [quantity, setQuantity] = useState(1);

  const content = useMemo(() => {
    if (presetKey === 'BUILDING_WALK') return rooms.filter((room) => String(room?.status || '').toUpperCase() !== 'OUT_OF_ORDER');
    if (presetKey === 'TRAVEL_JOURNEY') return trips.filter((trip) => String(trip?.status || '').toUpperCase() === 'SCHEDULED' || !trip?.status);
    return products.filter((item) => item?.isActive !== false && item?.isAvailable !== false);
  }, [presetKey, rooms, trips, products]);
  const pageSize = presetKey === 'BUILDING_WALK' ? 4 : 3;
  const pages = useMemo(() => content.slice(page * pageSize, page * pageSize + pageSize), [content, page, pageSize]);
  const maxPage = Math.max(0, Math.ceil(content.length / pageSize) - 1);
  const item = selected || pages[0] || content[0] || null;
  const variants = item ? variantOptions(item) : [];
  const options = item ? modifierOptions(item) : [];
  const variantGroups = [...new Set(variants.map((option) => option.group))];
  // Prices are shown in cedis only, from the server's own cedi figures
  // (`priceGhs`, `fareGhs`, `basePriceGhs`, `priceDeltaGhs`). Nothing is
  // converted from dollars: a figure the server did not send is a dash, and a
  // total that needs one is a dash too, never a smaller sum.
  const basePrice = toAmount(item?.priceGhs ?? item?.fareGhs ?? item?.basePriceGhs);
  const priceOf = (product) => fmtGhs(product?.priceGhs);

  const showProgress = blueprint?.navigation?.showProgress !== false;
  const showGallery = blueprint?.detail?.showGallery !== false;
  const showSpecifications = blueprint?.detail?.showSpecifications !== false;
  const showOptions = blueprint?.detail?.showOptions !== false;
  const showQuantity = blueprint?.detail?.showQuantity !== false;
  // A choice made before its control was hidden no longer counts: with the
  // quantity hidden the app adds one, and hidden options cannot be chosen.
  const count = showQuantity ? quantity : 1;
  const deltas = showOptions ? [selectedVariant ? selectedVariant.priceDelta : 0, ...[...selectedOptions.values()].map((option) => option.priceDelta)] : [];
  const total = basePrice !== null && deltas.every((d) => d !== null) ? (basePrice + deltas.reduce((sum, d) => sum + d, 0)) * count : null;
  const totalText = fmtGhs(total);
  const persistent = blueprint?.commit?.persistentTray === true;
  const commitStyle = blueprint?.commit?.style || 'MATERIAL';
  const isDining = presetKey === 'DINING_JOURNEY';
  const isRetail = presetKey === 'SHOP_FLOOR';
  const Icon = isDining ? Utensils : isRetail ? ShoppingBag : presetKey === 'BUILDING_WALK' ? BedDouble : presetKey === 'TRAVEL_JOURNEY' ? BusFront : Layers3;
  const browseLabel = blueprint?.navigation?.mode === 'FLOOR_TRAVERSE' ? 'Choose a floor' : blueprint?.navigation?.mode === 'AISLE_TRAVERSE' ? 'Choose a collection' : blueprint?.navigation?.mode === 'JOURNEY_TIMELINE' ? 'Follow the journey' : presetKey === 'BUILDING_WALK' && blueprint?.navigation?.mode === 'CONTEXTUAL' ? 'Browse room gallery' : meta.browse;
  const commitLabel = isDining && commitStyle === 'PAPER_RIP' ? 'Tear into tray' : isRetail && commitStyle === 'LIFT_INTO_TRAY' ? 'Lift into bag' : meta.commit;
  const stageLabels = [browseLabel, meta.detail, commitLabel];
  const asked = contextAsked(blueprint?.customerContext);
  // The app shows the choices anyway when any dish has a size or a required
  // choice (restaurant_experience_policy.dart), so that a dish can be ordered.
  const choicesKept = isDining && !showOptions && products.some((product) => variantOptions(product).length > 0
    || (Array.isArray(product?.modifierGroups) && product.modifierGroups.some((group) => group?.required === true)));

  const openItem = (next) => { setSelected(next); setStage(1); setPage(0); setSelectedVariant(null); setSelectedOptions(new Map()); setQuantity(1); };
  const toggleOption = (option) => setSelectedOptions((current) => { const next = new Map(current); const key = `${option.group}:${option.id}`; if (next.has(key)) next.delete(key); else next.set(key, option); return next; });
  const commit = () => { if (item) setStage(2); };

  const categoryWord = CATEGORY_WORDS[String(category || '').trim().toUpperCase()] || String(category || 'storefront').trim().replace(/_/g, ' ').toLowerCase();
  const card = { border: '1px solid var(--line)', borderRadius: 'var(--r4)', background: 'var(--surface)' };

  return <section className="i-card overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4" style={{ borderBottom: '1px solid var(--line)' }}>
      <div className="min-w-0"><p className="i-caption">Interactive preview</p><h2 className="i-h3" style={{ marginTop: 4 }}>{meta.label}</h2><p className="i-small" style={{ margin: '4px 0 0' }}>Uses your current {categoryWord} content. The Azaman app draws its own pages and does not follow every setting yet, so this is a guide, not an exact copy.</p></div>
      {showProgress && <div className="flex min-w-[220px] flex-1 gap-1.5 md:max-w-[280px]">{stageLabels.map((label, index) => <button key={label} type="button" onClick={() => index <= stage && setStage(index)} aria-label={`Preview ${label}`} className="rounded-full" style={{ height: 5, flex: 1, background: index <= stage ? 'var(--accent)' : 'var(--line)' }} />)}</div>}
    </div>
    {/* Drawn again when the stage or the tempo changes, so the chosen pace is seen. Reduced motion stills it (instrument.css). */}
    <div key={`${stage}:${blueprint?.motion?.tempo}`} data-testid="experience-preview-stage" className="p-5" style={{ animation: `az-arrive ${duration}ms var(--ease) backwards` }}>
      {stage === 0 && <div className="space-y-4"><div className="flex items-center justify-between gap-3"><div><p className="i-strong" style={{ margin: 0, fontSize: 14 }}>{browseLabel}</p><p className="i-small" style={{ margin: '2px 0 0' }}>{content.length ? `${content.length} live records available` : 'No live records yet'}</p></div>{maxPage > 0 && <div className="flex gap-1"><Button size="sm" iconOnly icon={ChevronLeft} aria-label="Previous preview page" disabled={!page} onClick={() => setPage((value) => Math.max(0, value - 1))} /><Button size="sm" iconOnly icon={ChevronRight} aria-label="Next preview page" disabled={page >= maxPage} onClick={() => setPage((value) => Math.min(maxPage, value + 1))} /></div>}</div>
        {asked.length > 0 && <Info label="Asked of the customer" value={asked.join(' · ')} />}
        {!content.length ? <div style={{ border: '1px dashed var(--line-firm)', borderRadius: 'var(--r4)' }}><Empty icon={Icon} title="Nothing to preview yet" body={meta.empty} /></div> : presetKey === 'TRAVEL_JOURNEY' ? <div className="space-y-2">{pages.map((trip) => <button key={trip.id || trip.tripId || trip.departureAt} type="button" onClick={() => openItem(trip)} className="w-full p-4 text-left transition-colors hover:border-[color:var(--line-firm)]" style={card}><div className="flex items-center justify-between gap-3"><div className="min-w-0"><p style={{ margin: 0, font: '600 14px/1.35 var(--font)', color: 'var(--text)' }}>{trip.origin || 'Origin'} → {trip.destination || 'Destination'}</p><p className="i-small" style={{ margin: '2px 0 0' }}>{trip.routeName || 'Scheduled service'} · {vehicleOf(trip)}</p></div><p className="i-num" style={{ margin: 0, font: '600 14px/1.35 var(--font)', color: 'var(--text)' }}>{fmtGhs(trip.fareGhs)}</p></div><div className="mt-3 grid grid-cols-3 gap-2"><Info label="Departure" value={trip.departureAt ? new Date(trip.departureAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'} /><Info label="Seats" value={String(trip.availableSeats ?? '—')} /><Info label="Status" value={trip.status ? words(trip.status) : 'Scheduled'} /></div></button>)}</div> : presetKey === 'BUILDING_WALK' ? <div className="grid gap-2 sm:grid-cols-2">{pages.map((room) => <button key={room.id || room.roomNumber} type="button" onClick={() => openItem(room)} className="p-3 text-left transition-colors hover:border-[color:var(--line-firm)]" style={card}><div className="aspect-[16/8] overflow-hidden" style={{ borderRadius: 'var(--r2)' }}><Image src={images(room)[0]} alt="" /></div><div className="mt-3 flex items-center justify-between"><div><p style={{ margin: 0, font: '600 14px/1.35 var(--font)', color: 'var(--text)' }}>Room {room.roomNumber || '—'}</p><p className="i-small" style={{ margin: '2px 0 0' }}>Floor {room.floor ?? '—'} · {room.roomType || 'Room'}</p></div><ChevronRight size={16} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} /></div></button>)}</div> : <div className="grid gap-2 sm:grid-cols-3">{pages.map((product) => <button key={product.id || product.slug || product.name} type="button" onClick={() => openItem(product)} className="p-2.5 text-left transition-colors hover:border-[color:var(--line-firm)]" style={card}><div className="aspect-[4/3] overflow-hidden" style={{ borderRadius: 'var(--r2)' }}><Image src={images(product)[0]} alt={product.name || 'Product'} /></div><p className="truncate" style={{ margin: '8px 0 0', font: '500 14px/1.35 var(--font)', color: 'var(--text)' }}>{product.name || 'Unnamed item'}</p><p className="i-small i-num" style={{ margin: '2px 0 0' }}>{priceOf(product)}</p></button>)}</div>}
      </div>}

      {stage === 1 && item && <div className="space-y-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><Button size="sm" variant="ghost" icon={ChevronLeft} onClick={() => setStage(0)} className="mb-2" style={{ marginLeft: -12 }}>Back to {meta.browse.toLowerCase()}</Button><p className="i-caption">{blueprint?.detail?.presentation ? words(blueprint.detail.presentation) : meta.detail}</p><h3 style={{ margin: '4px 0 0', font: '600 20px/1.3 var(--font)', color: 'var(--text)' }}>{titleOf(item, presetKey)}</h3></div><Button size="sm" iconOnly icon={X} aria-label="Close detail" onClick={() => setStage(0)} /></div>
        {showGallery && <div className="grid gap-2 sm:grid-cols-[1.5fr_1fr]"><div className="aspect-[16/9] overflow-hidden" style={{ borderRadius: 'var(--r4)' }}><Image src={images(item)[0]} alt="" /></div><div className="grid grid-cols-2 gap-2">{images(item).slice(1).map((src) => <div key={src} className="overflow-hidden" style={{ borderRadius: 'var(--r2)' }}><Image src={src} alt="" /></div>)}</div></div>}
        {showSpecifications && <div className="grid gap-3 sm:grid-cols-3">{presetKey === 'BUILDING_WALK' && <><Info label="Floor" value={String(item.floor ?? '—')} /><Info label="Type" value={String(item.roomType || 'Room')} /></>}{presetKey === 'TRAVEL_JOURNEY' && <><Info label="Route" value={`${item.origin || 'Origin'} → ${item.destination || 'Destination'}`} /><Info label="Vehicle" value={vehicleOf(item)} /></>}{isDining && <><Info label="Preparation" value={item.preparationMins ? `${item.preparationMins} min` : '—'} /><Info label="Calories" value={item.calorieCount ? `${item.calorieCount} kcal` : '—'} /></>}{(isDining || isRetail) && <Info label="Availability" value={item.isAvailable === false ? 'Unavailable' : 'Available'} />}</div>}
        {showOptions && (isDining || isRetail) && (variants.length || options.length) > 0 && <div className="space-y-3 p-4" style={{ ...card, background: 'var(--surface-sunk)', border: 0 }}>{variantGroups.map((group) => <div key={group}><p className="i-caption">{group}</p><div className="mt-2 flex flex-wrap gap-2">{variants.filter((option) => option.group === group).map((option) => { const active = selectedVariant?.id === option.id; return <button key={option.id} type="button" aria-pressed={active} onClick={() => setSelectedVariant(option)} className="px-3 py-2" style={choiceStyle(active)}>{option.name}{option.priceDelta === null ? ' · price change —' : option.priceDelta ? ` · ${option.priceDelta > 0 ? '+' : '-'}${fmtGhs(Math.abs(option.priceDelta))}` : ''}</button>; })}</div></div>)}{options.length > 0 && <div><p className="i-caption">Options</p><div className="mt-2 flex flex-wrap gap-2">{options.map((option) => { const key = `${option.group}:${option.id}`; const active = selectedOptions.has(key); return <button key={key} type="button" aria-pressed={active} onClick={() => toggleOption(option)} className="px-3 py-2" style={choiceStyle(active)}>{option.name}{option.priceDelta === null ? ' · price change —' : option.priceDelta ? ` · ${option.priceDelta > 0 ? '+' : '-'}${fmtGhs(Math.abs(option.priceDelta))}` : ''}</button>; })}</div></div>}</div>}
        {choicesKept && <p className="i-small" style={{ margin: '16px 0 0' }}>Customers still see sizes and choices in the app: at least one dish cannot be ordered without them.</p>}
        {showQuantity && (isDining || isRetail) && <div className="flex items-center justify-between p-3" style={card}><span style={{ font: '500 14px/1.3 var(--font)', color: 'var(--text)' }}>Quantity</span><div className="flex items-center gap-2"><Button size="sm" iconOnly icon={Minus} aria-label="Decrease quantity" onClick={() => setQuantity((value) => Math.max(1, value - 1))} /><span className="i-num min-w-6 text-center" style={{ font: '600 14px/1 var(--font)', color: 'var(--text)' }}>{quantity}</span><Button size="sm" iconOnly icon={Plus} aria-label="Increase quantity" onClick={() => setQuantity((value) => value + 1)} /></div></div>}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4" style={card}><div><p className="i-caption">Decision</p><p className="i-num" style={{ margin: '4px 0 0', font: '600 20px/1.2 var(--font)', color: 'var(--text)' }}>{totalText}</p></div><Button icon={Check} onClick={commit}>{commitLabel}</Button></div>
      </div>}

      {stage === 2 && item && <div className="space-y-4 text-center"><div className="mx-auto grid h-14 w-14 place-items-center rounded-full" style={{ background: 'var(--go-bg)', color: 'var(--go)' }}><Check size={24} strokeWidth={1.75} /></div><div><p style={{ margin: 0, font: '600 18px/1.3 var(--font)', color: 'var(--text)' }}>{persistent ? (isDining ? 'Added to the tray' : isRetail ? 'Added to the bag' : 'Ready to continue') : isDining || isRetail ? 'On to the order' : meta.commit}</p><p className="i-small" style={{ margin: '4px 0 0' }}>{commitStyle === 'PAPER_RIP' ? 'The physical metaphor ends at the transaction boundary.' : 'This is the confirmation state for the configured commit action.'}</p></div><div className="mx-auto max-w-md p-4 text-left" style={card}><div className="flex items-center gap-3"><div className="h-12 w-12 overflow-hidden" style={{ borderRadius: 'var(--r2)' }}><Image src={images(item)[0]} alt="" /></div><div className="min-w-0 flex-1"><p className="truncate" style={{ margin: 0, font: '600 14px/1.35 var(--font)', color: 'var(--text)' }}>{titleOf(item, presetKey)}</p><p className="i-small i-num" style={{ margin: '2px 0 0' }}>{totalText}{isDining || isRetail ? ` · ${count} item${count === 1 ? '' : 's'}` : ''}</p></div></div></div><Button size="sm" onClick={() => { setStage(0); setSelected(null); }}>Replay preview</Button></div>}
    </div>
  </section>;
}

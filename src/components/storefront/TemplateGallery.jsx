// src/components/storefront/TemplateGallery.jsx
// Pre-designed storefront layouts per business type — businesses browse,
// preview, and apply with one click.
import { Button, Tabs, Tag } from '@/components/instrument';
import { LayoutTemplate, X } from 'lucide-react';
import { useState } from 'react';
import { getWidgetDefaults } from '@/lib/businessTypes';
import { toast } from '@/lib/toast';

// ── Template Definitions ─────────────────────────────────────────────
// Each template is a curated widget set with a specific theme and tier.

const TEMPLATES = [
  {
    id: 'tpl_restaurant_starter',
    name: 'Restaurant starter',
    businessType: 'RESTAURANT',
    themeKey: 'classic_light',
    tier: 'FREE',
    description: 'Essential layout for new restaurants — menu, reviews, and contact',
    tiles: [
      { widgetType: 'hero_header',     rowSpan: 3 },
      { widgetType: 'quick_info_bar',  rowSpan: 1 },
      { widgetType: 'action_buttons',   rowSpan: 1 },
      { widgetType: 'product_grid',    rowSpan: 3 },
      { widgetType: 'review_carousel', rowSpan: 2 },
      { widgetType: 'contact_card',     rowSpan: 1 },
    ],
    tags: ['Menu', 'Reviews', 'Contact'],
  },
  {
    id: 'tpl_restaurant_pro',
    name: 'Restaurant pro',
    businessType: 'RESTAURANT',
    themeKey: 'warm_sunset',
    tier: 'NITRO_BRONZE',
    description: 'Full-featured restaurant storefront with gallery, promos, and video',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'promo_banner',    rowSpan: 2 },
      { widgetType: 'showcase_gallery',rowSpan: 2 },
      { widgetType: 'review_carousel', rowSpan: 2 },
      { widgetType: 'location_map',    rowSpan: 2 },
      { widgetType: 'contact_card',    rowSpan: 1 },
    ],
    tags: ['Gallery', 'Promos', 'Video-ready', '9 widgets'],
  },
  {
    id: 'tpl_hotel_starter',
    name: 'Hotel starter',
    businessType: 'HOTEL',
    themeKey: 'classic_light',
    tier: 'FREE',
    description: 'Clean hotel layout with rooms, reviews, and booking contact',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'showcase_gallery', rowSpan: 2 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tags: ['Rooms', 'Gallery', 'Reviews', 'Map'],
  },
  {
    id: 'tpl_hotel_premium',
    name: 'Hotel premium',
    businessType: 'HOTEL',
    themeKey: 'ocean_breeze',
    tier: 'NITRO_SILVER',
    description: 'Luxury hotel experience with video tour, live stats, and social feed',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 4 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'showcase_gallery', rowSpan: 3 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'video_player',     rowSpan: 2 },
      { widgetType: 'live_stats',        rowSpan: 1 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'social_feed',       rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tags: ['Video tour', 'Live stats', 'Social', '11 widgets'],
  },
  {
    id: 'tpl_transit_starter',
    name: 'Transit starter',
    businessType: 'TRANSIT',
    themeKey: 'classic_light',
    tier: 'FREE',
    description: 'Essential transit layout with routes, schedules, and booking',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tags: ['Routes', 'Schedule', 'Map', 'Contact'],
  },
  {
    id: 'tpl_transit_pro',
    name: 'Transit pro',
    businessType: 'TRANSIT',
    themeKey: 'classic_light',
    tier: 'NITRO_BRONZE',
    description: 'Full transit storefront with fleet gallery, promos, and stats',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'promo_banner',    rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'showcase_gallery',rowSpan: 2 },
      { widgetType: 'review_carousel', rowSpan: 2 },
      { widgetType: 'social_feed',      rowSpan: 2 },
      { widgetType: 'contact_card',     rowSpan: 1 },
    ],
    tags: ['Fleet gallery', 'Promos', 'Social', '10 widgets'],
  },
  {
    id: 'tpl_retail_starter',
    name: 'Retail starter',
    businessType: 'RETAIL',
    themeKey: 'classic_light',
    tier: 'FREE',
    description: 'Product-focused layout for retail stores',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'showcase_gallery', rowSpan: 2 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tags: ['Products', 'Gallery', 'Reviews', 'Map'],
  },
  {
    id: 'tpl_retail_pro',
    name: 'Retail showcase',
    businessType: 'RETAIL',
    themeKey: 'neon_pulse',
    tier: 'NITRO_BRONZE',
    description: 'Eye-catching retail storefront with promos, video, and social feed',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'promo_banner',    rowSpan: 2 },
      { widgetType: 'video_player',    rowSpan: 2 },
      { widgetType: 'showcase_gallery',rowSpan: 2 },
      { widgetType: 'review_carousel', rowSpan: 2 },
      { widgetType: 'social_feed',      rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tags: ['Promos', 'Video', 'Social', '11 widgets'],
  },
  {
    id: 'tpl_services_starter',
    name: 'Services starter',
    businessType: 'SERVICES',
    themeKey: 'minimal_mono',
    tier: 'FREE',
    description: 'Professional services layout with booking and portfolio',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'showcase_gallery', rowSpan: 2 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tags: ['Services', 'Portfolio', 'Reviews', 'Booking'],
  },
  {
    id: 'tpl_services_pro',
    name: 'Services premium',
    businessType: 'SERVICES',
    themeKey: 'royal_gold',
    tier: 'NITRO_GOLD',
    description: 'Premium services storefront with video, custom HTML, and gradient hero',
    tiles: [
      { widgetType: 'gradient_hero',    rowSpan: 4 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'video_player',     rowSpan: 2 },
      { widgetType: 'showcase_gallery', rowSpan: 2 },
      { widgetType: 'live_stats',        rowSpan: 1 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'custom_html',       rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tags: ['Gradient hero', 'Video', 'Custom HTML', '11 widgets'],
  },
];

function generateTemplateLayout(template, widgets) {
  const tiles = [];
  let currentRow = 0;

  for (const tileSpec of template.tiles) {
    const widget = widgets.find(w => w.widgetType === tileSpec.widgetType);
    if (!widget) continue;

    const typeDefaults = getWidgetDefaults(tileSpec.widgetType, template.businessType);
    const defaultProps = { ...(widget.defaultProps || {}), ...typeDefaults };

    tiles.push({
      id: `tile_${Math.random().toString(36).substring(2, 10)}`,
      widgetType: tileSpec.widgetType,
      position: { row: currentRow, col: 0, rowSpan: tileSpec.rowSpan, colSpan: 4 },
      props: defaultProps,
    });

    currentRow += tileSpec.rowSpan;
  }

  return { tiles };
}

// 'NITRO_BRONZE' → 'Bronze', 'FREE' → 'Free'
const tierWord = (tier) => {
  const text = String(tier || '').replace('NITRO_', '').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function TemplateCard({ template, themes, widgets, onApply, isLocked }) {
  const theme = themes.find(t => t.key === template.themeKey);
  // The mini preview is drawn in the template's own theme colours.
  const accent = theme?.tokenSet?.accent || '#6C4FD1';
  const bg = theme?.tokenSet?.background || '#F7F5F2';
  const locked = isLocked(template);

  const handleApply = () => {
    const layoutJson = generateTemplateLayout(template, widgets);
    const themeId = theme?.id || null;
    onApply(layoutJson, themeId);
    toast({
      title: `${template.name} applied`,
      description: `${layoutJson.tiles.length} widgets added. Customize as needed.`,
    });
  };

  return (
    <div className="overflow-hidden flex flex-col"
      style={{ border: '1px solid var(--line)', borderRadius: 'var(--r4)', background: 'var(--surface)' }}
    >
      {/* Mini Preview */}
      <div className="h-24 overflow-hidden relative" style={{ background: bg, borderBottom: '1px solid var(--line)' }}>
        <div className="absolute inset-0 flex flex-col gap-0.5 p-2">
          {template.tiles.slice(0, 6).map((t, i) => (
            <div key={i} className="rounded-sm"
              style={{
                height: `${t.rowSpan * 6}px`,
                background: `${accent}25`,
                border: `1px solid ${accent}40`,
                flexShrink: 0,
              }}
            />
          ))}
        </div>
        {locked && (
          <div className="absolute inset-0 flex items-center justify-center"
            style={{ background: 'color-mix(in oklab, var(--surface) 55%, transparent)' }}>
            <Tag>{tierWord(template.tier)} required</Tag>
          </div>
        )}
      </div>

      {/* Template Info */}
      <div className="p-4 flex flex-col gap-2 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="i-h3">{template.name}</p>
          <Tag>{tierWord(template.tier)}</Tag>
        </div>
        <p className="i-small" style={{ margin: 0 }}>{template.description}</p>

        {/* Tags */}
        <div className="flex flex-wrap gap-1.5">
          {template.tags.map(tag => (
            <span key={tag} style={{
              font: '400 13px/1.3 var(--font)', padding: '2px 8px', borderRadius: 'var(--rp)',
              background: 'var(--surface-sunk)', color: 'var(--text-2)',
            }}>
              {tag}
            </span>
          ))}
        </div>

        {/* Apply Button */}
        <Button size="sm" onClick={handleApply} disabled={locked} className="w-full mt-auto">
          {locked ? 'Upgrade required' : 'Apply template'}
        </Button>
      </div>
    </div>
  );
}

export default function TemplateGallery({ businessType, widgets, themes, eligibility, onApply, onClose }) {
  const [filter, setFilter] = useState(businessType || 'ALL');

  // Show templates matching the business type first, then all others
  const allTypes = ['ALL', 'RESTAURANT', 'HOTEL', 'TRANSIT', 'RETAIL', 'SERVICES'];
  const filteredTemplates = filter === 'ALL'
    ? TEMPLATES
    : TEMPLATES.filter(t => t.businessType === filter);

  // Sort: current business type first
  const sortedTemplates = [...filteredTemplates].sort((a, b) => {
    if (a.businessType === businessType && b.businessType !== businessType) return -1;
    if (b.businessType === businessType && a.businessType !== businessType) return 1;
    return 0;
  });

  const isLocked = (template) => {
    if (!eligibility || template.tier === 'FREE') return false;
    const staked = eligibility.stakedBalance ?? 0;
    const minStake = template.tier === 'NITRO_BRONZE' ? 500
                   : template.tier === 'NITRO_SILVER' ? 2000
                   : template.tier === 'NITRO_GOLD' ? 5000 : 0;
    return staked < minStake;
  };

  return (
    <>
      <div className="i-scrim" onClick={onClose} />
      <div
        role="dialog" aria-modal="true" aria-label="Template gallery"
        className="fixed flex flex-col overflow-hidden"
        style={{
          top: '50%', left: '50%', translate: '-50% -50%', zIndex: 81,
          width: 'min(720px, 92vw)', maxHeight: '84vh',
          background: 'var(--surface-raise)', borderRadius: 20, border: '1px solid var(--line)',
          boxShadow: 'var(--shadow-float)',
        }}
      >
        {/* Header */}
        <div className="i-dialog__head" style={{ paddingBottom: 16 }}>
          <span>Template gallery</span>
          <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Close" onClick={onClose} />
        </div>

        {/* Filter Tabs */}
        <div className="px-5 pb-4 overflow-x-auto" style={{ borderBottom: '1px solid var(--line)' }}>
          <Tabs
            value={filter}
            onValueChange={setFilter}
            label="Business type"
            options={allTypes.map(type => ({
              value: type,
              label: type === 'ALL' ? 'All templates' : type.charAt(0) + type.slice(1).toLowerCase(),
            }))}
          />
        </div>

        {/* Templates Grid */}
        <div className="flex-1 overflow-y-auto p-5">
          {filter === 'ALL' && businessType && (
            <div className="i-banner mb-4">
              <LayoutTemplate size={18} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
              <div className="i-banner__body">
                Showing templates for your business type first. Use Magic layout for an instant optimized setup.
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {sortedTemplates.map(template => (
              <TemplateCard
                key={template.id}
                template={template}
                themes={themes}
                widgets={widgets}
                onApply={onApply}
                isLocked={isLocked}
              />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

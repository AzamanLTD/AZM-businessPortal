// src/components/storefront/MagicLayout.jsx
// One-click auto-layout generator — analyzes the business type and creates
// an optimized storefront with the right widgets, order, defaults, and theme.
import { Button, Dialog } from '@/components/instrument';
import { Wand2, Check } from '@/components/icons';
import { useState } from 'react';
import { getWidgetDefaults } from '@/lib/businessTypes';
import { layoutForServer, newTileId } from '@/lib/storefrontLayout';
import { toast } from '@/lib/toast';

// ── Magic Layout Presets ──────────────────────────────────────────────
// Each preset defines the optimal widget set, order, and theme for a business type.
// Tiles are positioned sequentially in a 4-column grid.

// Theme keys that older builds wrote into templates and that are no longer
// offered by the portal. They map to a calm theme so nothing that still names
// one of them breaks. Saved storefronts keep their own themeId and are
// rendered by the server, so they are not affected by this map.
export const CALM_RETAIL_THEME_KEY = 'classic_light';
export const LEGACY_THEME_KEYS = {
  neon_pulse: CALM_RETAIL_THEME_KEY,
};

export function resolveThemeKey(key) {
  return LEGACY_THEME_KEYS[key] || key;
}

export const MAGIC_PRESETS = {
  RESTAURANT: {
    name: 'Restaurant magic layout',
    themeKey: 'warm_sunset',
    tiles: [
      { widgetType: 'hero_header',     rowSpan: 3 },
      { widgetType: 'quick_info_bar',  rowSpan: 1 },
      { widgetType: 'action_buttons',  rowSpan: 1 },
      { widgetType: 'product_grid',    rowSpan: 3 },
      { widgetType: 'review_carousel', rowSpan: 2 },
      { widgetType: 'showcase_gallery',rowSpan: 2 },
      { widgetType: 'location_map',    rowSpan: 2 },
      { widgetType: 'contact_card',   rowSpan: 1 },
    ],
    tips: [
      'Hero with food photography banner',
      'Quick info with hours & cuisine',
      'Order + Book action buttons',
      'Menu items grid (6 items)',
      'Customer reviews carousel',
      'Food gallery showcase',
      'Location map for directions',
      'Contact card for reservations',
    ],
  },
  HOTEL: {
    name: 'Hotel magic layout',
    themeKey: 'ocean_breeze',
    tiles: [
      { widgetType: 'hero_header',       rowSpan: 4 },
      { widgetType: 'quick_info_bar',    rowSpan: 1 },
      { widgetType: 'action_buttons',    rowSpan: 1 },
      { widgetType: 'showcase_gallery',   rowSpan: 3 },
      { widgetType: 'product_grid',      rowSpan: 3 },
      { widgetType: 'review_carousel',   rowSpan: 2 },
      { widgetType: 'location_map',      rowSpan: 2 },
      { widgetType: 'contact_card',      rowSpan: 1 },
    ],
    tips: [
      'Tall hero with property exterior',
      'Quick info with star rating',
      'Book + Follow action buttons',
      'Property & room photo gallery',
      'Room types & rates grid',
      'Guest reviews carousel',
      'Location map',
      'Contact card for bookings',
    ],
  },
  TRANSIT: {
    name: 'Transit magic layout',
    themeKey: 'classic_light',
    tiles: [
      { widgetType: 'hero_header',     rowSpan: 3 },
      { widgetType: 'quick_info_bar',  rowSpan: 1 },
      { widgetType: 'action_buttons',   rowSpan: 1 },
      { widgetType: 'product_grid',    rowSpan: 3 },
      { widgetType: 'location_map',    rowSpan: 2 },
      { widgetType: 'review_carousel', rowSpan: 2 },
      { widgetType: 'showcase_gallery',rowSpan: 2 },
      { widgetType: 'contact_card',    rowSpan: 1 },
    ],
    tips: [
      'Hero with fleet / route banner',
      'Quick info with schedule & on-time',
      'Book Trip action button',
      'Popular routes grid',
      'Map with terminals & stops',
      'Passenger reviews',
      'Fleet photo gallery',
      'Booking office contact',
    ],
  },
  RETAIL: {
    name: 'Retail magic layout',
    themeKey: CALM_RETAIL_THEME_KEY,
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',   rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'promo_banner',    rowSpan: 2 },
      { widgetType: 'showcase_gallery',rowSpan: 2 },
      { widgetType: 'review_carousel', rowSpan: 2 },
      { widgetType: 'location_map',    rowSpan: 2 },
      { widgetType: 'contact_card',    rowSpan: 1 },
    ],
    tips: [
      'Hero with storefront banner',
      'Quick info with hours & rating',
      'Order + Follow action buttons',
      'Featured products grid',
      'Promo banner for sales',
      'Product showcase gallery',
      'Customer reviews',
      'Store location map',
      'Store contact info',
    ],
  },
  SERVICES: {
    name: 'Services magic layout',
    themeKey: 'minimal_mono',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',   rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'showcase_gallery', rowSpan: 2 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',     rowSpan: 1 },
    ],
    tips: [
      'Hero with service banner',
      'Quick info with hours & category',
      'Book Appointment + Follow buttons',
      'Services offerings grid',
      'Portfolio / work showcase',
      'Client testimonials',
      'Office location map',
      'Booking & contact info',
    ],
  },
  GENERAL: {
    name: 'Smart layout',
    themeKey: 'classic_light',
    tiles: [
      { widgetType: 'hero_header',      rowSpan: 3 },
      { widgetType: 'quick_info_bar',   rowSpan: 1 },
      { widgetType: 'action_buttons',   rowSpan: 1 },
      { widgetType: 'product_grid',     rowSpan: 3 },
      { widgetType: 'review_carousel',  rowSpan: 2 },
      { widgetType: 'location_map',     rowSpan: 2 },
      { widgetType: 'contact_card',     rowSpan: 1 },
    ],
    tips: [
      'Hero banner with business image',
      'Quick info bar with hours',
      'Action buttons for engagement',
      'Featured products grid',
      'Customer reviews',
      'Location map',
      'Contact information',
    ],
  },
};

export function generateMagicLayout(businessType, widgets, themes) {
  const preset = MAGIC_PRESETS[businessType] || MAGIC_PRESETS.GENERAL;
  const tiles = [];
  let currentRow = 0;

  for (const tileSpec of preset.tiles) {
    const widget = widgets.find(w => w.widgetType === tileSpec.widgetType);
    if (!widget) continue;

    const typeDefaults = getWidgetDefaults(tileSpec.widgetType, businessType);
    const defaultProps = { ...(widget.defaultProps || {}), ...typeDefaults };

    tiles.push({
      id: newTileId(),
      widgetType: tileSpec.widgetType,
      position: {
        row: currentRow,
        col: 0,
        rowSpan: tileSpec.rowSpan,
        colSpan: 4,
      },
      props: defaultProps,
    });

    currentRow += tileSpec.rowSpan;
  }

  // Find the recommended theme
  const theme = themes.find(t => t.key === resolveThemeKey(preset.themeKey)) || themes.find(t => t.tier === 'FREE') || themes[0];

  return {
    layoutJson: layoutForServer({ tiles }),
    themeId: theme?.id || null,
    themeKey: theme?.key || preset.themeKey,
    presetName: preset.name,
    tips: preset.tips,
  };
}

// ── Magic Layout Button + Confirmation Modal ──────────────────────────

export default function MagicLayout({ businessType, widgets, themes, draft, onApply, disabled }) {
  const [showConfirm, setShowConfirm] = useState(false);
  const [generated, setGenerated] = useState(null);

  const handleClick = () => {
    const result = generateMagicLayout(businessType, widgets, themes);
    setGenerated(result);
    setShowConfirm(true);
  };

  // Called applied only once the server has it; a refusal is told by the editor.
  const handleConfirm = async () => {
    setShowConfirm(false);
    if (await onApply(generated.layoutJson, generated.themeId) === false) return;
    toast.go({
      title: `${generated.presetName} applied`,
      description: `${generated.layoutJson.tiles.length} widgets added. Adjust as needed.`,
    });
  };

  const tileCount = draft?.layoutJson?.tiles?.length || 0;

  return (
    <>
      <div className="grid gap-3">
        <div>
          <p className="i-h3">Magic layout</p>
          <p className="i-small" style={{ marginTop: 2 }}>Auto-generate your storefront in one click.</p>
        </div>
        <Button size="sm" icon={Wand2} onClick={handleClick} disabled={disabled} className="w-full">
          Generate a layout
        </Button>
      </div>

      {/* Confirmation */}
      <Dialog containFocus open={showConfirm && !!generated} onClose={() => setShowConfirm(false)} title={generated?.presetName}>
        {generated && (
          <div className="grid gap-4">
            <p className="i-muted" style={{ margin: 0 }}>
              {tileCount > 0 ? `This will replace your ${tileCount} existing widget${tileCount > 1 ? 's' : ''}.` : 'Ready to generate.'}
            </p>

            {/* Widget preview list */}
            <ul className="grid gap-2 max-h-48 overflow-y-auto" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
              {generated.tips.map((tip, i) => (
                <li key={i} className="i-text flex items-start gap-2">
                  <Check size={16} strokeWidth={1.75} className="flex-shrink-0" style={{ marginTop: 3, color: 'var(--text-3)' }} />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>

            <div className="flex justify-end gap-2">
              <Button onClick={() => setShowConfirm(false)}>Cancel</Button>
              <Button variant="primary" onClick={handleConfirm}>Apply layout</Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}

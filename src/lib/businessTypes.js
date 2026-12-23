/**
 * Business type configuration: the label, icon and storefront defaults of each
 * kind of business. Which pages and widgets a kind has is src/lib/capabilities.js.
 *
 * Sentry tenet: "Disable (and explain), don't hide" — features not relevant
 * to a business type are shown but disabled with a tooltip explaining why.
 */

// One neutral accent for every type. The phone preview used to tint itself in
// a bright colour per type; the portal keeps colour for status, so every type
// now previews in the same quiet slate.
const PREVIEW_ACCENT = '#5b6168';

export const BUSINESS_TYPES = {
  TRANSIT: {
    label: 'Transit and transport',
    icon: 'Bus',
    color: PREVIEW_ACCENT,
    category: 'LOGISTICS',
    description: 'Manage trips, seat maps, bookings, and passenger check-ins',
  },
  RESTAURANT: {
    label: 'Restaurant',
    icon: 'UtensilsCrossed',
    color: PREVIEW_ACCENT,
    category: 'FOOD_BEVERAGE',
    description: 'Manage reservations, table availability, dine-in tabs, and guest check-ins',
  },
  HOTEL: {
    label: 'Hotel',
    icon: 'Building2',
    color: PREVIEW_ACCENT,
    category: 'HOSPITALITY',
    description: 'Manage room bookings, showcase gallery, availability, and guest check-ins',
  },
  FUEL: {
    label: 'Fuel station',
    icon: 'Fuel',
    color: PREVIEW_ACCENT,
    category: 'FUEL',
    description: 'Manage your fuel station, its team and its storefront',
  },
  RETAIL: {
    label: 'Retail',
    icon: 'ShoppingBag',
    color: PREVIEW_ACCENT,
    category: 'RETAIL',
    description: 'Manage products, orders, and customer check-ins',
  },
  SERVICES: {
    label: 'Services',
    icon: 'Briefcase',
    color: PREVIEW_ACCENT,
    category: 'FREELANCE_SERVICES',
    description: 'Manage appointments, bookings, and client check-ins',
  },
  GENERAL: {
    label: 'General business',
    icon: 'Store',
    color: PREVIEW_ACCENT,
    category: 'OTHER',
    description: 'Manage orders, products, and customer engagement',
  },
};

/** Map a business category to a business type */
export function getBusinessType(category) {
  const map = {
    // Direct matches (backend returns these directly from Flutter registration)
    'HOTEL': 'HOTEL',
    'RESTAURANT': 'RESTAURANT',
    'TRANSIT': 'TRANSIT',
    'RETAIL': 'RETAIL',
    'FUEL': 'FUEL',
    // Legacy category names
    'LOGISTICS': 'TRANSIT',
    'FOOD_BEVERAGE': 'RESTAURANT',
    // Real Estate is no longer offered; businesses that already have it keep the hotel tools.
    'REAL_ESTATE': 'HOTEL',
    'HOSPITALITY': 'HOTEL',
    'FREELANCE_SERVICES': 'SERVICES',
    'TECHNOLOGY': 'GENERAL',
    'EDUCATION': 'SERVICES',
    'HEALTH_WELLNESS': 'SERVICES',
    'ENTERTAINMENT': 'GENERAL',
    'FINANCIAL_SERVICES': 'GENERAL',
    'OTHER': 'GENERAL',
  };
  return map[category?.toUpperCase()] || 'GENERAL';
}

/** Resolve configuration from a full business profile or a type/category string. */
export function getTypeConfig(bizProfileOrType) {
  // A profile is read by every field the server may have filled, so the same
  // business is the same kind of business on every page (src/lib/capabilities.js).
  let type;
  if (bizProfileOrType && typeof bizProfileOrType === 'object') {
    type = 'GENERAL';
    for (const field of [bizProfileOrType.category, bizProfileOrType.businessType, bizProfileOrType.business_type, bizProfileOrType.type]) {
      const kind = field ? getBusinessType(field) : 'GENERAL';
      if (kind !== 'GENERAL') { type = kind; break; }
    }
  } else {
    type = getBusinessType(bizProfileOrType);
  }
  return { type, ...BUSINESS_TYPES[type] };
}

// ── Business-type-specific widget defaults ─────────────────────────────────
// When a tile is added, these defaults customize the widget for the business type.
// Falls back to the widget's own defaultProps if no override exists.
export const WIDGET_DEFAULTS_BY_TYPE = {
  RESTAURANT: {
    product_grid:   { title: 'Featured Menu Items', columns: 2, maxItems: 6, showPrice: true },
    showcase_gallery: { title: 'Food Gallery' },
    action_buttons: { showOrder: true, showBook: true, showFollow: true, showShare: true },
    hero_header:    { height: 'standard', overlayOpacity: 0.35 },
    review_carousel: { title: 'Diner Reviews' },
    promo_banner:   { ctaText: 'Order Now' },
    location_map:   { title: 'Find Our Restaurant' },
  },
  HOTEL: {
    product_grid:   { title: 'Featured Rooms', columns: 2, maxItems: 4, showPrice: true },
    showcase_gallery: { title: 'Our Property' },
    action_buttons: { showOrder: false, showBook: true, showFollow: true, showShare: true },
    hero_header:    { height: 'tall', overlayOpacity: 0.3 },
    review_carousel: { title: 'Guest Reviews' },
    promo_banner:   { ctaText: 'Book Now' },
    location_map:   { title: 'Find Us' },
    contact_card:   { showPhone: true, showWhatsApp: true, showEmail: true, showWebsite: true },
  },
  TRANSIT: {
    product_grid:   { title: 'Popular Routes', columns: 2, maxItems: 6, showPrice: true },
    showcase_gallery: { title: 'Our Fleet' },
    action_buttons: { showOrder: false, showBook: true, showFollow: true, showShare: true },
    hero_header:    { height: 'standard', overlayOpacity: 0.3 },
    review_carousel: { title: 'Passenger Reviews' },
    promo_banner:   { ctaText: 'Book Trip' },
    location_map:   { title: 'Terminals & Stops' },
    quick_info_bar: { showHours: true, showRating: true, showCategory: false, customInfo: 'On-time departures' },
  },
  RETAIL: {
    product_grid:   { title: 'Featured Products', columns: 2, maxItems: 6, showPrice: true },
    showcase_gallery: { title: 'Product Showcase' },
    action_buttons: { showOrder: true, showBook: false, showFollow: true, showShare: true },
    hero_header:    { height: 'standard', overlayOpacity: 0.3 },
    review_carousel: { title: 'Customer Reviews' },
    promo_banner:   { ctaText: 'Shop Now' },
    location_map:   { title: 'Visit Our Store' },
  },
  SERVICES: {
    product_grid:   { title: 'Our Services', columns: 2, maxItems: 6, showPrice: true },
    showcase_gallery: { title: 'Our Work' },
    action_buttons: { showOrder: false, showBook: true, showFollow: true, showShare: true },
    hero_header:    { height: 'standard', overlayOpacity: 0.3 },
    review_carousel: { title: 'Client Reviews' },
    promo_banner:   { ctaText: 'Book Now' },
    location_map:   { title: 'Our Location' },
  },
  FUEL: {
    product_grid:   { title: 'At the pumps', columns: 2, maxItems: 6, showPrice: true },
    showcase_gallery: { title: 'Our Station' },
    action_buttons: { showOrder: false, showBook: false, showFollow: true, showShare: true },
    hero_header:    { height: 'standard', overlayOpacity: 0.3 },
    review_carousel: { title: 'Customer Reviews' },
    location_map:   { title: 'Find Our Station' },
  },
  GENERAL: {
    product_grid:   { title: 'Featured Products', columns: 2, maxItems: 6, showPrice: true },
    showcase_gallery: { title: 'Gallery' },
    action_buttons: { showOrder: true, showBook: false, showFollow: true, showShare: true },
    review_carousel: { title: 'Reviews' },
    promo_banner:   { ctaText: 'Learn More' },
    location_map:   { title: 'Find Us' },
  },
};

/** Get business-type-specific default props for a widget */
export function getWidgetDefaults(widgetType, businessType = 'GENERAL') {
  const typeDefaults = WIDGET_DEFAULTS_BY_TYPE[businessType] || WIDGET_DEFAULTS_BY_TYPE.GENERAL;
  return typeDefaults[widgetType] || {};
}
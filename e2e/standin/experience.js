// e2e/standin/experience.js
// =============================================================================
// A stand-in for Experience Studio's own two routes, answering as
// routes/storefrontExperienceRoutes.js does: GET and PUT
// /api/storefront/me/experience, requirePermission('storefront.manage').
// What is saved is normalized for the business's category as
// services/experienceBlueprintService.js normalizes it, and a save naming an
// older draft is a 409 (services/storefrontDraftMutationSafeService.js), one
// naming none a 428. Both answers name the draft's version (draftUpdatedAt).
// The saved settings are kept in this browser, so a reload finds them.
// Test infrastructure only.
// =============================================================================

// The harness names a kind of business; the server sends its BusinessCategory.
const CATEGORY = { RESTAURANT: 'FOOD_BEVERAGE', HOTEL: 'HOSPITALITY', TRANSIT: 'LOGISTICS', RETAIL: 'RETAIL', FUEL: 'FUEL' };

// experienceBlueprintService.js CATEGORY_OPTIONS, with defaultsForCategory's own choice last in each list.
const OPTIONS = {
  FOOD_BEVERAGE: { preset: 'DINING_JOURNEY', modes: ['CONTEXTUAL'], details: ['MORPH', 'DISH_DOSSIER'], commits: ['MATERIAL', 'PAPER_RIP'], context: { tableNumber: true, serviceMode: true, passenger: false }, tray: true },
  RETAIL: { preset: 'SHOP_FLOOR', modes: ['CONTEXTUAL', 'AISLE_TRAVERSE'], details: ['MORPH', 'PRODUCT_DOSSIER'], commits: ['MATERIAL', 'LIFT_INTO_TRAY'], context: { tableNumber: false, serviceMode: false, passenger: false }, tray: true },
  HOSPITALITY: { preset: 'BUILDING_WALK', modes: ['CONTEXTUAL', 'FLOOR_TRAVERSE'], details: ['MORPH', 'ROOM_DOSSIER'], commits: ['MATERIAL'], context: { tableNumber: false, serviceMode: false, passenger: false }, tray: false },
  LOGISTICS: { preset: 'TRAVEL_JOURNEY', modes: ['CONTEXTUAL', 'JOURNEY_TIMELINE'], details: ['MORPH', 'SEAT_DOSSIER'], commits: ['MATERIAL'], context: { tableNumber: false, serviceMode: false, passenger: true }, tray: false },
  DEFAULT: { preset: 'SERVICE_JOURNEY', modes: ['CONTEXTUAL'], details: ['MORPH', 'SERVICE_DOSSIER'], commits: ['MATERIAL'], context: { tableNumber: false, serviceMode: false, passenger: false }, tray: false },
};
const TEMPOS = ['RELAXED', 'BALANCED', 'QUICK'];

const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const oneOf = (value, allowed) => (allowed.includes(value) ? value : allowed[allowed.length - 1]);

// experienceBlueprintService.js presentationProblem: the storefront layout, closed and complete, or refused.
const TEMPLATES = {
  RETAIL: ['lookbook', 'drop', 'aisles', 'catalogue', 'spotlight', 'boutique'],
  FOOD_BEVERAGE: ['dishbook', 'counter', 'tasting', 'combos', 'cafe', 'market'],
  HOSPITALITY: ['tower', 'villas', 'retreat'],
  LOGISTICS: ['departures', 'route', 'fleet'],
  FUEL: ['station', 'services', 'finder', 'pump_board', 'pump_ticket'],
};
const FIELDS = ['version', 'template', 'palette', 'heading', 'selection', 'media', 'density', 'showDescription'];
const UNSAFE_HEADING = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u;

export function presentationProblem(value, category) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'presentation must be an object, or null to clear it.';
  if (Object.keys(value).some((field) => !FIELDS.includes(field))) return 'presentation has a field that is not supported.';
  const missing = FIELDS.find((field) => !(field in value));
  if (missing) return `presentation.${missing} is required.`;
  if (value.version !== 1) return 'presentation.version must be 1.';
  if (!TEMPLATES[category]) return 'Storefront templates are not available for this business category.';
  const closed = { template: TEMPLATES[category], palette: ['brand', 'ink', 'clay', 'forest', 'plum', 'ocean'], media: ['square', 'portrait', 'landscape'], density: ['airy', 'compact'] };
  for (const [field, allowed] of Object.entries(closed)) if (!allowed.includes(value[field])) return `presentation.${field} must be one of: ${allowed.join(', ')}.`;
  if (typeof value.heading !== 'string' || value.heading.length > 60 || UNSAFE_HEADING.test(value.heading)) return 'presentation.heading must be one line of plain text, up to 60 characters.';
  const ids = value.selection;
  if (!Array.isArray(ids) || ids.length > 12 || new Set(ids).size !== ids.length || !ids.every((id) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))) return 'presentation.selection must be up to 12 different product IDs.';
  if (typeof value.showDescription !== 'boolean') return 'presentation.showDescription must be true or false.';
  return null;
}

// experienceBlueprintService.js stylingProblem: how the chosen template is drawn, beside presentation.
const STYLING = { price: ['aligned', 'below', 'tag', 'overlay'], heading: ['editorial', 'clean', 'bold'], label: ['plain', 'category', 'numbered'], photo: ['original', 'soft', 'whole', 'hidden'] };
export function stylingProblem(value, template) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'styling must be an object, or null to clear it.';
  const fields = ['version', ...Object.keys(STYLING)];
  if (Object.keys(value).some((field) => !fields.includes(field))) return 'styling has a field that is not supported.';
  const missing = fields.find((field) => !(field in value));
  if (missing) return `styling.${missing} is required.`;
  if (value.version !== 1) return 'styling.version must be 1.';
  for (const [field, allowed] of Object.entries(STYLING)) if (!allowed.includes(value[field])) return `styling.${field} must be one of: ${allowed.join(', ')}.`;
  const onPhoto = ['tag', 'overlay'].includes(value.price);
  if (value.photo === 'whole' && (onPhoto || (template && !['lookbook', 'drop', 'spotlight', 'boutique', 'aisles', 'catalogue'].includes(template)))) return 'Whole photos require a Shop layout with the price outside the image.';
  if (onPhoto && value.photo === 'hidden') return `styling.price "${value.price}" needs a photo that is shown.`;
  if (!template) return null;
  if (onPhoto && !['lookbook', 'drop', 'spotlight', 'boutique', 'dishbook', 'cafe'].includes(template)) return `styling.price "${value.price}" is not available for the ${template} template.`;
  if (value.photo !== 'original' && ['tasting', 'departures', 'route', 'station', 'services', 'finder', 'pump_board', 'pump_ticket'].includes(template)) return `styling.photo must be original for the ${template} template.`;
  return null;
}

// experienceBlueprintService.js componentsProblem: the parts a Shop or Eat storefront is built from.
const COMPONENTS = {
  header: ['compact', 'centered', 'split'], banner: ['none', 'panorama', 'poster', 'collage'], edge: ['straight', 'round', 'wave'],
  body: ['paper', 'cream', 'midnight'], type: ['modern', 'editorial', 'bold'], categories: ['chips', 'photos', 'tiles'],
  icons: ['outline', 'solid', 'colour'], cards: ['rows', 'grid', 'shelf'], action: ['circle', 'pill', 'bar'],
};
export function componentsProblem(value, category) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'components must be an object, or null to clear it.';
  const fields = ['version', ...Object.keys(COMPONENTS)];
  if (Object.keys(value).some((field) => !fields.includes(field))) return 'components has a field that is not supported.';
  const missing = fields.find((field) => !(field in value));
  if (missing) return `components.${missing} is required.`;
  if (value.version !== 1) return 'components.version must be 1.';
  if (!['RETAIL', 'FOOD_BEVERAGE'].includes(category)) return 'Storefront components are not available for this business category.';
  for (const [field, allowed] of Object.entries(COMPONENTS)) if (!allowed.includes(value[field])) return `components.${field} must be one of: ${allowed.join(', ')}.`;
  return null;
}

export function normalizeExperience(input, category) {
  const o = OPTIONS[category] || OPTIONS.DEFAULT;
  const raw = input || {};
  const presentation = raw.presentation && !presentationProblem(raw.presentation, category) ? raw.presentation : null;
  const context = (key) => o.context[key] && bool(raw.customerContext?.[key], true);
  return {
    schemaVersion: 1,
    preset: o.preset,
    navigation: { mode: oneOf(raw.navigation?.mode, o.modes), showProgress: bool(raw.navigation?.showProgress, true), allowDirectJump: false },
    detail: {
      presentation: oneOf(raw.detail?.presentation, o.details),
      showGallery: bool(raw.detail?.showGallery, true), showSpecifications: bool(raw.detail?.showSpecifications, true),
      showOptions: bool(raw.detail?.showOptions, true), showQuantity: bool(raw.detail?.showQuantity, true),
    },
    customerContext: { enabled: bool(raw.customerContext?.enabled, true), tableNumber: context('tableNumber'), serviceMode: context('serviceMode'), passenger: context('passenger') },
    commit: { style: oneOf(raw.commit?.style, o.commits), persistentTray: o.tray && bool(raw.commit?.persistentTray, true) },
    motion: { tempo: TEMPOS.includes(raw.motion?.tempo) ? raw.motion.tempo : 'BALANCED', reducedMotionSafe: true },
    ...(raw.welcome ? { welcome: raw.welcome } : {}),
    ...(raw.welcome && ['center', 'left'].includes(raw.welcomePlacement) ? { welcomePlacement: raw.welcomePlacement } : {}),
    ...(presentation ? { presentation } : {}),
    ...(presentation && !stylingProblem(raw.styling, presentation.template) ? { styling: raw.styling } : {}),
    ...(presentation && !componentsProblem(raw.components, category) ? { components: raw.components, ...(raw.sections ? { sections: raw.sections } : {}) } : {}),
  };
}

/** `draft` is the storefront stand-in's own: { updatedAt(), touch() }, as both settings live in one row. */
export function experienceRoutes(q, who, draft) {
  const type = q.get('type') || 'RESTAURANT';
  const category = CATEGORY[type] || 'OTHER';
  const key = `standin:experience:${type}`;
  if (q.has('fresh')) window.localStorage.removeItem(key);
  const saved = () => JSON.parse(window.localStorage.getItem(key) || 'null');
  const allowed = (answer) => (match, body) => (!who || who.holds('storefront.manage')
    ? answer(body)
    : { status: 403, body: { success: false, message: 'You do not have permission to perform this action. Required: storefront.manage', requiredPermission: 'storefront.manage' } });
  const pattern = /^\/api\/storefront\/me\/experience$/;
  return [
    { verb: 'GET', pattern: /^\/api\/storefront\/biz-1\/fulfilment-options$/, feed: 'fulfilment-options',
      answer: () => ({ status: 200, body: { success: true, options: { pickup: true, delivery: false } } }) },
    { verb: 'GET', pattern, feed: 'experience', answer: allowed(() => {
      const o = OPTIONS[category] || OPTIONS.DEFAULT;
      return { status: 200, body: { success: true, data: {
        category,
        blueprint: normalizeExperience(saved(), category),
        draftUpdatedAt: draft.updatedAt(),
        defaults: normalizeExperience(null, category),
        presets: Object.fromEntries(Object.values(OPTIONS).map(({ preset }) => [preset, preset])),
        categoryOptions: { navigationModes: o.modes, detailPresentations: o.details, commitStyles: o.commits, customerContext: o.context, persistentTray: o.tray },
        navigationModes: ['CONTEXTUAL', 'FLOOR_TRAVERSE', 'AISLE_TRAVERSE', 'JOURNEY_TIMELINE'],
        detailPresentations: ['MORPH', 'DISH_DOSSIER', 'PRODUCT_DOSSIER', 'ROOM_DOSSIER', 'SEAT_DOSSIER', 'SERVICE_DOSSIER'],
        motionTempos: TEMPOS,
        commitStyles: ['MATERIAL', 'PAPER_RIP', 'LIFT_INTO_TRAY'],
      } } };
    }) },
    { verb: 'PUT', pattern, feed: 'experience-save', answer: allowed(({ expectedUpdatedAt, ...input }) => {
      if (!expectedUpdatedAt) {
        return { status: 428, body: { success: false, code: 'EXPECTED_UPDATED_AT_REQUIRED', message: 'Name the draft version these settings were made from (expectedUpdatedAt). Load the experience settings again.' } };
      }
      if (expectedUpdatedAt !== draft.updatedAt()) {
        return { status: 409, body: { success: false, code: 'STOREFRONT_DRAFT_STALE', message: 'Draft was modified by another editor or is no longer available. Refresh before retrying.' } };
      }
      // Left out keeps the stored layout, null clears it, anything else must be valid.
      if (input.welcome === undefined) {
        input = { ...input, welcome: saved()?.welcome };
      } else if (input.welcome !== null) {
        const w = input.welcome;
        if (Object.keys(w).length !== 4 || w.version !== 1 || !['signature', 'curtain'].includes(w.template)
            || !['brand', 'logo'].includes(w.palette) || !['settle', 'reveal'].includes(w.motion)) {
          return { status: 400, body: { success: false, code: 'INVALID_WELCOME', message: 'Invalid business welcome.' } };
        }
      }
      if (input.welcomePlacement != null && !['center', 'left'].includes(input.welcomePlacement)) {
        return { status: 400, body: { success: false, code: 'INVALID_WELCOME', message: 'Invalid logo placement.' } };
      }
      if (input.welcome && input.welcomePlacement === undefined) input.welcomePlacement = saved()?.welcomePlacement;
      if (input.presentation) {
        const problem = presentationProblem(input.presentation, category);
        if (problem) return { status: 400, body: { success: false, code: 'INVALID_PRESENTATION', message: problem } };
      } else if (input.presentation === undefined) {
        input = { ...input, presentation: saved()?.presentation };
      }
      // The same three answers for its styling, checked against the layout this save ends with.
      if (input.styling === undefined) {
        input = { ...input, styling: saved()?.styling };
      } else if (input.styling !== null) {
        const problem = stylingProblem(input.styling, input.presentation?.template);
        if (problem) return { status: 400, body: { success: false, code: 'INVALID_STYLING', message: problem } };
      }
      if (input.components === undefined) {
        input = { ...input, components: saved()?.components };
      } else if (input.components !== null) {
        const problem = componentsProblem(input.components, category);
        if (problem) return { status: 400, body: { success: false, code: 'INVALID_COMPONENTS', message: problem } };
      }
      if (input.sections === undefined) input = { ...input, sections: saved()?.sections };
      const blueprint = normalizeExperience(input, category);
      window.localStorage.setItem(key, JSON.stringify(blueprint));
      draft.touch();
      return { status: 200, body: { success: true, data: blueprint, draftUpdatedAt: draft.updatedAt(), message: 'Experience settings saved to the storefront draft. Publish the storefront to make them live.' } };
    }) },
  ];
}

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

export function normalizeExperience(input, category) {
  const o = OPTIONS[category] || OPTIONS.DEFAULT;
  const raw = input || {};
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
      const blueprint = normalizeExperience(input, category);
      window.localStorage.setItem(key, JSON.stringify(blueprint));
      draft.touch();
      return { status: 200, body: { success: true, data: blueprint, draftUpdatedAt: draft.updatedAt(), message: 'Experience settings saved to the storefront draft. Publish the storefront to make them live.' } };
    }) },
  ];
}

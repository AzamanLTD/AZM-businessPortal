// src/services/storefrontApi.js
// All authenticated endpoints use /me/* — the backend resolves businessProfileId from the JWT.
// Public endpoints use /:businessProfileId/* for unauthenticated access.
import { request } from '@/lib/apiCore';
import { workplaceRequest } from '@/lib/workplaceRequest';
import { validPlacement, validWelcome } from '@/lib/storefrontWelcome';

const BASE = '/api/storefront';

// Backend wraps responses in { success, data } — unwrap transparently
const unwrapped = (send) => async (path, options) => {
  const response = await send(path, options);
  return response?.data !== undefined ? response.data : response;
};

// An admin acts on the business chosen in this browser: every request carries
// that choice, over anything the caller names. If it changed (in another tab)
// while a page was still open, that page's work must not go to the new one.
function currentEditor() {
  try {
    const stored = localStorage.getItem('biz_user');
    if (!stored) return null;
    const id = JSON.parse(stored)?.id;
    if (id != null) return String(id);
  } catch { /* Unreadable identity must never match a previous session. */ }
  return Symbol('unknown editor');
}

function stillChosen(businessId, editor) {
  if (currentEditor() !== editor) {
    throw new Error('Nothing was sent because the signed-in person changed. Open the editor again.');
  }
  let chosen = null;
  try { chosen = localStorage.getItem('admin_selected_biz'); } catch { /* no storage: no choice to check */ }
  if (chosen && chosen !== businessId) {
    throw new Error('Nothing was sent: another business has since been chosen in this browser. Go back to this one to continue.');
  }
}

const endpoints = (send, sfRequest = unwrapped(send)) => ({
  // ── PUBLIC (no auth — uses businessProfileId in URL) ──────────────────────
  /** Render the published storefront for a business (used by Flutter + public web) */
  getPublishedLayout: (businessProfileId) =>
    sfRequest(`${BASE}/${businessProfileId}/render`),

  // The public render can still be cached after a collaborator replaces
  // the publication. Verify the workplace's current record alongside it.
  confirmPublishedLayout: async (businessProfileId) => {
    const editor = currentEditor();
    const [render, published, listing] = await Promise.all([
      send(`${BASE}/${encodeURIComponent(businessProfileId)}/render`, { cache: 'no-store' }),
      send(`${BASE}/me/published`, { cache: 'no-store' }),
      send(`${BASE}/${encodeURIComponent(businessProfileId)}/products`, { cache: 'no-store' }),
    ]);
    // A second tab may have switched workplaces during the slower read.
    stillChosen(businessProfileId, editor);
    if (render?.success !== true || !render.data?.layout || published?.success !== true
      || published.data?.status !== 'PUBLISHED' || published.data.businessProfileId !== businessProfileId
      || !published.data.layoutJson) return null;
    // The collection reader compares publication times, even when a later
    // version keeps the same tile and product order. Do not share a link
    // while the render cache is still catching up to the publication.
    const stamp = published.data.publishedAt;
    if (typeof stamp !== 'string' || !Number.isFinite(Date.parse(stamp))
      || render.data.publishedAt !== stamp) return null;
    const shop = listing?.data?.business;
    if (listing?.success !== true || listing.data?.hasStorefront !== true || listing.data.publishedAt !== stamp
      || shop?.id !== businessProfileId || shop.category !== render.data.business?.category
      || shop.isPubliclyDiscoverable !== true || shop.storefrontDisabled !== false || shop.isPausedByOwner !== false) return null;
    return { render: render.data, published: published.data, catalogue: listing.data };
  },

  /** Public theme tokens for web ordering integration */
  getPublicTheme: (businessProfileId) =>
    sfRequest(`${BASE}/${businessProfileId}/public-theme`),

  /** Public category-native experience contract */
  getPublicExperience: (businessProfileId) =>
    sfRequest(`${BASE}/${businessProfileId}/experience`),

  // ── CATALOG (public, no businessId needed) ─────────────────────────────────
  listThemes:    (category) => sfRequest(`${BASE}/themes${category ? `?category=${category}` : ''}`),
  listWidgets:   (category) => sfRequest(`${BASE}/widgets${category ? `?category=${category}` : ''}`),
  listTemplates: (category) => sfRequest(`${BASE}/templates${category ? `?category=${category}` : ''}`),

  // ── AUTHENTICATED — /me/* (JWT resolves businessProfileId) ─────────────────
  /** Get or create the draft layout for the authenticated business */
  getDraft: () => sfRequest(`${BASE}/me/draft`),

  /** Save the current draft (PUT) */
  saveDraft: (layoutJson, themeId, expectedUpdatedAt) =>
    sfRequest(`${BASE}/me/draft`, {
      method: 'PUT',
      body: JSON.stringify({ layoutJson, themeId, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}) }),
    }),

  /** Publish the draft using the transactional compare-and-swap publish boundary. */
  publish: (expectedUpdatedAt) =>
    sfRequest(`${BASE}/me/publish-safe`, {
      method: 'POST',
      body: JSON.stringify(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
    }),

  /** Get version history */
  getHistory: (limit) => sfRequest(`${BASE}/me/history${limit ? `?limit=${limit}` : ''}`),

  /** Revert draft to a previous version while protecting the current snapshot. */
  revertToVersion: (versionId, expectedUpdatedAt) =>
    sfRequest(`${BASE}/me/revert`, {
      method: 'POST',
      body: JSON.stringify({ versionId, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}) }),
    }),

  /** Apply a template while protecting the current draft snapshot. */
  applyTemplate: (templateId, expectedUpdatedAt) =>
    sfRequest(`${BASE}/me/apply-template`, {
      method: 'POST',
      body: JSON.stringify({ templateId, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}) }),
    }),

  /** Check AZM staking eligibility / tier */
  checkEligibility: () => sfRequest(`${BASE}/me/eligibility`),

  /** Record a storefront analytics event */
  recordEvent: (eventType, metadata) =>
    sfRequest(`${BASE}/me/analytics`, {
      method: 'POST',
      body: JSON.stringify({ eventType, metadata }),
    }),

  /** Get aggregated storefront analytics (business owner view) */
  getAnalytics: (days = 30) => sfRequest(`${BASE}/me/analytics?days=${days}`),

  /** Upload media for a tile (multipart) */
  uploadMedia: (formData) =>
    sfRequest(`${BASE}/me/media`, {
      method: 'POST',
      headers: {}, // let browser set Content-Type with boundary
      body: formData,
    }),

  // ── EXPERIENCE STUDIO ─────────────────────────────────────────────────────
  /**
   * The business's effective experience settings:
   * { category, blueprint, draftUpdatedAt, defaults, presets, navigationModes, ... }.
   * draftUpdatedAt is the version of the draft these settings belong to.
   * (Removed by mistake in 0885c0b0; the Studio page could not load without it.)
   */
  getExperience: () => sfRequest(`${BASE}/me/experience`),

  /**
   * Save the blueprint through PUT /me/experience: the server normalizes it
   * for the business's category and writes it into the draft's layout in a
   * locked transaction, keeping the tiles. `expectedUpdatedAt` is the
   * draftUpdatedAt the settings were loaded with, so a save on top of another
   * editor's newer draft is a 409. (It used to be read again just before the
   * save, which always named the newest draft and so refused nothing.)
   * Returns the settings as saved with their new version.
   */
  saveExperience: async (blueprint, expectedUpdatedAt) => {
    if (!expectedUpdatedAt) {
      throw new Error('Nothing was saved: the version of these settings is not known. Load Experience Studio again.');
    }
    if (!validPlacement(blueprint.welcomePlacement) || (blueprint.welcome !== undefined && !validWelcome(blueprint.welcome, blueprint.schemaVersion))) {
      throw new Error('This business welcome has unsupported settings. Reload Experience Studio before saving.');
    }
    const answer = await send(`${BASE}/me/experience`, {
      method: 'PUT',
      body: JSON.stringify({ ...blueprint, expectedUpdatedAt }),
    });
    if (answer?.success !== true || !answer.data || typeof answer.data !== 'object' || Array.isArray(answer.data) || !answer.draftUpdatedAt) {
      throw new Error('Azaman could not confirm this save. Your changes are still here. Save again to check.');
    }
    return { blueprint: answer.data, draftUpdatedAt: answer.draftUpdatedAt };
  },
});

export const storefrontApi = {
  ...endpoints(request),

  /** The same calls for one business, named on every request (x-azaman-business). */
  at: (businessId) => {
    if (!businessId) return storefrontApi;
    const editor = currentEditor();
    const send = workplaceRequest(request, businessId);
    return endpoints((path, options) => { stillChosen(businessId, editor); return send(path, options); });
  },
};

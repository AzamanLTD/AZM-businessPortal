/**
 * Where this portal starts before anyone has chosen a look.
 *
 * The one file of the look engine that differs between portals. Here, the
 * business portal: a new business starts in the neutral `ink` look (black and
 * white on stone paper) and chooses its own colour from there. The colour of
 * its trade is no longer the starting point.
 *
 * This only decides what a business sees while it has saved no look of its
 * own. A look a business already saved (businessMeta.portalLook) is read as it
 * was stored and is never replaced by this default.
 */
export const HOUSE_LOOK = 'ink';

/** No kind of business has a colour of its own to start in. */
export const LOOK_FOR_TYPE = {};

import { storefrontApi } from '@/services/storefrontApi';

/** The storefront API for the business on screen: every request names it. */
export const storefrontAt = (businessId) => storefrontApi.at?.(businessId) ?? storefrontApi;

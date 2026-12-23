import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { formatPrice } from './RetailCollectionBoxPreview';

describe('RetailCollectionBoxPreview contract', () => {
  it('uses the shared measured token scale and mirrors retail product fields', () => {
    const source = fs.readFileSync(
      path.resolve('src/components/storefront/RetailCollectionBoxPreview.jsx'),
      'utf8',
    );

    expect(source).toContain("STOREFRONT_STUDIO_TOKENS.layout.retailCollection");
    expect(source).toContain('toPreviewPx(retailTokens.rowHeightDp)');
    expect(source).toContain('toPreviewPx(retailTokens.cardWidthDp)');
    expect(source).toContain('product?.priceGhs');
    expect(source).toContain('product.imageUrls?.[0]');
    expect(source).toContain("product.available !== false && product.isActive !== false");
    expect(source).toContain('slice(0, 6)');
  });
});

describe('RetailCollectionBoxPreview prices', () => {
  it('shows the server\'s cedi price, and never a converted or dollar figure for one held only in dollars', () => {
    expect(formatPrice({ priceGhs: '45.50' })).toBe('GH₵ 45.50');
    expect(formatPrice({ price: 12, currency: 'GHS' })).toBe('GH₵ 12.00');
    expect(formatPrice({ priceUsdc: 12 })).toBe('Price unavailable');
    expect(formatPrice({ price: 12, currency: 'USDC' })).toBe('Price unavailable');
    expect(formatPrice({ price: null, available: false })).toBe('Currently unavailable');
  });
});

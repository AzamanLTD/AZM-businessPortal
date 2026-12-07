// Every place a link, image, video or CSS background is built from data the
// portal did not write goes through src/lib/safeUrl.js: the tile settings
// preview, the phone preview's hero background, and the invoice PDF's logo.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { cssUrl } from './safeUrl';
import { generateInvoicePDF } from './invoicePdf';
import TileConfigPanel from '@/components/storefront/TileConfigPanel';
import StorefrontPhonePreview from '@/components/storefront/StorefrontPhonePreview';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('cssUrl', () => {
  it('quotes a safe image source so nothing in it can end the url() early', () => {
    expect(cssUrl('https://cdn.example/a.png')).toBe('url("https://cdn.example/a.png")');
    const sneaky = cssUrl('data:image/png;base64,AA");background:url("https://evil.example/t.png');
    expect(sneaky.startsWith('url("data:image/png;base64,AA\\22 ')).toBe(true);
    // One url(), one closing quote: the quote inside was escaped, not kept.
    expect(sneaky.match(/(?<!\\)"/g)).toHaveLength(2);
  });
  it.each(['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,<b>', '/relative.png', '', null, 7])('gives nothing for %j', (value) => {
    expect(cssUrl(value)).toBeNull();
  });
});

describe('the tile settings preview', () => {
  const panel = (mediaUrl) => render(
    <TileConfigPanel
      tile={{ id: 't1', widgetType: 'hero_header', props: { mediaUrl } }}
      widget={{ displayName: 'Hero', configSchema: { properties: { mediaUrl: { type: 'string' } } } }}
      onUpdate={() => {}} onRemove={() => {}}
    />,
  );

  it.each(['javascript:alert(1)', 'javascript:alert(1)//clip.mp4', 'data:text/html,<script>alert(1)</script>'])('shows no image or video for %j', (url) => {
    const { container } = panel(url);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('video')).toBeNull();
  });

  it('previews a safe image and a safe video', () => {
    const image = panel('https://cdn.example/banner.jpg');
    expect(image.container.querySelector('img').getAttribute('src')).toBe('https://cdn.example/banner.jpg');
    image.unmount();
    const video = panel('https://cdn.example/clip.mp4');
    expect(video.container.querySelector('video').getAttribute('src')).toBe('https://cdn.example/clip.mp4');
  });
});

describe('the phone preview hero', () => {
  const hero = (mediaUrl, business) => render(
    <StorefrontPhonePreview
      draft={{ layoutJson: { tiles: [{ id: 'h1', widgetType: 'hero_header', position: { row: 0 }, props: { mediaUrl, title: 'Welcome' } }] } }}
      theme={{ name: 'T', tokenSet: {} }} business={business} businessType="RETAIL"
    />,
  );

  it('never writes an unsafe media URL into the background', () => {
    const { container } = hero('javascript:alert(1)');
    expect(container.innerHTML).not.toMatch(/javascript:/i);
  });

  it('an unsafe media URL leaves the cover photo in its place', () => {
    const { container } = hero('javascript:alert(1)', { coverPhotoUrl: 'https://cdn.example/cover.jpg' });
    expect(container.querySelector('img[src="https://cdn.example/cover.jpg"]')).not.toBeNull();
  });

  it('a safe media URL is the background, quoted', () => {
    const { container } = hero('https://cdn.example/hero.jpg');
    expect(container.innerHTML).toContain('url(&quot;https://cdn.example/hero.jpg&quot;)');
  });
});

describe('the invoice PDF logo', () => {
  const printed = (logoUrl) => {
    const written = [];
    vi.spyOn(window, 'open').mockImplementation(() => ({ document: { write: (html) => written.push(html), close: () => {} } }));
    generateInvoicePDF(
      { id: 'inv-1', invoiceRef: 'INV-1', status: 'SENT', subtotalUsdc: 1, billTotalUsdc: 1, lineItems: [], customer: { username: 'ama' } },
      { businessName: 'Chef Abby', logoUrl },
      { rate: 12.5 },
    );
    return written.join('');
  };

  it('prints a logo only from a URL the one helper accepts', () => {
    // Starts with "https://", so a prefix check passed it; it is not a URL.
    expect(printed('https://[not a host/logo.png')).not.toContain('class="biz-logo"');
    expect(printed('javascript:alert(1)')).not.toContain('class="biz-logo"');
    expect(printed('  https://cdn.example/logo.png')).toContain('src="https://cdn.example/logo.png"');
  });
});

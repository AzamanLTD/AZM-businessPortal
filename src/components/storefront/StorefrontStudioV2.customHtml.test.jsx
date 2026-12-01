// The Studio's stage shows a custom HTML block through the phone preview,
// which cleans it once (inside the sandboxed iframe's document). The Studio
// used to clean it first as well: cleaning lengthens the HTML (full URLs,
// rel="noopener noreferrer"), and the second pass cut that longer text at 500
// characters again, so the end of what was saved was never shown.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/instrument', () => ({
  Card: ({ className, children }) => <div className={className}>{children}</div>,
  // The Studio's own chrome (toolbar buttons, a tag); not under test here.
  // eslint-disable-next-line no-unused-vars
  Button: ({ icon, iconOnly, variant, size, children, ...props }) => <button type="button" {...props}>{children}</button>,
  Tag: ({ children }) => <span>{children}</span>,
}));
vi.mock('./RetailCollectionBoxPreview', () => ({ default: () => <div data-testid="retail-preview" /> }));

// The draft as the stage hands it to the preview: one custom HTML tile.
const LINKS = Array.from({ length: 8 }, (_, i) => `<a href="https://a.example" target="_blank">link ${i}</a>`).join('');
const SAVED = `${LINKS}<p>THE-END</p>`;
vi.mock('@/lib/storefrontStudioRuntimeAdapter', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    studioDocumentToRuntimeDraft: (draft) => ({
      ...(draft || {}),
      layoutJson: { tiles: [{ id: 'html-1', widgetType: 'custom_html', position: { row: 0, col: 0, rowSpan: 2, colSpan: 4 }, props: { html: SAVED } }] },
    }),
  };
});

const { default: StorefrontStudioV2 } = await import('./StorefrontStudioV2');

const draft = {
  themeName: 'Test theme',
  layoutJson: {
    experience: {
      schemaVersion: 2,
      pages: [{ id: 'home', name: 'Home', slug: '/', root: [] }],
      nodes: {}, theme: { tokens: {} }, navigation: {}, assets: [],
    },
  },
};

describe('a custom HTML block on the Studio stage', () => {
  it('shows all of the saved content the cleaner keeps', () => {
    // Short enough to be kept whole; longer than 500 characters once cleaned.
    expect(SAVED.length).toBeLessThan(500);
    render(<StorefrontStudioV2 draft={draft} saveDraft={() => {}} business={{ businessName: 'Biz', name: 'Biz' }} onClose={() => {}} />);
    const srcdoc = screen.getByTestId('custom-html-preview').getAttribute('srcdoc');
    expect(srcdoc).toContain('<p>THE-END</p>');
    expect(srcdoc.match(/rel="noopener noreferrer"/g)).toHaveLength(8);
  });
});

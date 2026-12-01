import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import StorefrontPhonePreview from './StorefrontPhonePreview';

function renderWithHtml(html) {
  const draft = { layoutJson: { tiles: [{ id: 't1', widgetType: 'custom_html', position: { row: 0 }, props: { html } }] } };
  return render(<StorefrontPhonePreview draft={draft} theme={{ name: 'T', tokenSet: {} }} businessType="RETAIL" />);
}

describe('StorefrontPhonePreview custom HTML', () => {
  it('renders draft HTML only inside a script-less, origin-less sandboxed iframe', () => {
    const { container, getByTestId } = renderWithHtml('<section><img src=x onerror="window.__xss=1"></section><p>Hello</p>');
    const frame = getByTestId('custom-html-preview');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('sandbox')).toBe('');
    const srcdoc = frame.getAttribute('srcdoc');
    expect(srcdoc).toContain('<p>Hello</p>');
    expect(srcdoc).not.toContain('onerror');
    // Nothing from the draft is placed in the portal's own DOM.
    expect(container.querySelector('img[onerror]')).toBeNull();
    expect([...container.querySelectorAll('p')].some((p) => p.textContent === 'Hello')).toBe(false);
    expect(window.__xss).toBeUndefined();
  });
});

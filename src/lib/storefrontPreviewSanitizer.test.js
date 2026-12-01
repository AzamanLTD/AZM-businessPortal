import { describe, expect, it } from 'vitest';
import { buildSandboxedPreviewDocument, safePreviewUrl, sanitizeStorefrontPreviewHtml } from './storefrontPreviewSanitizer';

// Parses the sanitizer's output and reports anything that could run or load
// something unsafe, so each bypass is judged on the resulting tree rather than
// on substrings.
function dangers(output) {
  const doc = new DOMParser().parseFromString(`<div id="root">${output}</div>`, 'text/html');
  const found = [];
  for (const el of doc.getElementById('root').querySelectorAll('*')) {
    const tag = el.localName;
    if (!['a', 'b', 'br', 'code', 'div', 'em', 'h1', 'h2', 'h3', 'i', 'img', 'li', 'ol', 'p', 'small', 'span', 'strong', 'u', 'ul'].includes(tag)) {
      found.push(`tag:${tag}`);
    }
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') found.push(`ns:${el.namespaceURI}`);
    for (const attr of el.attributes) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) found.push(`handler:${name}`);
      if (['style', 'srcdoc', 'formaction', 'srcset', 'xlink:href', 'action', 'class', 'id'].includes(name)) found.push(`attr:${name}`);
      if (name === 'href' || name === 'src') {
        if (!/^(https?:|mailto:)/.test(attr.value)) found.push(`url:${attr.value}`);
      }
    }
  }
  return found;
}

const BYPASSES = [
  ['nested disallowed container hides an image handler', '<section><img src=x onerror="alert(1)"></section>'],
  ['disallowed container hides a javascript link', '<form><a href="javascript:alert(1)">x</a></form>'],
  ['two levels of disallowed containers', '<article><section><div><img src="https://a.example/x.png" onerror=alert(1)></div></section></article>'],
  ['disallowed container inside an allowed one', '<div><form action="javascript:alert(1)"><button formaction="javascript:alert(1)">x</button><a href="javascript:alert(2)">y</a></form></div>'],
  ['entity-encoded javascript scheme', '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">x</a>'],
  ['hex entity tab inside the scheme', '<a href="jav&#x09;ascript:alert(1)">x</a>'],
  ['mixed case scheme', '<a href="JaVaScRiPt:alert(1)">x</a>'],
  ['leading whitespace and control characters', '<a href=" \u0001javascript:alert(1)">x</a>'],
  ['newline inside the scheme', '<a href="java\nscript:alert(1)">x</a>'],
  ['vbscript and data schemes', '<a href="vbscript:msgbox(1)">x</a><img src="data:image/svg+xml,<svg onload=alert(1)>"><a href="data:text/html,<script>alert(1)</script>">y</a>'],
  ['svg onload', '<svg onload="alert(1)"><circle r="5"/></svg>'],
  ['svg hidden in a disallowed wrapper', '<section><svg><script>alert(1)</script><a xlink:href="javascript:alert(1)"><text>x</text></a></svg></section>'],
  ['math element', '<math><mtext><img src=x onerror=alert(1)></mtext><maction actiontype="statusline" xlink:href="javascript:alert(1)">x</maction></math>'],
  ['iframe srcdoc', '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
  ['a with xlink:href', '<a xlink:href="javascript:alert(1)" href="javascript:alert(2)">x</a>'],
  ['img srcset', '<img srcset="javascript:alert(1) 1x, https://a.example/x.png 2x" src="https://a.example/x.png">'],
  ['style with @import', '<style>@import url("https://evil.example/x.css");</style><p>hi</p>'],
  ['style with expression', '<style>p{width:expression(alert(1))}</style><p style="width:expression(alert(1));background:url(javascript:alert(1))">hi</p>'],
  ['script tag', '<script>alert(1)</script><p>ok</p>'],
  ['noscript mutation trick', '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>'],
  ['template content', '<template><img src=x onerror=alert(1)></template>'],
  ['object and embed', '<object data="javascript:alert(1)"></object><embed src="javascript:alert(1)">'],
  ['event handler on an allowed tag', '<div onclick="alert(1)" onmouseover="alert(2)"><span ONFOCUS="alert(3)">x</span></div>'],
  ['comment breaking out', '<!--><img src=x onerror=alert(1)>-->'],
  ['unclosed tags', '<p><a href="https://ok.example"><img src=x onerror=alert(1)'],
  ['link and meta tags', '<link rel="stylesheet" href="https://evil.example/x.css"><meta http-equiv="refresh" content="0;url=javascript:alert(1)">'],
  ['form controls', '<form><input type="image" src=x onerror=alert(1)><textarea><img src=x onerror=alert(1)></textarea></form>'],
  ['base tag', '<base href="javascript:alert(1)//"><a href="https://ok.example">x</a>'],
];

describe('sanitizeStorefrontPreviewHtml', () => {
  it.each(BYPASSES)('leaves nothing runnable: %s', (_name, input) => {
    const output = sanitizeStorefrontPreviewHtml(input, 2000);
    expect(dangers(output)).toEqual([]);
    expect(output.toLowerCase()).not.toMatch(/javascript:|vbscript:|onerror\s*=|onload\s*=|<script|<svg|<math|<iframe|<style|expression\(/);
  });

  it('cleans a disallowed container before keeping its content', () => {
    // The bypass the review found: the wrapper used to be dropped before its
    // children were checked, then the children were kept unchecked.
    const output = sanitizeStorefrontPreviewHtml('<section><img src="https://a.example/x.png" onerror="alert(1)"> text</section>');
    expect(output).toBe('<img src="https://a.example/x.png"> text');
  });

  it('removes executable elements and inline event handlers', () => {
    const result = sanitizeStorefrontPreviewHtml(
      '<div onclick="alert(1)"><script>alert(2)</script><img src="https://example.com/a.png" onerror="alert(3)"></div>',
    );

    expect(result).toBe('<div><img src="https://example.com/a.png"></div>');
  });

  it('keeps only http, https and mailto links', () => {
    const result = sanitizeStorefrontPreviewHtml(
      '<a href="javascript:alert(1)">bad</a><a href="https://example.com">good</a><a href="tel:+233000000000">call</a><a href="mailto:test@example.com">mail</a><a href="/relative">rel</a>',
    );

    expect(result).not.toContain('javascript:');
    expect(result).toContain('href="https://example.com/"');
    expect(result).toContain('href="mailto:test@example.com"');
    expect(result).not.toContain('tel:');
    expect(result).not.toContain('/relative');
    expect(result).toContain('call');
  });

  it('forces rel on links that open a new window and drops other targets', () => {
    const result = sanitizeStorefrontPreviewHtml('<a href="https://a.example" target="_blank" rel="opener">x</a><a href="https://b.example" target="_top">y</a>');
    expect(result).toContain('<a href="https://a.example/" target="_blank" rel="noopener noreferrer">x</a>');
    expect(result).toContain('<a href="https://b.example/">y</a>');
  });

  it('preserves safe text structure but strips unsupported tags', () => {
    const result = sanitizeStorefrontPreviewHtml('<p>Hello <strong>world</strong></p><iframe src="https://evil.example"></iframe><span>!</span>');

    expect(result).toBe('<p>Hello <strong>world</strong></p><span>!</span>');
  });

  it('keeps markup-looking text as text', () => {
    const result = sanitizeStorefrontPreviewHtml('<p>5 &lt; 6 &amp; &lt;img src=x onerror=alert(1)&gt;</p>');
    expect(result).toBe('<p>5 &lt; 6 &amp; &lt;img src=x onerror=alert(1)&gt;</p>');
  });
});

describe('safePreviewUrl', () => {
  it('accepts only absolute http, https and mailto URLs', () => {
    expect(safePreviewUrl('https://a.example/x')).toBe('https://a.example/x');
    expect(safePreviewUrl('HTTP://A.example')).toBe('http://a.example/');
    expect(safePreviewUrl('mailto:a@b.example')).toBe('mailto:a@b.example');
    for (const bad of ['javascript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', '/x', 'x', '', null, 'tel:1']) {
      expect(safePreviewUrl(bad)).toBeNull();
    }
  });
});

describe('buildSandboxedPreviewDocument', () => {
  it('wraps the cleaned HTML with a policy that allows no script', () => {
    const doc = buildSandboxedPreviewDocument('<section><img src=x onerror="alert(1)"></section><p>Hi</p>', { fontSizePx: 9.8, color: '#123456', lineHeight: 1.4 });
    expect(doc).toContain("default-src 'none'");
    expect(doc).not.toContain('onerror');
    expect(doc).toContain('<p>Hi</p>');
    expect(doc).toContain('font-size:9.8px');
    expect(doc).toContain('color:#123456');
  });

  it('refuses a theme colour that could break out of the style block', () => {
    const doc = buildSandboxedPreviewDocument('<p>x</p>', { color: 'red}</style><script>alert(1)</script>' });
    expect(doc).not.toContain('<script>');
    expect(doc).toContain('color:#111');
  });
});

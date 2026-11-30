// src/lib/storefrontPreviewSanitizer.js
// Small, dependency-free sanitizer for the Business Portal's editor preview.
// This is deliberately stricter than the customer renderer's final sanitizer:
// preview HTML is untrusted draft content and must never execute script/event
// handlers or load unsafe URL schemes inside the portal.
//
// How it works: the draft is parsed into an inert document, then a NEW tree is
// built from it. Only allowlisted HTML elements are created, only allowlisted
// attributes are copied (after their values are checked), and text is copied
// as text. A disallowed container (section, form, article...) is not copied,
// but its children are cleaned by the same rules and kept. Elements whose
// content is itself code or markup (script, style, iframe, svg, math...) are
// dropped with everything inside them. Nothing from the source tree is moved
// across unchecked, so a disallowed wrapper can no longer smuggle its children
// past the checks.
//
// The preview also renders the result inside a sandboxed iframe with no
// script permission (see buildSandboxedPreviewDocument), so a case this
// sanitizer misses still cannot run.

import { safeUrl } from './safeUrl';

const HTML_NS = 'http://www.w3.org/1999/xhtml';

const ALLOWED_TAGS = new Set([
  'a', 'b', 'br', 'code', 'div', 'em', 'h1', 'h2', 'h3', 'i', 'img',
  'li', 'ol', 'p', 'small', 'span', 'strong', 'u', 'ul',
]);

// Dropped together with everything inside them: their content is code, raw
// text, another document, or foreign markup (SVG/MathML) whose parsing rules
// differ from HTML.
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'param', 'template', 'noscript', 'noembed', 'noframes', 'xmp', 'plaintext',
  'textarea', 'title', 'select', 'option', 'button', 'input', 'svg', 'math',
  'link', 'meta', 'base', 'head', 'video', 'audio', 'source', 'track',
  'canvas', 'portal', 'picture',
]);

const ALLOWED_ATTRIBUTES = {
  a: new Set(['href', 'title', 'target']),
  img: new Set(['src', 'alt', 'width', 'height']),
};

const MAX_DEPTH = 32;

// Returns the normalised absolute URL when it is http(s) or mailto, else null.
// http(s) is the portal's one check (src/lib/safeUrl.js); a draft may also
// link to an email address. The attribute value arrives entity-decoded from
// the parser; the WHATWG URL parser then strips the tabs, newlines and control
// characters a browser would ignore, so "jav&#x09;ascript:" and
// " JaVaScRiPt:" are both seen as the javascript: scheme and refused.
// Relative URLs are refused too.
export function safePreviewUrl(value) {
  const web = safeUrl(value);
  if (web) return web;
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'mailto:' ? url.href : null;
  } catch (_) {
    return null;
  }
}

function cleanAttributes(source, target, tag) {
  const allowed = ALLOWED_ATTRIBUTES[tag];
  if (!allowed) return;
  for (const attribute of [...source.attributes]) {
    // Namespaced attributes (xlink:href, xml:base...) are never copied.
    if (attribute.namespaceURI) continue;
    const name = attribute.name.toLowerCase();
    if (!allowed.has(name)) continue;
    const value = attribute.value;
    if (name === 'href' || name === 'src') {
      const safe = safePreviewUrl(value);
      if (safe) target.setAttribute(name, safe);
    } else if (name === 'width' || name === 'height') {
      if (/^\d{1,4}$/.test(value.trim())) target.setAttribute(name, value.trim());
    } else if (name === 'target') {
      if (value.trim().toLowerCase() === '_blank') target.setAttribute('target', '_blank');
    } else {
      target.setAttribute(name, value);
    }
  }
  if (tag === 'a' && target.getAttribute('target') === '_blank') {
    target.setAttribute('rel', 'noopener noreferrer');
  }
}

function cleanChildren(source, target, outDoc, depth) {
  if (depth > MAX_DEPTH) return;
  for (const node of [...source.childNodes]) {
    if (node.nodeType === 3) {
      target.appendChild(outDoc.createTextNode(node.data));
      continue;
    }
    if (node.nodeType !== 1) continue; // comments, processing instructions
    if (node.namespaceURI !== HTML_NS) continue; // SVG / MathML
    const tag = node.localName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) continue;
    if (ALLOWED_TAGS.has(tag)) {
      const clean = outDoc.createElement(tag);
      cleanAttributes(node, clean, tag);
      cleanChildren(node, clean, outDoc, depth + 1);
      target.appendChild(clean);
    } else {
      // Disallowed wrapper: keep its (cleaned) content, not the wrapper.
      cleanChildren(node, target, outDoc, depth + 1);
    }
  }
}

// How much of a draft's raw HTML the preview reads. The limit applies to the
// raw draft only, before cleaning: the cleaned HTML is longer (full URLs,
// rel="noopener noreferrer", escaped text), so cleaned output must never be
// fed back through this function, or its end is cut off.
export const PREVIEW_HTML_LIMIT = 500;

export function sanitizeStorefrontPreviewHtml(html, maxLength = PREVIEW_HTML_LIMIT) {
  if (typeof html !== 'string' || !html.trim()) return '';
  const bounded = html.slice(0, maxLength);
  if (typeof DOMParser === 'undefined' || typeof document === 'undefined') {
    // No parser: show nothing that could be markup.
    return bounded.replace(/[<>&"']/g, '');
  }

  const parsed = new DOMParser().parseFromString(bounded, 'text/html');
  const outDoc = document.implementation.createHTMLDocument('');
  const root = outDoc.createElement('div');
  cleanChildren(parsed.body, root, outDoc, 0);
  return root.innerHTML;
}

const SAFE_CSS_VALUE = /^[#a-zA-Z0-9(),.%\s-]{1,64}$/;

function cssValue(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && SAFE_CSS_VALUE.test(value) ? value : fallback;
}

// The whole document given to the preview's sandboxed iframe (srcdoc). The
// iframe gets sandbox="" (no scripts, no same origin), and this document's own
// policy allows no script, no frames, no forms and images over http(s) only.
export function buildSandboxedPreviewDocument(html, { fontSizePx = 14, color = '#111', lineHeight = 1.4 } = {}) {
  // The one cleaning pass: `html` is the raw draft.
  const body = sanitizeStorefrontPreviewHtml(html, PREVIEW_HTML_LIMIT);
  const css = [
    'html,body{margin:0;padding:0;overflow:hidden;}',
    `body{font-family:system-ui,-apple-system,sans-serif;font-size:${cssValue(fontSizePx, '14')}px;`,
    `color:${cssValue(color, '#111')};line-height:${cssValue(lineHeight, '1.4')};word-wrap:break-word;}`,
    'img{max-width:100%;height:auto;}',
  ].join('');
  return '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src https: http:; style-src \'unsafe-inline\'; form-action \'none\'">'
    + `<style>${css}</style></head><body>${body}</body></html>`;
}

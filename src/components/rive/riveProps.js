/** Pure helpers for AzRive: colour parsing and the order properties are applied in. */

/** '#RRGGBB' or '#RGB' -> {r,g,b}, or null when it is not a colour. */
export function parseHexColor(hex) {
  if (typeof hex !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Apply bound properties to a view model instance. Properties the file does
 * not have are skipped, never thrown on.
 * @param {*} vmi    a Rive ViewModelInstance
 * @param {{strings?: object, colors?: object, booleans?: object, enums?: object, numbers?: object}} props
 */
export function applyViewModelProps(vmi, props = {}) {
  if (!vmi) return;
  const { strings, colors, booleans, enums, numbers } = props;
  for (const [k, v] of Object.entries(strings || {})) {
    const p = vmi.string?.(k);
    if (p && v != null) p.value = String(v);
  }
  for (const [k, v] of Object.entries(numbers || {})) {
    const p = vmi.number?.(k);
    if (p && Number.isFinite(v)) p.value = v;
  }
  for (const [k, v] of Object.entries(booleans || {})) {
    const p = vmi.boolean?.(k);
    if (p && typeof v === 'boolean') p.value = v;
  }
  for (const [k, v] of Object.entries(enums || {})) {
    const p = vmi.enum?.(k);
    if (p && typeof v === 'string' && (!p.values || p.values.includes(v))) p.value = v;
  }
  for (const [k, v] of Object.entries(colors || {})) {
    const c = parseHexColor(v);
    const p = vmi.color?.(k);
    if (p && c) p.rgba(c.r, c.g, c.b, 255);
  }
}

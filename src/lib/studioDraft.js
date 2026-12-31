import { validActionCorners } from './storefrontComponents';

// A branch header uses a name only when the customer sees exactly one
// branch. Undefined intentionally omits it. Null means we cannot be sure.
function displayLabel(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value)) return null;
  const label = value.trim();
  return label.length > 0 && label.length <= 120 ? label : null;
}

export function studioBranch(header, stations) {
  if (header !== 'split') return undefined;
  if (!Array.isArray(stations)) return null;
  return stations.length === 1 ? displayLabel(stations[0]?.label) : undefined;
}

// Project only public display fields. Do not serialise the business, a private
// product record, session details, or the rest of the experience blueprint.
function fields(source, names) {
  return Object.fromEntries(names.split(' ').filter(key =>
    Object.hasOwn(source ?? {}, key) &&
    (source[key] === null || ['boolean', 'string', 'number'].includes(typeof source[key]))
  ).map(key => [key, source[key]]));
}

// Unknown keys may contain private details. Ignore those, but never silently
// remove a known style and let the phone preview paint a different default.
function designFields(source, names) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Unsupported design');
  }
  const out = fields(source, names);
  for (const key of names.split(' ')) {
    if (!Object.hasOwn(source, key) || source[key] === undefined) continue;
    if (!Object.hasOwn(out, key) || (typeof out[key] === 'number' && !Number.isFinite(out[key]))) {
      throw new Error('Unsupported design field');
    }
  }
  return out;
}

function photo(url) {
  return typeof url === 'string' && /^https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\/[\w./%-]+$/.test(url);
}

function art(value) {
  const out = designFields(value, 'name productId fill sticker x y size opacity blur rotation text ink face');
  if (photo(value.image)) out.image = value.image;
  else if (value.image != null) throw new Error('Unsupported artwork');
  return out;
}

// StoreSections.read rejects a published section with any unknown key.
// Do not paint a cleaned-up substitute in the app frame. An unset editor
// property is absent from the JSON that would be published.
const sectionScalars = 'version flow price paper accent iconFill calories frame';
const sectionKeys = new Set([...sectionScalars.split(' '), 'blocks', 'forms', 'categoryArt']);

function sectionDraft(value) {
  const out = designFields(value, sectionScalars);
  if (Object.keys(value).some(key => !sectionKeys.has(key) && value[key] !== undefined)) {
    throw new Error('Unsupported section field');
  }
  if (value.forms?.corners !== undefined && !validActionCorners(value.forms.corners)) {
    throw new Error('Unsupported product button shape');
  }
  if (value.forms !== undefined) out.forms = designFields(value.forms, 'masthead hero detail navigation card corners basket checkout receipt discovery');
  if (value.categoryArt !== undefined) out.categoryArt = value.categoryArt.map(art);
  out.blocks = value.blocks.map(block => ({
    ...designFields(block, 'kind id productId fill sticker x y size opacity blur composition'),
    ...(block.layers !== undefined && { layers: block.layers.map(art) }),
  }));
  return out;
}

function catalogueChoices(raw) {
  if (!raw) return undefined;
  const groups = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const choice = item => typeof item === 'object'
    ? fields(item, 'name value label priceDeltaGhs priceDelta soldOut')
    : item;
  if (!Array.isArray(groups)) {
    return Object.fromEntries(Object.entries(groups).map(([key, values]) => [key, values.map(choice)]));
  }
  return groups.map(group => {
    const values = group?.options ?? group?.values;
    if (!Array.isArray(values)) return choice(group);
    return {
      ...fields(group, 'name id required max maxSelection'),
      options: values.map(choice),
    };
  });
}

export function studioDraft({ category, business, presentation, styling, components, sections, products, items, branchLabel }) {
  if (!['RETAIL', 'FOOD_BEVERAGE'].includes(category) || !items.length || items.length > 500) {
    throw new Error('Unsupported catalogue');
  }
  const branch = components?.header === 'split' && branchLabel !== undefined ? displayLabel(branchLabel) : undefined;
  if (branch === null) throw new Error('Unsupported branch label');
  if (!Array.isArray(presentation?.selection) ||
      presentation.selection.some(id => typeof id !== 'string')) {
    throw new Error('Unsupported product selection');
  }
  const byId = new Map(products.map(product => [product.id, product]));
  return {
    version: 1,
    category,
    ...(branch !== undefined && { branchLabel: branch }),
    name: business?.businessName || 'Your business',
    brand: [business?.brandAccentColor, business?.adAccentColor].find(
      color => typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color)
    ),
    experience: {
      presentation: {
        ...designFields(presentation, 'version template palette heading media density showDescription'),
        selection: [...presentation.selection],
      },
      styling: styling && designFields(styling, 'version price heading label photo'),
      components: components && designFields(components, 'version header banner edge body type categories icons cards action'),
      sections: components && sections != null ? sectionDraft(sections) : undefined,
    },
    products: items.map(item => {
      const p = byId.get(item.id);
      const cutout = p.cutoutUrl ?? p.media?.cutoutUrl;
      return {
        ...fields(p, 'id name description category priceGhs catalogSectionId calorieCount preparationMins stockState stockLeft restockEta restockExpected countedGroup'),
        stockBySize: p.stockBySize?.map(row => fields(row, 'name left soldOut')),
        ...fields(item, 'group'),
        soldOut: item.note === 'Sold out',
        imageUrls: item.images.filter(photo),
        cutoutUrl: photo(cutout) ? cutout : undefined,
        variants: catalogueChoices(p.variants),
        modifierGroups: catalogueChoices(p.modifierGroups),
      };
    }),
  };
}

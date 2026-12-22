// Advice only. A merchant can still compare and select any layout in their vertical.
export function layoutFit(category, subcategory, items, source) {
  if (source.fitPending || source.state || source.error || source.notes?.some(Boolean) || !items.length) return null;
  const count = items.length;
  const pictured = items.filter(item => item.images?.length).length;
  const groups = new Set(items.map(item => item.group).filter(group =>
    group && !['More', 'Floor not set', 'Area not set'].includes(group)));
  const suggest = (template, reason) => ({ template, reason });
  switch (category) {
    case 'RETAIL':
      if (count === 1 && pictured) return suggest('spotlight', 'Give your single product the full width of the page.');
      if (['RETAIL_ELECTRONICS', 'RETAIL_PHONES'].includes(subcategory)) return suggest('catalogue', 'Compare models and prices in aligned rows.');
      if (groups.size >= 2 && (subcategory === 'RETAIL_GROCERIES' || count >= 12)) return suggest('aisles', 'Let customers move between departments without scanning the whole shop.');
      if (pictured * 2 < count || !items[0].images?.length) return suggest('catalogue', 'Keep names and prices easy to compare even when pictures are missing.');
      if (subcategory === 'RETAIL_FURNITURE') return suggest('spotlight', 'Give each piece a large view and let shoppers switch between pieces.');
      if (subcategory === 'RETAIL_FASHION') return suggest('lookbook', 'Lead with a portrait, then let customers browse the collection.');
      return count <= 6 ? suggest('boutique', 'Show a short collection as a board of individually priced pieces.') : suggest('catalogue', 'Let customers search and sort the collection.');
    case 'FOOD_BEVERAGE':
      if (['CAFE_COFFEE', 'BAKERY'].includes(subcategory) && pictured * 2 >= count) return suggest('cafe', 'Arrange drinks and pastries on photo shelves.');
      if (['RESTAURANT_FAST_FOOD', 'RESTAURANT_STREET_FOOD'].includes(subcategory) || count >= 20) return suggest('counter', 'Let diners scan prices and choose quickly.');
      if (subcategory === 'RESTAURANT_FINE_DINING' || pictured * 2 < count) return suggest('tasting', 'Lead with dish descriptions and prices without needing a photo for every course.');
      return groups.size >= 2 ? suggest('market', 'Let diners jump between sections and browse photos side by side.') : suggest('dishbook', 'Give each dish a page of its own.');
    case 'HOSPITALITY':
      if (groups.size > 1) return suggest('tower', 'Guests can explore the floors you have listed.');
      if (pictured === count) return suggest('retreat', 'Give each stay a large photo and a separate nightly rate.');
      return suggest('villas', 'Compare rooms side by side without relying on floor numbers.');
    case 'LOGISTICS': {
      const routes = new Set(items.filter(t => t.origin && t.destination && t.origin !== '—' && t.destination !== '—').map(t => JSON.stringify([t.origin, t.destination])));
      if (routes.size > 1) return suggest('route', 'Group departures by their start and end points.');
      return pictured === count ? suggest('fleet', 'Show the vehicles alongside departure times.') : suggest('departures', 'Line up departure times and fares for comparison.');
    }
    case 'FUEL':
      if (groups.size > 1) return suggest('finder', 'Help drivers choose an area before comparing hours.');
      return items.some(item => item.products?.length) ? suggest('services', 'Show what each branch offers alongside directions.') : suggest('station', 'Put the address and opening hours first.');
    default: return null;
  }
}

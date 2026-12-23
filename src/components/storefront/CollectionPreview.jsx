// src/components/storefront/CollectionPreview.jsx
// A product collection as the app draws it (lib/storefront/widgets/
// product_grid_widget.dart), at the preview's scale: the business's real
// items, or plain placeholders while there is no catalogue to read.
import { ShoppingBag } from '@/components/icons';
import { safeImageUrl } from '@/lib/safeUrl';
import { STOREFRONT_STUDIO_TOKENS, toPreviewPx as px } from '@/lib/storefrontStudioTokens';
import { cardStyleOf, collectionPrice, collectionProducts, isSoldOutForCustomers, paletteOf, picksOf } from '@/lib/storefrontCollection';

const { productGrid: grid, spacing, type } = STOREFRONT_STUDIO_TOKENS.studio.preview;
const FEATURE_RATIO = 1.7;
const TILE_RATIO = 1.2;
const COMPACT_IMAGE_DP = 84;
const PANEL_RADIUS_DP = 22;
const PANEL_PADDING_DP = 14;

const rowsOf = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

function Photo({ product, look, style }) {
  const src = safeImageUrl(product?.imageUrls?.[0]);
  return (
    <div style={{ background: `${look.accent}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0, opacity: product && isSoldOutForCustomers(product) ? 0.5 : 1, ...style }}>
      {src
        ? <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : <ShoppingBag size={px(grid.iconDp)} color={look.accent} />}
    </div>
  );
}

function Words({ product, look, showPrice, wide }) {
  if (!product) {
    return (
      <div style={{ padding: px(grid.cardPaddingDp), flex: 1 }}>
        <div style={{ height: px(type.micro), background: `${look.accent}30`, borderRadius: px(grid.placeholderRadiusDp), marginBottom: px(grid.placeholderGapDp) }} />
        {showPrice && <div style={{ height: px(grid.priceBarHeightDp), width: '60%', background: `${look.accent}50`, borderRadius: px(grid.placeholderRadiusDp) }} />}
      </div>
    );
  }
  return (
    <div style={{ padding: px(wide ? 12 : grid.cardPaddingDp), minWidth: 0, flex: 1, fontSize: px(14), lineHeight: 1.35, color: look.text, ...(wide ? { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: px(10) } : null) }}>
      <div style={{ fontWeight: 600, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{product.name}</div>
      {showPrice && <div style={{ fontWeight: 700, color: look.accent, marginTop: wide ? 0 : px(grid.productTitleGapDp) }}>{collectionPrice(product)}</div>}
      {isSoldOutForCustomers(product) && <div style={{ fontSize: px(12), width: wide ? '100%' : undefined }}>Sold out</div>}
    </div>
  );
}

function Card({ product, look, showPrice, shape }) {
  const across = shape === 'compact';
  return (
    <div data-testid="collection-card" data-shape={shape} style={{ minWidth: 0, borderRadius: px(grid.cardRadiusDp), overflow: 'hidden', background: look.card, border: `1px solid ${look.line}`, display: 'flex', flexDirection: across ? 'row' : 'column', alignItems: across ? 'center' : 'stretch' }}>
      <Photo product={product} look={look} style={across ? { width: px(COMPACT_IMAGE_DP), height: px(COMPACT_IMAGE_DP) } : { aspectRatio: shape === 'feature' ? FEATURE_RATIO : TILE_RATIO }} />
      <Words product={product} look={look} showPrice={showPrice} wide={shape === 'feature'} />
    </div>
  );
}

function Said({ look, title, body }) {
  return (
    <div style={{ padding: `${px(grid.emptyVerticalPaddingDp)}px ${px(grid.emptyHorizontalPaddingDp)}px`, borderRadius: px(grid.emptyRadiusDp), background: look.card, color: look.text, textAlign: 'center', fontSize: px(14) }}>
      <p style={{ margin: 0, fontWeight: 600 }}>{title}</p>
      {body && <p style={{ margin: `${px(grid.emptyBodyGapDp)}px 0 0`, fontSize: px(12) }}>{body}</p>}
    </div>
  );
}

export default function CollectionPreview({ props, tokens, catalogue }) {
  const palette = paletteOf(props);
  const accent = tokens?.accent || '#6C4FD1';
  const look = palette
    ? { accent: palette.ink, title: palette.ink, card: palette.paper, text: palette.text, line: `${palette.ink}26` }
    : { accent, title: tokens?.textPrimary || '#111', card: tokens?.surface || '#f8f8f8', text: tokens?.textPrimary || '#111', line: tokens?.border || '#eee' };
  const cardStyle = cardStyleOf(props);
  const columns = cardStyle === 'grid' ? Math.min(4, Math.max(1, Number(props.columns) || 2)) : 2;
  const showPrice = props.showPrice !== false;
  const status = catalogue?.status || 'idle';
  const picks = picksOf(props);
  const items = status === 'ready'
    ? collectionProducts(props, catalogue.products)
    : Array.from({ length: Math.min(picks.length || props.maxItems || 4, 4) }, () => null);

  const [lead, ...rest] = items;
  const tiles = cardStyle === 'feature' ? rest : items;
  const card = (product, i, shape) => <Card key={product?.id ?? i} product={product} look={look} showPrice={showPrice} shape={shape} />;
  const gap = px(grid.mainAxisSpacingDp);

  let body;
  if (status === 'failed') body = <Said look={look} title="Your items could not be loaded" />;
  else if (items.length === 0) {
    body = picks.length
      ? <Said look={look} title="These picks are not available right now" />
      : <Said look={look} title="No products available yet" body="Check back soon for new items." />;
  } else if (cardStyle === 'compact') body = items.map((p, i) => card(p, i, 'compact'));
  else {
    body = (
      <>
        {cardStyle === 'feature' && card(lead, 'lead', 'feature')}
        {rowsOf(tiles, columns).map((row, r) => (
          <div key={r} style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: px(grid.crossAxisSpacingDp) }}>
            {row.map((p, i) => card(p, i, 'tile'))}
          </div>
        ))}
      </>
    );
  }

  return (
    <div style={{ padding: `${px(spacing.tight)}px ${px(spacing.block)}px` }}>
      <div data-testid="collection-preview" data-card-style={cardStyle} data-palette={palette ? props.palette : 'store'} style={palette ? { background: palette.wash, borderRadius: px(PANEL_RADIUS_DP), padding: px(PANEL_PADDING_DP) } : undefined}>
        {props.title?.trim() && <p style={{ margin: `0 0 ${px(grid.titleBottomGapDp)}px`, fontSize: px(palette ? 18 : 16), fontWeight: 700, color: look.title, overflowWrap: 'anywhere' }}>{props.title}</p>}
        <div style={{ display: 'grid', gap }}>{body}</div>
      </div>
    </div>
  );
}

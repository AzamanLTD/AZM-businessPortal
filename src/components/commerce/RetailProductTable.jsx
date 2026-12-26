/**
 * Barcodes, SKUs, cost and stock for every product: the table, and the dialog
 * that changes one product's stock details.
 *
 * Cost is in cedis (`costPriceGhs`), entered and shown as cedis. A product
 * whose only cost is the older USDC one says it has no cedi cost yet; the USDC
 * figure is never shown or converted.
 *
 * The product catalogue is read with the person's own menu or retail right and
 * is refused to a scoped admin (it is the owner's, not the business's), so in
 * admin view this says so instead of asking. Changing a product's details
 * needs retail.manage; without it the rows are read-only.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, AlertTriangle, Barcode, Pencil, Search } from '@/components/icons';

import { useRetailClient } from './retailQueries';
import { Button, Card, Dialog, Empty, Input, Select, Skel, Tag } from '@/components/instrument';
import { Dots, Find, Over, Pair, Row, Rows, Says, Which, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import { fmtCedi, fmtCount } from '@/lib/commerceMoney';
import { hiddenByAzaman } from '@/lib/productsModel';
import QueryFailed from './QueryFailed';
import {
  asList, cediFieldText, hasFigure, NO_CEDI_COST, pesewasOf, pesewasText, plainMessage, reservedUnits, unitCountText, wholeNumber,
} from './retailModel';
import { serverAlert, stockChip } from '@/components/shelves/shelfModel';

const PAGE = 50;

/** Which of the products: all, or those that need somebody. */
const KINDS = [
  { value: '', label: 'All', holds: () => true },
  { value: 'low', label: 'Running low', tone: 'wait', holds: (p) => stockChip(p)?.key === 'low' },
  { value: 'out', label: 'Sold out', tone: 'wait', holds: (p) => stockChip(p)?.key === 'out' },
  { value: 'cost', label: 'No cost yet', holds: (p) => !hasFigure(p.costPriceGhs) },
];

const text = (value) => (value === null || value === undefined ? '' : String(value));

/** A product's cost in cedis; "No cedi cost yet" when its only cost is the older USDC one. */
function CostCell({ product }) {
  if (hasFigure(product.costPriceGhs)) return fmtCedi(product.costPriceGhs);
  if (hasFigure(product.costPrice)) return <span className="i-small" data-testid="no-cedi-cost">{NO_CEDI_COST}</span>;
  return '—';
}

/** What a counted product does at zero (BusinessProduct.outOfStockDisplay). */
export const OUT_OF_STOCK_CHOICES = [
  { value: 'SHOW_SOLD_OUT', label: 'Keep it on the shelf, marked sold out' },
  { value: 'HIDE', label: 'Hide it until stock comes back' },
];
const outOfStockDisplayOf = (p) => (p.outOfStockDisplay === 'HIDE' ? 'HIDE' : 'SHOW_SOLD_OUT');

function ProductForm({ product, reservedQty = null, onClose }) {
  const { retailApi } = useRetailClient();
  const queryClient = useQueryClient();
  const [originalStock] = useState(() => product.stockQty ?? null);
  const [form, setForm] = useState(() => ({
    sku: text(product.sku), barcode: text(product.barcode), costPriceGhs: cediFieldText(product.costPriceGhs),
    stockQty: text(product.stockQty), lowStockThreshold: text(product.lowStockThreshold),
    outOfStockDisplay: outOfStockDisplayOf(product),
  }));
  const [problem, setProblem] = useState(null);
  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));

  const save = useMutation({
    mutationFn: (body) => retailApi.updateProductBarcode(product.id, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.go(`${product.name} updated`);
      onClose();
    },
    // The server keeps SKUs unique across every business on Azaman, not per
    // business, so a SKU may be refused because another business uses it.
    onError: (error) => {
      if (error?.code === 'STOCK_COUNT_CHANGED' || error?.status === 409) {
        queryClient.invalidateQueries({ queryKey: ['retail'] });
        queryClient.invalidateQueries({ queryKey: ['products'] });
      }
      setProblem(plainMessage(error, 'The server did not accept these details. A SKU can belong to one product only, and it may already be in use.'));
    },
  });

  // Only what changed is sent, so a field left alone is never rewritten.
  const submit = (event) => {
    event.preventDefault();
    setProblem(null);
    const body = {};
    const sku = form.sku.trim();
    if (sku !== text(product.sku)) body.sku = sku || null;
    const barcode = form.barcode.trim();
    if (barcode !== text(product.barcode)) body.barcode = barcode || null;

    // Cost goes to the server as an exact cedi string ("12.50"), never a number.
    const cost = form.costPriceGhs.trim();
    if (cost !== cediFieldText(product.costPriceGhs)) {
      if (cost === '') {
        if (hasFigure(product.costPriceGhs)) body.costPriceGhs = null;
      } else {
        const pesewas = pesewasOf(cost);
        if (pesewas === null) return setProblem('Cost price must be an amount in cedis of 0 or more, with at most two decimal places.');
        body.costPriceGhs = pesewasText(pesewas);
      }
    }
    const stock = form.stockQty.trim();
    if (stock !== text(originalStock)) {
      body.expectedStockQty = originalStock;
      if (stock === '') body.stockQty = null;
      else {
        const n = wholeNumber(stock);
        if (n === null || n < 0) return setProblem('Stock on hand must be a whole number of 0 or more.');
        body.stockQty = n;
      }
    }
    const alertAt = form.lowStockThreshold.trim();
    if (alertAt !== text(product.lowStockThreshold)) {
      const n = wholeNumber(alertAt);
      if (n === null || n < 1) return setProblem('The alert level must be a whole number of 1 or more.');
      body.lowStockThreshold = n;
    }
    if (form.outOfStockDisplay !== outOfStockDisplayOf(product)) body.outOfStockDisplay = form.outOfStockDisplay;
    if (Object.keys(body).length === 0) return onClose();
    return save.mutate(body);
  };

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <Input label="SKU" value={form.sku} onChange={set('sku')} maxLength={50} placeholder="SB-250" />
        <Input label="Barcode" value={form.barcode} onChange={set('barcode')} maxLength={100} placeholder="EAN or UPC" />
      </div>
      <Input
        label="Cost price (GH₵)" inputMode="decimal" value={form.costPriceGhs} onChange={set('costPriceGhs')} placeholder="0.00"
        hint={!hasFigure(product.costPriceGhs) && hasFigure(product.costPrice)
          ? 'No cedi cost yet. Enter what one unit costs you, in cedis.'
          : 'What one unit costs you, in cedis. Leave empty if you do not know.'}
      />
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <Input
          label="Stock on hand" inputMode="numeric" value={form.stockQty} onChange={set('stockQty')} placeholder="Not tracked"
          hint={reservedQty > 0
            ? `Leave out the ${unitCountText(reservedQty)} set aside for orders: already taken off. Leave empty to stop tracking this product.`
            : 'Leave out goods set aside for orders. Leave empty to stop tracking this product.'}
        />
        <Input label="Alert at or below" inputMode="numeric" value={form.lowStockThreshold} onChange={set('lowStockThreshold')} placeholder="5" />
      </div>
      <Select
        label="When it runs out"
        value={form.outOfStockDisplay}
        onChange={set('outOfStockDisplay')}
        options={OUT_OF_STOCK_CHOICES}
        data-testid="product-out-of-stock-display"
        hint={form.stockQty.trim() === ''
          ? 'Applies once you count it. A product you do not count never runs out.'
          : 'Customers see "Only 3 left" when 5 or fewer remain.'}
      />
      {problem && (
        <div className="i-banner i-banner--stop" role="alert" data-testid="product-stock-error">
          <AlertCircle size={16} strokeWidth={1.75} />
          <div className="i-banner__body">{problem}</div>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" busy={save.isPending}>Save</Button>
      </div>
    </form>
  );
}

/** The dialog that changes one product's stock details, for any page that opens a product. */
export function StockDetailsDialog({ product, reservedQty, onClose }) {
  return (
    <Dialog open={!!product} onClose={onClose} title={product ? `Stock details: ${product.name}` : 'Stock details'} width={460}>
      {product && <ProductForm key={product.id} product={product} reservedQty={reservedQty} onClose={onClose} />}
    </Dialog>
  );
}

export default function RetailProductTable({ query, reserved, adminView, canEdit }) {
  const [search, setSearch] = useState('');
  const [which, setWhich] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState(null);

  const products = useMemo(() => asList(query.data?.products), [query.data]);
  const matches = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const { holds } = KINDS.find((k) => k.value === which) || KINDS[0];
    return products.filter((p) => holds(p) && (!needle || [p.name, p.sku, p.barcode].some((v) => String(v || '').toLowerCase().includes(needle))));
  }, [products, search, which]);
  const visible = matches.slice(0, shown);

  let body;
  if (adminView) {
    body = <OwnerOnlyRefusal label="The product catalog" testId="retail-owner-only-products" />;
  } else if (query.isPending) {
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 20 }}><Skel h={14} /><Skel h={30} /><Skel h={30} /><Skel h={30} /></div></Card>;
  } else if (query.isError) {
    body = <QueryFailed query={query} what="the products" right={['retail.view', 'retail.manage', 'restaurant.menu.view', 'restaurant.menu.manage']} inline />;
  } else if (products.length === 0) {
    body = <Card><Empty icon={Barcode} title="No products yet" body="Products you add to your menu or shop appear here, where you can give them barcodes and SKUs." /></Card>;
  } else {
    body = (
      <>
        <Over>
          <Find name="Search products" placeholder="Name, SKU or barcode" value={search} onChange={(v) => { setSearch(v); setShown(PAGE); }} />
          <Which
            name="Which products" value={which} onChange={(v) => { setWhich(v); setShown(PAGE); }}
            options={KINDS.map(({ value, label, tone, holds }) => ({ value, label, tone, count: products.filter(holds).length }))}
          />
        </Over>
        {query.data?.truncated && (
          <div className="i-banner i-banner--hold" role="status">
            <AlertTriangle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">Only the first {products.length} products are loaded. Search can only find those.</div>
          </div>
        )}
        {matches.length === 0 ? (
          <Card><Empty icon={Search} title={search.trim() ? 'No product matches' : 'None of them'} body={search.trim() ? 'Try a different name, SKU or barcode.' : 'No product is like that now.'} /></Card>
        ) : (
          <Rows name="Products and their stock" testId="retail-product-table" dots={canEdit} head={['Product', 'Cost', 'On hand', <span key="says" className="sr-only">What to do</span>]}>
            {visible.map((p) => {
              const open = canEdit ? () => setEditing(p) : undefined;
              const chip = stockChip(p);
              const hidden = chip?.key === 'out' && outOfStockDisplayOf(p) === 'HIDE';
              const alertAt = serverAlert(p);
              const aside = reservedUnits(p, reserved?.data);
              const counted = p.stockQty !== null && p.stockQty !== undefined;
              return (
                <Row key={p.id} testId="retail-product-row" onOpen={open} quiet={p.isActive === false}>
                  <Who
                    name={p.name} src={Array.isArray(p.imageUrls) ? p.imageUrls[0] : null} onOpen={open} openLabel={`Edit ${p.name}`}
                    detail={p.sku || p.barcode ? <span className="i-code">{[p.sku, p.barcode].filter(Boolean).join(' · ')}</span> : 'No SKU or barcode'}
                    after={hiddenByAzaman(p) ? <Tag tone="stop">Hidden by Azaman</Tag> : p.isActive === false && <Tag tone="neutral">Inactive</Tag>}
                  />
                  <Pair figure main={<CostCell product={p} />} />
                  <Pair
                    figure main={counted ? fmtCount(p.stockQty) : 'Not tracked'}
                    sub={[counted && alertAt !== null && `Alert at ${fmtCount(alertAt)}`, aside > 0 && `${fmtCount(aside)} set aside`, counted && aside === null && reserved && !reserved.isLoading && '— set aside'].filter(Boolean).join(' · ') || null}
                  />
                  <Says>
                    {/* The figure beside it says there is stock; a word is for what is out of the ordinary. */}
                    {chip && chip.key !== 'ok' && (
                      <span data-testid={`stock-chip-${p.id}`}><Tag tone={hidden ? 'neutral' : chip.tone}>{hidden ? 'Sold out, hidden' : chip.label}</Tag></span>
                    )}
                  </Says>
                  {canEdit && <Dots of={p.name} items={[{ label: 'Edit stock, cost and codes', icon: Pencil, onClick: open }]} />}
                </Row>
              );
            })}
          </Rows>
        )}
        {matches.length > visible.length && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="i-small">Showing {visible.length} of {matches.length}</span>
            <Button size="sm" onClick={() => setShown((n) => n + PAGE)}>Show more</Button>
          </div>
        )}
      </>
    );
  }

  return (
    <section className="i-section" aria-label="Barcodes and SKUs">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Barcodes and SKUs</h2>
          <p className="i-section__lede">What each product costs you and how much of it is left. Set aside is held for orders not yet handed over, and is already taken off the figure on hand.</p>
        </div>
      </div>
      {body}
      <StockDetailsDialog product={editing} reservedQty={reservedUnits(editing, reserved?.data)} onClose={() => setEditing(null)} />
    </section>
  );
}

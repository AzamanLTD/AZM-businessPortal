/**
 * Adding or changing one product: its name and USDC price, what it is, where
 * it sits on the menu, its sizes and add-ons, the stock it uses, its pictures.
 *
 * POST /api/business/products and PATCH /api/business/products/:id answer
 * { success, product }; the saved product's id is read from there (the
 * ingredients of a new product are linked to it). A cedi price is a separate
 * row on the server that no portal route sets, so it is shown, never edited.
 *
 * Ingredients are changed after the product is saved, one request each, from
 * the difference between the recipe the server holds now and the rows here.
 * If some of them are refused, the product is saved and the dialog stays open
 * on it, saying which; saving again sends only what is still different.
 */
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { Button, Dialog, Input, Select, Switch, Textarea } from '@/components/instrument';
import { products as productsApi } from '@/lib/api';
import { inventoryApi } from '@/lib/marketplaceApi';
import { fmtCedi } from '@/lib/commerceMoney';
import {
  CATEGORIES, TAGS, categoryLabel, formFrom, ingredientProblem, productBody, readRecipes, recipeChanges, rowsFrom,
  sortedSections, tagLabel,
} from '@/lib/productsModel';
import { toast } from '@/lib/toast';
import ProductImages from './ProductImages';
import ProductIngredients, { useProductStock } from './ProductIngredients';
import { ModifierGroupRows, VariantRows } from './ProductOptionRows';

const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap: 12 });

function CediNote({ product }) {
  if (!product || product.priceGhs === undefined) return null;
  return (
    <div data-testid="editor-cedi-price" style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
      {product.priceGhs === null
        ? 'This item has no confirmed cedi price. Cedi prices are not set on this page.'
        : <>Cedi price <span className="i-num" style={{ color: 'var(--text)' }}>{fmtCedi(product.priceGhs)}</span>, set separately and not changed here.</>}
    </div>
  );
}

export default function ProductEditor({
  product = null, sections, sectionsKnown, locations, locationsKnown, defaultLocationId = '', can, onClose, onSaved,
}) {
  const [target, setTarget] = useState(product);
  const [form, setForm] = useState(() => formFrom(product, { locationId: defaultLocationId }));
  const [rows, setRows] = useState(() => (product ? null : []));
  const [problem, setProblem] = useState('');
  const stock = useProductStock({ enabled: can.stockRead });
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // An existing product's ingredients come from the recipes list, once.
  useEffect(() => {
    if (rows === null && product && stock.recipes.data) setRows(rowsFrom(stock.recipes.data[product.id]));
  }, [rows, product, stock.recipes.data]);

  const syncing = can.stockRead && can.stockWork && rows !== null;
  const itemName = (id) => (stock.inventory.data || []).find((i) => i.id === id)?.name || 'A stock item';

  const save = useMutation({
    mutationFn: async (body) => {
      const answer = target ? await productsApi.update(target.id, body) : await productsApi.create(body);
      const saved = answer?.product || (target ? { ...target, ...body } : null);
      if (!syncing || !saved?.id) return { saved, created: !target, failed: [] };
      let existing = [];
      if (target) {
        // What the server holds now, not what was loaded when the dialog opened.
        try { existing = readRecipes(await inventoryApi.recipes())[saved.id] || []; } catch (err) {
          return { saved, created: false, failed: [`The recipe could not be read just now (${err.message}), so the ingredients were not changed.`] };
        }
      }
      const { link, unlink } = recipeChanges(existing, rows);
      const failed = [];
      for (const row of link) {
        try { await inventoryApi.linkIngredient(saved.id, row); } catch (err) { failed.push(`${itemName(row.inventoryItemId)}: ${err.message}`); }
      }
      for (const id of unlink) {
        try { await inventoryApi.unlinkIngredient(saved.id, id); } catch (err) { failed.push(`${itemName(id)}: ${err.message}`); }
      }
      return { saved, created: !target, failed };
    },
    onSuccess: ({ saved, created, failed }) => {
      onSaved();
      const done = created ? 'Product added' : 'Product saved';
      if (created && !saved?.id) {
        toast.stop(`${done}, but the server did not say which product it made`, { description: syncing ? 'Its ingredients were not linked. Open it from the list to link them.' : undefined });
        onClose();
        return;
      }
      if (failed.length) {
        // The product exists now: saving again changes it, it does not make another.
        setTarget(saved);
        setProblem(`${done}, but ${failed.length} ingredient change${failed.length === 1 ? '' : 's'} did not go through: ${failed.join(' ')} Save again to retry them.`);
        toast.stop(`${done}, but some ingredients did not go through`);
        return;
      }
      toast.go(done);
      onClose();
    },
    onError: (err) => setProblem(err.message || 'The product was not saved.'),
  });

  const submit = () => {
    const built = productBody(form, { product: target, sectionsKnown, locationsKnown });
    if (built.error) return setProblem(built.error);
    const stockProblem = syncing ? ingredientProblem(rows) : null;
    if (stockProblem) return setProblem(stockProblem);
    setProblem('');
    save.mutate(built.body);
  };

  const sorted = sortedSections(sections);
  const sectionOptions = [{ value: '', label: 'No section' }, ...sorted.map((s) => ({ value: s.id, label: s.name }))];
  if (form.catalogSectionId && !sorted.some((s) => s.id === form.catalogSectionId)) sectionOptions.push({ value: form.catalogSectionId, label: 'A section that is not listed' });
  const categoryOptions = [{ value: '', label: 'Same as the business' }, ...CATEGORIES];
  if (form.category && !CATEGORIES.some((c) => c.value === form.category)) categoryOptions.push({ value: form.category, label: categoryLabel(form.category) });
  const branchOptions = [{ value: '', label: 'All branches' }, ...locations.map((l) => ({ value: l.id, label: l.label || 'Unnamed branch' }))];
  if (form.locationId && !locations.some((l) => l.id === form.locationId)) branchOptions.push({ value: form.locationId, label: 'A branch not in your list' });
  const chips = [...TAGS.map((t) => t.value), ...form.tags.filter((t) => !TAGS.some((k) => k.value === t))];
  const toggleTag = (tag) => setForm((f) => ({ ...f, tags: f.tags.includes(tag) ? f.tags.filter((t) => t !== tag) : [...f.tags, tag] }));

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} title={target ? `Edit ${target.name || 'product'}` : 'Add a product'} width={660}>
      <div data-testid="product-editor" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'grid', gap: 14, maxHeight: 'min(68vh, 760px)', overflowY: 'auto', paddingRight: 4 }}>
          <div style={grid(220)}>
            <Input label="Name" placeholder="Jollof rice with chicken" value={form.name} onChange={set('name')} maxLength={200} autoFocus />
            <Input label="Price (USDC)" type="number" step="0.01" min="0" placeholder="0.00" value={form.priceUsdc} onChange={set('priceUsdc')} />
          </div>
          <CediNote product={target} />
          <Textarea label="Description" placeholder="What it is, how it is made, how much there is" value={form.description} onChange={set('description')} maxLength={1000} />
          <div style={grid(170)}>
            <Select label="Category" value={form.category} onChange={set('category')} options={categoryOptions} />
            <Select
              label="Section" value={form.catalogSectionId} onChange={set('catalogSectionId')} options={sectionOptions} disabled={!sectionsKnown}
              hint={sectionsKnown ? undefined : 'The sections could not be loaded, so the section is left as it is.'}
            />
            {locationsKnown && locations.length > 0 && (
              <Select label="Branch" value={form.locationId} onChange={set('locationId')} options={branchOptions} />
            )}
          </div>
          <div style={grid(170)}>
            <Input label="Preparation time (minutes)" type="number" min="0" step="1" value={form.preparationMins} onChange={set('preparationMins')} />
            <Input label="Calories" type="number" min="0" step="1" value={form.calorieCount} onChange={set('calorieCount')} />
          </div>
          <div style={{ display: 'grid', gap: 6 }}>
            <span className="i-label">Tags</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {chips.map((tag) => {
                const on = form.tags.includes(tag);
                return (
                  <button
                    key={tag} type="button" aria-pressed={on} onClick={() => toggleTag(tag)}
                    style={{
                      padding: '5px 12px', borderRadius: 999, cursor: 'pointer', font: '600 12px/1.3 var(--font)',
                      background: on ? 'var(--accent)' : 'var(--surface-sunk)', color: on ? 'var(--accent-text)' : 'var(--text-2)',
                      border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line)'}`,
                    }}
                  >
                    {tagLabel(tag)}
                  </button>
                );
              })}
            </div>
          </div>
          <div style={grid(220)}>
            <Input label="Delivery terms" hint="Optional, for items that are delivered." value={form.deliveryTerms} onChange={set('deliveryTerms')} maxLength={1000} />
            <Input label="Estimated delivery" hint="Optional, for example 2 to 3 days." value={form.estimatedDelivery} onChange={set('estimatedDelivery')} maxLength={120} />
          </div>
          <VariantRows rows={form.variants} onChange={(variants) => setForm((f) => ({ ...f, variants }))} />
          <ModifierGroupRows groups={form.modifierGroups} onChange={(modifierGroups) => setForm((f) => ({ ...f, modifierGroups }))} />
          {can.stockRead && (
            <ProductIngredients rows={rows} onRows={setRows} stock={stock} canLink={can.stockWork} forProduct={Boolean(product)} />
          )}
          <ProductImages urls={form.imageUrls} onChange={(imageUrls) => setForm((f) => ({ ...f, imageUrls }))} />
          {target && (
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, cursor: 'pointer' }}>
              <span>
                <span className="i-label" style={{ display: 'block' }}>On the menu</span>
                <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Off takes the item off the menu and keeps it in your records.</span>
              </span>
              <Switch checked={form.isActive} onChange={(isActive) => setForm((f) => ({ ...f, isActive }))} />
            </label>
          )}
        </div>
        {problem && (
          <div role="alert" data-testid="product-editor-error" style={{ padding: '10px 12px', borderRadius: 'var(--r3)', background: 'var(--stop-bg)', border: '1px solid var(--stop-edge)', color: 'var(--stop)', fontSize: 12.5 }}>
            {problem}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button variant="primary" onClick={submit} busy={save.isPending}>{target ? 'Save product' : 'Add product'}</Button>
        </div>
      </div>
    </Dialog>
  );
}

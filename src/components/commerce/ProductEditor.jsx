/**
 * Adding or changing one product: its name and cedi price, what it is, where
 * it sits on the menu, its sizes and add-ons, the stock it uses, its pictures.
 *
 * POST /api/business/products and PATCH /api/business/products/:id answer
 * { success, product }; the saved product's id is read from there (the
 * ingredients of a new product are linked to it). The price is typed in cedis
 * and sent as `priceGhs`, exact text; the page says it is saved only after the
 * server has answered.
 *
 * Ingredients are changed after the product is saved, one request each, from
 * the difference between the recipe the server holds now and the rows here.
 * If some of them are refused, the product is saved and the dialog stays open
 * on it, saying which; saving again sends only what is still different.
 */
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertCircle, Check } from '@/components/icons';

import { Button, Dialog, Input, Select, Switch, Textarea } from '@/components/instrument';
import { products as productsApi } from '@/lib/api';
import { inventoryApi } from '@/lib/marketplaceApi';
import {
  CATEGORIES, TAGS, categoryLabel, formFrom, hiddenByAzaman, ingredientProblem, productBody, readRecipes, recipeChanges, rowsFrom,
  sortedSections, tagLabel,
} from '@/lib/productsModel';
import { choicesFor } from '@/lib/subcategories';
import { toast } from '@/lib/toast';
import ProductImages from './ProductImages';
import ProductIngredients, { useProductStock } from './ProductIngredients';
import ProductSubcategoryField, { useSubcategoryChoices } from './ProductSubcategoryField';
import { ModifierGroupRows, VariantRows } from './ProductOptionRows';

const grid = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap: 12 });
// A chosen chip: the business's soft colour behind it and its ink on the words and the edge.
const CHOSEN = { '--btn-bg': 'var(--accent-soft)', '--btn-hover': 'var(--accent-soft)', '--btn-fg': 'var(--accent-ink)', '--btn-line': 'var(--accent-ink)' };

function CediNote({ product }) {
  if (!product || product.priceGhs === undefined || product.priceGhs !== null) return null;
  return (
    <div data-testid="editor-cedi-price" className="i-small">
      This item has no cedi price yet (shown as a dash on the menu). Type one to set it.
    </div>
  );
}

export default function ProductEditor({
  product = null, sections, sectionsKnown, locations, locationsKnown, defaultLocationId = '', defaultCategory, can, onClose, onSaved,
}) {
  const [target, setTarget] = useState(product);
  const [form, setForm] = useState(() => formFrom(product, { locationId: defaultLocationId, category: defaultCategory }));
  const [rows, setRows] = useState(() => (product ? null : []));
  const [problem, setProblem] = useState('');
  const stock = useProductStock({ enabled: can.stockRead });
  const choices = useSubcategoryChoices();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  // A subcategory of another category would be refused, so it goes with the old one.
  const setCategory = (e) => {
    const category = e.target.value;
    setForm((f) => ({ ...f, category, subcategory: choicesFor(choices.data, category).some((s) => s.id === f.subcategory) ? f.subcategory : '' }));
  };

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
        toast.stop(`${done}, but Azaman did not say which product it made`, { description: syncing ? 'Its ingredients were not linked. Open it from the list to link them.' : undefined });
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
      <div data-testid="product-editor" style={{ display: 'grid', gap: 16 }}>
        <div style={{ display: 'grid', gap: 16, maxHeight: 'min(68vh, 760px)', overflowY: 'auto', paddingRight: 4 }}>
          <div style={grid(220)}>
            <Input label="Name" placeholder="Jollof rice with chicken" value={form.name} onChange={set('name')} maxLength={200} autoFocus />
            <Input label="Price (GH₵)" type="text" inputMode="decimal" placeholder="0.00" value={form.priceGhs} onChange={set('priceGhs')} />
          </div>
          <CediNote product={target} />
          <Textarea label="Description" placeholder="What it is, how it is made, how much there is" value={form.description} onChange={set('description')} maxLength={1000} />
          <div style={grid(170)}>
            <Select label="Category" value={form.category} onChange={setCategory} options={categoryOptions} />
            <Select
              label="Section" value={form.catalogSectionId} onChange={set('catalogSectionId')} options={sectionOptions} disabled={!sectionsKnown}
              hint={sectionsKnown ? undefined : 'The sections could not be loaded, so the section is left as it is.'}
            />
            {locationsKnown && locations.length > 0 && (
              <Select label="Branch" value={form.locationId} onChange={set('locationId')} options={branchOptions} />
            )}
          </div>
          <ProductSubcategoryField
            choices={choices} name={form.name} sectionId={form.catalogSectionId} category={form.category}
            value={form.subcategory} onChange={(subcategory) => setForm((f) => ({ ...f, subcategory }))}
          />
          <div style={grid(170)}>
            <Input label="Preparation time (minutes)" type="number" min="0" step="1" value={form.preparationMins} onChange={set('preparationMins')} />
            <Input label="Calories" type="number" min="0" step="1" value={form.calorieCount} onChange={set('calorieCount')} />
          </div>
          <div className="i-field">
            <span className="i-label">Tags</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {chips.map((tag) => {
                const on = form.tags.includes(tag);
                return (
                  <Button key={tag} type="button" size="sm" aria-pressed={on} icon={on ? Check : undefined} onClick={() => toggleTag(tag)} style={on ? CHOSEN : undefined}>
                    {tagLabel(tag)}
                  </Button>
                );
              })}
            </div>
          </div>
          <div style={grid(220)}>
            <Input label="Delivery terms" hint="Optional, for items that are delivered." value={form.deliveryTerms} onChange={set('deliveryTerms')} maxLength={1000} />
            <Input label="Estimated delivery" hint="Optional, for example 2 to 3 days." value={form.estimatedDelivery} onChange={set('estimatedDelivery')} maxLength={120} />
          </div>
          {form.variants.some(row => Array.isArray(row.options)) ? form.variants.map((group, index) => (
            <div key={index}>
              <strong>{group.name} ? {group.required ? 'Required' : 'Optional'}</strong>
              <VariantRows retail={(form.category || defaultCategory) === 'RETAIL'} rows={group.options ?? [group]}
                onChange={options => setForm(f => ({ ...f, variants: f.variants.flatMap((row, i) =>
                  i !== index ? [row] : row.options ? [{ ...row, options }] : options) }))} />
            </div>
          )) : <VariantRows retail={(form.category || defaultCategory) === 'RETAIL'} rows={form.variants} onChange={(variants) => setForm((f) => ({ ...f, variants }))} />}
          <ModifierGroupRows groups={form.modifierGroups} onChange={(modifierGroups) => setForm((f) => ({ ...f, modifierGroups }))} />
          {can.stockRead && (
            <ProductIngredients rows={rows} onRows={setRows} stock={stock} canLink={can.stockWork} forProduct={Boolean(product)} />
          )}
          <ProductImages urls={form.imageUrls} onChange={(imageUrls) => setForm((f) => ({ ...f, imageUrls }))} />
          {hiddenByAzaman(target) && (
            <div data-testid="hidden-by-azaman" className="i-banner i-banner--stop">
              <AlertCircle size={16} strokeWidth={1.75} />
              <div className="i-banner__body">
                Azaman hid this product, so customers cannot see it. You can still change its words and pictures here.
                Then write to Azaman to have it looked at again.
              </div>
            </div>
          )}
          {target && !hiddenByAzaman(target) && (
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, cursor: 'pointer' }}>
              <span style={{ display: 'grid', gap: 2 }}>
                <span className="i-label">On the menu</span>
                <span className="i-small">Off takes the item off the menu and keeps it in your records.</span>
              </span>
              <Switch checked={form.isActive} onChange={(isActive) => setForm((f) => ({ ...f, isActive }))} />
            </label>
          )}
        </div>
        {problem && (
          <div role="alert" data-testid="product-editor-error" className="i-banner i-banner--stop">
            <AlertCircle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">{problem}</div>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button variant="primary" onClick={submit} busy={save.isPending}>{target ? 'Save product' : 'Add product'}</Button>
        </div>
      </div>
    </Dialog>
  );
}

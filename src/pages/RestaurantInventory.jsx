/**
 * Stock: the ingredients the kitchen cooks with, what is left of each, and
 * which dishes use them.
 *
 * Read as the server sends it (routes/businessOSRoutes.js, restaurant/inventory
 * and restaurant/recipes; routes/businessOSInventoryRoutes.js for restocks):
 *   - an ingredient is { id, name, unit, currentStock, minimumStock, costPerUnit (cedis), category,
 *     supplier, recipeIngredients, isLowStock, isOutOfStock, totalCostGhs }, all numbers;
 *   - editing sends only the details the person changed (minimum, cost, category, supplier): the name
 *     and the unit are fixed, and the stock is never sent from the edit form (it would write back the
 *     figure read when the form opened over every sale and restock since). Stock changes go through
 *     Restock (a purchase) or Adjust, which sends `adjustment`, applied by the server to the stock as
 *     it is at that moment;
 *   - a dish's recipe is { id, name, priceUsdc (dollars), ingredients[{ inventoryItemId, inventoryItemName,
 *     unit, quantityRequired, costGhs (cedis) }], totalCostGhs (cedis) }, so a price and a cost are in
 *     different currencies and no margin is worked out between them;
 *   - a restock is registered as an intent first and recovered from the server if the answer is lost.
 */
import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Ban, Check, Pencil, Plus, Package, RefreshCw, Scale, Trash2, X } from '@/components/icons';
import { inventoryApi, restaurantOpsApi } from '@/lib/marketplaceApi';
import {
  Button, Card, CardHead, CardBody, Dialog, Empty, Failed, Input, PageHead, Progress, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { useRestockIntents } from '@/hooks/useRestockIntents';
import { asNumber, cedi, failureText, useRight } from '@/lib/restaurantModel';

const CATEGORIES = ['Proteins', 'Vegetables', 'Dry Goods', 'Beverages', 'Dairy', 'Spices', 'Other'];
// The stored names stay as they are; a person reads them in sentence case.
const categoryWords = (c) => (CATEGORIES.includes(c) ? c.charAt(0) + c.slice(1).toLowerCase() : c);
const categoryOptions = (list) => list.map((c) => ({ value: c, label: categoryWords(c) }));
// A chosen filter: the business's soft colour behind it and its ink on the words and the edge.
const CHOSEN = { '--btn-bg': 'var(--accent-soft)', '--btn-hover': 'var(--accent-soft)', '--btn-fg': 'var(--accent-ink)', '--btn-line': 'var(--accent-ink)' };
const NOTE = { margin: 0 };
const PROBLEM = { color: 'var(--stop)', fontWeight: 500 };
const UNITS = [{ value: 'kg', label: 'Kilograms (kg)' }, { value: 'liters', label: 'Liters' }, { value: 'pieces', label: 'Pieces' }, { value: 'grams', label: 'Grams (g)' }];
const BLANK = { name: '', unit: 'kg', currentStock: '', minimumStock: '', costPerUnit: '', category: 'Proteins', supplier: '' };
const LOW = '__low';
// A signed change of stock for Adjust: -2.5 or 3, at most 8 places, not zero.
const SIGNED_DECIMAL = /^-?\d+(\.\d{1,8})?$/;
// The server takes a plain decimal and nothing else (no sign, no exponent), at most 8 places.
const PLAIN_DECIMAL = /^\d+(?:\.\d{1,8})?$/;

const stockOf = (item) => asNumber(item.currentStock) ?? 0;
const minOf = (item) => asNumber(item.minimumStock) ?? 0;
// A stock level the server did not send is not "out" or "low": it is not known.
const stockKnown = (item) => asNumber(item.currentStock) != null;
const isOut = (item) => stockKnown(item) && stockOf(item) <= 0;
const isLow = (item) => stockKnown(item) && stockOf(item) <= minOf(item);
// What the stock on hand is worth, or null when the level or the cost is not known.
const stockValueOf = (item) => {
  const stock = asNumber(item.currentStock);
  const cost = asNumber(item.costPerUnit);
  return stock == null || cost == null ? null : stock * cost;
};
const shown = (n) => (asNumber(n) == null ? '—' : String(asNumber(n)));

function Level({ item }) {
  const cur = stockOf(item);
  const min = minOf(item);
  const pct = min > 0 ? Math.min(100, (cur / (min * 3)) * 100) : cur > 0 ? 100 : 0;
  return <Progress value={pct} tone={isOut(item) ? 'stop' : isLow(item) ? 'hold' : 'go'} />;
}

export default function RestaurantInventory() {
  const qc = useQueryClient();
  const view = useRight('restaurant.inventory.view');
  const manage = useRight('restaurant.inventory.manage').can;
  const sellOut = useRight('restaurant.menu.manage').can;

  const [tab, setTab] = useState('stock');
  const [filter, setFilter] = useState('All');
  const [productId, setProductId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(BLANK);
  const [editing, setEditing] = useState(null);
  const [restocking, setRestocking] = useState(null);
  const [adjusting, setAdjusting] = useState(null);
  const [change, setChange] = useState('');
  const [changeError, setChangeError] = useState('');
  const [qty, setQty] = useState('');
  const [qtyError, setQtyError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [link, setLink] = useState({ inventoryItemId: '', quantityRequired: '' });

  const inventory = useQuery({
    queryKey: ['inventory'],
    queryFn: async () => (await inventoryApi.list())?.items || [],
    enabled: view.ask,
  });
  const recipes = useQuery({
    queryKey: ['recipes'],
    queryFn: async () => (await inventoryApi.recipes())?.products || [],
    enabled: view.ask,
  });
  const items = useMemo(() => inventory.data || [], [inventory.data]);
  const dishes = useMemo(() => recipes.data || [], [recipes.data]);

  const { unresolved, current, intentFor, acknowledge, abandon, retry } = useRestockIntents(inventoryApi, { enabled: manage });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['inventory'] }); qc.invalidateQueries({ queryKey: ['recipes'] }); };
  const said = (err, did) => toast.stop(err.statusCode === 403 ? `You do not have the right to ${did}. ${err.message}` : (err.message || `Could not ${did}.`));

  const create = useMutation({
    mutationFn: (data) => inventoryApi.create(data),
    onSuccess: () => { toast.go('Ingredient added'); setCreateOpen(false); setForm(BLANK); refresh(); },
    onError: (err) => said(err, 'add this ingredient'),
  });
  const update = useMutation({
    mutationFn: ({ id, data }) => inventoryApi.update(id, data),
    onSuccess: () => { toast.go('Ingredient updated'); setEditing(null); refresh(); },
    onError: (err) => said(err, 'change this ingredient'),
  });
  const adjust = useMutation({
    mutationFn: ({ id, adjustment }) => inventoryApi.update(id, { adjustment }),
    onSuccess: (data, vars) => {
      toast.go(`Stock of ${vars.item.name} adjusted`, { description: `Stock is now ${shown(data?.item?.currentStock)} ${vars.item.unit}.` });
      setAdjusting(null); setChange(''); refresh();
    },
    onError: (err) => said(err, 'adjust this stock'),
  });
  const restock = useMutation({
    mutationFn: ({ id, quantity, key }) => inventoryApi.restock(id, quantity, key),
    onSuccess: (data, vars) => {
      const unit = vars.item.unit;
      toast.go(`Restocked ${vars.quantity} ${unit} of ${vars.item.name}`, {
        description: `Stock is now ${shown(data.item?.currentStock)} ${unit}. ${cedi(data.totalCostGhs)} recorded as supplies.`,
      });
      refresh();
      if (vars.key) acknowledge(vars.key).catch(() => {});
      setRestocking(null);
      setQty('');
    },
    // The intent stays unresolved on purpose: trying again replays the same restock, and the banner keeps it across a reload.
    onError: (err) => said(err, 'restock this ingredient'),
  });
  const sellOutDishes = useMutation({
    mutationFn: (productIds) => Promise.all(productIds.map((id) => restaurantOpsApi.toggle86({ productId: id, is86ed: true }))),
    onSuccess: (res) => { toast.go(`${res.length} ${res.length === 1 ? 'dish' : 'dishes'} sold out`); },
    onError: (err) => said(err, 'sell these dishes out'),
  });
  const addLink = useMutation({
    mutationFn: ({ id, data }) => inventoryApi.linkIngredient(id, data),
    onSuccess: () => { toast.go('Ingredient added to the recipe'); setLink({ inventoryItemId: '', quantityRequired: '' }); refresh(); },
    onError: (err) => said(err, 'change this recipe'),
  });
  const dropLink = useMutation({
    mutationFn: ({ id, itemId }) => inventoryApi.unlinkIngredient(id, itemId),
    onSuccess: () => { toast.go('Ingredient taken out of the recipe'); refresh(); },
    onError: (err) => said(err, 'change this recipe'),
  });

  const closeRestock = () => {
    if (current) abandon(current.intentId).catch(() => {});
    setRestocking(null);
    setQtyError('');
    setSubmitting(false);
  };
  const submitRestock = (e) => {
    e.preventDefault();
    if (submitting || restock.isPending) return;
    const text = qty.trim();
    if (!PLAIN_DECIMAL.test(text) || Number(text) <= 0) {
      setQtyError('Enter the quantity as a plain number, like 12.5 (no minus sign or exponent).');
      return;
    }
    setQtyError('');
    setSubmitting(true);
    intentFor(restocking.id, text)
      .then((key) => restock.mutate({ id: restocking.id, quantity: text, key, item: restocking }))
      .catch((err) => toast.stop(err?.message || 'Could not register the restock, nothing was sent'))
      .finally(() => setSubmitting(false));
  };
  const submitCreate = (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.unit || form.currentStock === '' || form.costPerUnit === '') { toast.stop('Name, unit, stock and cost are needed.'); return; }
    create.mutate({
      name: form.name.trim(), unit: form.unit, category: form.category, supplier: form.supplier.trim() || undefined,
      currentStock: parseFloat(form.currentStock), minimumStock: parseFloat(form.minimumStock) || 0, costPerUnit: parseFloat(form.costPerUnit),
    });
  };
  const submitEdit = (e) => {
    e.preventDefault();
    if (editing.costPerUnit === '') { toast.stop('The cost is needed.'); return; }
    // Only the details the person changed; never the stock (see the note at the top).
    const was = editing.was;
    const data = {};
    const minimum = parseFloat(editing.minimumStock) || 0;
    if (minimum !== (asNumber(was.minimumStock) ?? 0)) data.minimumStock = minimum;
    const cost = parseFloat(editing.costPerUnit);
    if (cost !== asNumber(was.costPerUnit)) data.costPerUnit = cost;
    if (editing.category !== (was.category || 'Other')) data.category = editing.category;
    if (editing.supplier.trim() !== (was.supplier || '')) data.supplier = editing.supplier.trim();
    if (Object.keys(data).length === 0) { toast.neutral?.('Nothing was changed'); setEditing(null); return; }
    update.mutate({ id: editing.id, data });
  };
  const submitAdjust = (e) => {
    e.preventDefault();
    const text = change.trim();
    if (!SIGNED_DECIMAL.test(text) || Number(text) === 0) {
      setChangeError('Enter the change as a plain number: -2.5 to take some off, 3 to add some.');
      return;
    }
    setChangeError('');
    adjust.mutate({ id: adjusting.id, adjustment: Number(text), item: adjusting });
  };
  const submitLink = (productId2) => {
    const q = Number(link.quantityRequired);
    if (!link.inventoryItemId || !Number.isFinite(q) || q <= 0) { toast.stop('Choose an ingredient and a quantity above zero.'); return; }
    addLink.mutate({ id: productId2, data: { inventoryItemId: link.inventoryItemId, quantityRequired: q } });
  };

  const nameOf = (id) => items.find((i) => i.id === id)?.name || 'an ingredient';
  const categories = useMemo(() => [...new Set(items.map((i) => i.category).filter(Boolean))].sort(), [items]);
  const hasUncategorised = items.some((i) => !i.category);
  const chips = ['All', LOW, ...categories.filter((c) => c !== 'Other'), ...(hasUncategorised || categories.includes('Other') ? ['Other'] : [])];
  const inChip = (item) => (filter === 'All' ? true : filter === LOW ? isLow(item)
    : filter === 'Other' ? !item.category || item.category === 'Other' : item.category === filter);
  const groups = useMemo(() => {
    const out = new Map();
    for (const item of items.filter(inChip)) {
      const key = item.category || 'Other';
      if (!out.has(key)) out.set(key, []);
      out.get(key).push(item);
    }
    return [...out.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, filter]);

  const valued = items.map(stockValueOf);
  const unvalued = valued.some((v) => v === null);
  const value = valued.every((v) => v === null) && items.length > 0 ? null : valued.reduce((sum, v) => sum + (v ?? 0), 0);
  const dish = dishes.find((d) => d.id === productId) || null;

  if (view.denied) {
    return (
      <div data-testid="stock">
        <PageHead title="Stock" lede="What the kitchen cooks with, what is left, and which dishes use it." />
        <Card>
          <Empty icon={Ban} title="You do not have access to stock"
            body="Seeing stock needs the right “restaurant.inventory.view”. Ask the owner to give it to you." />
        </Card>
      </div>
    );
  }

  const stockFailure = inventory.isError ? failureText(inventory.error, 'stock') : null;
  const recipeFailure = recipes.isError ? failureText(recipes.error, 'the recipes') : null;
  const loadingStock = view.pending || inventory.isLoading;

  return (
    <div data-testid="stock">
      <PageHead
        title="Stock"
        lede="What the kitchen cooks with, what is left, and which dishes use it."
        actions={manage && <Button variant="primary" icon={Plus} onClick={() => setCreateOpen(true)}>Add an ingredient</Button>}
      >
        <Tabs value={tab} onValueChange={setTab} label="Stock or recipes" options={[{ value: 'stock', label: 'Stock levels' }, { value: 'recipes', label: 'Recipes' }]} />
      </PageHead>

      {unresolved.length > 0 && (
        <Card style={{ marginBottom: 24 }} data-testid="restock-recovery">
          <CardHead>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={16} strokeWidth={1.75} color="var(--hold)" aria-hidden />
              Restocks to confirm
              <span className="i-count">{unresolved.length}</span>
            </span>
          </CardHead>
          <CardBody style={{ display: 'grid', gap: 4 }}>
            <p className="i-muted" style={NOTE}>These restocks were interrupted or finished while this page was away. They stay here until you confirm them.</p>
            <div className="i-rows">
              {unresolved.map((intent) => {
                const left = asNumber(intent.executionResult?.item?.currentStock);
                return (
                  <div key={intent.id} className="i-row" style={{ flexWrap: 'wrap' }}>
                    <span className="i-row__main" style={{ flex: '1 1 260px', font: '400 14px/1.45 var(--font)', color: 'var(--text-2)' }}>
                      <span>
                        {intent.status === 'EXECUTED'
                          ? <>Restock of <span className="i-strong">{intent.quantity}</span> of {nameOf(intent.itemId)} <span className="i-strong">went through</span>{left != null ? `; stock is now ${left}` : ''}.</>
                          : <>Restock of <span className="i-strong">{intent.quantity}</span> of {nameOf(intent.itemId)} was not confirmed.</>}
                      </span>
                    </span>
                    <span className="i-row__end">
                      {intent.status === 'EXECUTED' ? (
                        <Button size="sm" icon={Check} onClick={() => acknowledge(intent.id).then(() => toast.go('Restock confirmed')).catch((err) => said(err, 'confirm this restock'))}>Got it</Button>
                      ) : (
                        <>
                          <Button size="sm" icon={RefreshCw} onClick={() => { toast.go('Sending the original restock again'); retry(intent).then(() => { refresh(); toast.go(`Restock of ${intent.quantity} ${nameOf(intent.itemId)} done`); }).catch((err) => said(err, 'send this restock again')); }}>Try again</Button>
                          <Button size="sm" variant="ghost" icon={X} onClick={() => abandon(intent.id).then(() => toast.go('Restock dropped')).catch((err) => toast.stop(err?.message || 'This restock already went through. Check the list.'))}>Drop it</Button>
                        </>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </CardBody>
        </Card>
      )}

      {tab === 'stock' && (
        <>
          <div className="i-stat-row" style={{ marginBottom: 24 }}>
            <StatCard label="Ingredients" icon={Package} value={items.length} loading={loadingStock} failed={inventory.isError} />
            <StatCard label="Low on stock" icon={AlertTriangle} value={items.filter(isLow).length} tone={items.some(isLow) ? 'hold' : 'neutral'} hint="At or under the minimum" loading={loadingStock} failed={inventory.isError} />
            <StatCard label="Out of stock" value={items.filter(isOut).length} tone={items.some(isOut) ? 'stop' : 'neutral'} loading={loadingStock} failed={inventory.isError} />
            <StatCard label="Stock value" value={value === null ? '—' : `${unvalued ? 'At least ' : ''}${cedi(value)}`} hint={unvalued ? 'Stock times cost per unit; some items have no cost or level yet' : 'Stock times cost per unit'} loading={loadingStock} failed={inventory.isError} />
          </div>

          {stockFailure ? (
            <Card><Failed testId="stock-failed" title={stockFailure.title} body={stockFailure.body} onRetry={() => inventory.refetch()} /></Card>
          ) : loadingStock ? (
            <div style={{ display: 'grid', gap: 10 }}><Skel h={56} /><Skel h={56} /><Skel h={56} /></div>
          ) : items.length === 0 ? (
            <Card>
              <Empty icon={Package} title="No ingredients yet" body="Add what the kitchen cooks with to track what is left." action={manage ? <Button variant="primary" icon={Plus} onClick={() => setCreateOpen(true)}>Add an ingredient</Button> : undefined} />
            </Card>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 24 }} role="group" aria-label="Show">
                {chips.map((c) => (
                  <Button key={c} size="sm" aria-pressed={filter === c} onClick={() => setFilter(c)} style={filter === c ? CHOSEN : undefined}>
                    {c === 'All' ? 'All' : c === LOW ? 'Low or out' : categoryWords(c)}
                  </Button>
                ))}
              </div>
              {groups.length === 0 ? (
                <Card>
                  <Empty icon={Package} title="Nothing here" body="No ingredient matches this filter." action={<Button onClick={() => setFilter('All')}>Show all</Button>} />
                </Card>
              ) : groups.map(([category, rows]) => (
                <section key={category} className="i-section" aria-label={category}>
                  <div className="i-section__head">
                    <h2 className="i-h2" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>{categoryWords(category)} <span className="i-count">{rows.length}</span></h2>
                  </div>
                  <Card style={{ minWidth: 0 }}>
                    <div className="i-table-wrap">
                    <table className="i-table">
                      <thead>
                        <tr><th>Ingredient</th><th>In stock</th><th data-numeric>Minimum</th><th data-numeric>Cost per unit</th><th data-numeric>Value</th><th>Status</th>{manage && <th />}</tr>
                      </thead>
                      <tbody>
                        {rows.map((item) => {
                          const dishIds = [...new Set((item.recipeIngredients || []).map((r) => r.productId))];
                          return (
                            <tr key={item.id} data-testid={`stock-${item.id}`}>
                              <td style={{ paddingTop: 10, paddingBottom: 10, minWidth: 180 }}>
                                <div style={{ fontWeight: 500, color: 'var(--text)', overflowWrap: 'anywhere' }}>{item.name}</div>
                                {item.supplier && <div className="i-small">{item.supplier}</div>}
                              </td>
                              <td style={{ minWidth: 150 }}>
                                <div className="i-num" style={{ marginBottom: 6, whiteSpace: 'nowrap' }}>{shown(item.currentStock)} {item.unit}</div>
                                <Level item={item} />
                              </td>
                              <td data-numeric style={{ whiteSpace: 'nowrap' }}>{shown(item.minimumStock)} {item.unit}</td>
                              <td data-numeric style={{ whiteSpace: 'nowrap' }}>{cedi(item.costPerUnit)}</td>
                              <td data-numeric style={{ whiteSpace: 'nowrap' }}>{stockValueOf(item) === null ? '—' : cedi(stockValueOf(item))}</td>
                              <td><Tag tone={isOut(item) ? 'stop' : isLow(item) ? 'hold' : 'go'}>{isOut(item) ? 'Out' : isLow(item) ? 'Low' : stockKnown(item) ? 'In stock' : '—'}</Tag></td>
                              {manage && (
                                <td>
                                  <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                                    {isOut(item) && sellOut && dishIds.length > 0 && (
                                      <Button size="sm" title="Sell out every dish that uses this ingredient" busy={sellOutDishes.isPending} onClick={() => sellOutDishes.mutate(dishIds)}>
                                        86 {dishIds.length === 1 ? 'the dish' : `${dishIds.length} dishes`}
                                      </Button>
                                    )}
                                    <Button size="sm" icon={RefreshCw} onClick={() => { setRestocking(item); setQty(''); setQtyError(''); }}>Restock</Button>
                                    <Button size="sm" variant="ghost" icon={Scale} aria-label={`Adjust ${item.name}`} onClick={() => { setAdjusting(item); setChange(''); setChangeError(''); }}>Adjust</Button>
                                    <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${item.name}`} onClick={() => setEditing({ id: item.id, name: item.name, unit: item.unit, currentStock: item.currentStock, minimumStock: item.minimumStock ?? '', costPerUnit: item.costPerUnit ?? '', supplier: item.supplier || '', category: item.category || 'Other', was: item })}>Edit</Button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </Card>
                </section>
              ))}
            </>
          )}
        </>
      )}

      {tab === 'recipes' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16, alignItems: 'start' }}>
          <Card>
            <CardHead style={{ alignItems: 'flex-start' }}>
              <div style={{ display: 'grid', gap: 2 }}>
                <span>Dishes</span>
                <span className="i-small">The price is the dish's cedi price as the server sends it, a dash when it sends none. It sits beside the ingredient cost and is not worked into a margin.</span>
              </div>
            </CardHead>
            {view.pending || recipes.isLoading ? (
              <div style={{ padding: 20, display: 'grid', gap: 8 }}><Skel h={48} /><Skel h={48} /></div>
            ) : recipeFailure ? (
              <div style={{ padding: 20 }}><Failed inline title={recipeFailure.title} onRetry={() => recipes.refetch()} /></div>
            ) : dishes.length === 0 ? (
              <Empty icon={Scale} title="No dishes yet" body="Dishes come from your menu. Add products first, then link their ingredients here." />
            ) : (
              <div className="i-table-wrap">
              <table className="i-table">
                <thead><tr><th>Dish</th><th data-numeric>Sells for</th><th data-numeric>Ingredient cost</th><th data-numeric>Ingredients</th></tr></thead>
                <tbody>
                  {dishes.map((d) => (
                    <tr key={d.id} data-testid={`dish-${d.id}`} data-selected={d.id === productId} onClick={() => setProductId(d.id)} style={{ cursor: 'pointer' }}>
                      <td style={{ overflowWrap: 'anywhere' }}><button type="button" className="i-row-button" aria-pressed={d.id === productId} onClick={(e) => { e.stopPropagation(); setProductId(d.id); }}>{d.name}</button></td>
                      <td data-numeric style={{ whiteSpace: 'nowrap' }}>{cedi(d.priceGhs)}</td>
                      <td data-numeric style={{ whiteSpace: 'nowrap' }}>{d.ingredients?.length ? cedi(d.totalCostGhs) : '—'}</td>
                      <td data-numeric>{d.ingredients?.length || 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </Card>

          <Card>
            <CardHead><span>{dish ? dish.name : 'Recipe'}</span>{dish && <Button size="sm" variant="ghost" iconOnly icon={X} aria-label="Close" onClick={() => setProductId(null)} />}</CardHead>
            <CardBody>
              {!dish ? (
                <p className="i-muted" style={NOTE}>Choose a dish to see what goes into it{manage ? ' and to change its recipe' : ''}.</p>
              ) : (
                <div style={{ display: 'grid', gap: 16 }}>
                  <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap' }}>
                    <div style={{ display: 'grid', gap: 4 }}><div className="i-caption">Sells for</div><div className="i-num" style={{ font: '600 18px/1.3 var(--font)', color: 'var(--text)' }}>{cedi(dish.priceGhs)}</div></div>
                    <div style={{ display: 'grid', gap: 4 }}><div className="i-caption">Ingredient cost</div><div className="i-num" style={{ font: '600 18px/1.3 var(--font)', color: 'var(--text)' }}>{dish.ingredients?.length ? cedi(dish.totalCostGhs) : '—'}</div></div>
                  </div>
                  {dish.ingredients?.length ? (
                    <div style={{ overflowX: 'auto' }}>
                    <table className="i-table" aria-label="Ingredients">
                      <thead><tr><th>Ingredient</th><th data-numeric>Quantity</th><th data-numeric>Cost</th>{manage && <th />}</tr></thead>
                      <tbody>
                        {dish.ingredients.map((ing) => (
                          <tr key={ing.id}>
                            <td>{ing.inventoryItemName}</td>
                            <td data-numeric>{shown(ing.quantityRequired)} {ing.unit}</td>
                            <td data-numeric>{cedi(ing.costGhs)}</td>
                            {manage && <td style={{ textAlign: 'right' }}><Button size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Take ${ing.inventoryItemName} out`} onClick={() => dropLink.mutate({ id: dish.id, itemId: ing.inventoryItemId })} /></td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  ) : (
                    <p className="i-muted" style={NOTE}>No ingredients are linked to this dish yet.</p>
                  )}
                  {manage && (
                    <div style={{ display: 'grid', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 8 }}>
                        <Select aria-label="Ingredient" value={link.inventoryItemId} onChange={(e) => setLink({ ...link, inventoryItemId: e.target.value })}>
                          <option value="">Choose an ingredient</option>
                          {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                        </Select>
                        <Input aria-label="Quantity per dish" type="number" step="any" min="0" placeholder="Quantity" value={link.quantityRequired} onChange={(e) => setLink({ ...link, quantityRequired: e.target.value })} />
                      </div>
                      <div><Button icon={Plus} busy={addLink.isPending} onClick={() => submitLink(dish.id)}>Add to the recipe</Button></div>
                    </div>
                  )}
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="Add an ingredient">
        <form onSubmit={submitCreate} style={{ display: 'grid', gap: 14 }}>
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Tomatoes, chicken thighs" />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} options={categoryOptions(CATEGORIES)} />
            <Select label="Unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} options={UNITS} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <Input label="In stock" type="number" step="any" min="0" value={form.currentStock} onChange={(e) => setForm({ ...form, currentStock: e.target.value })} />
            <Input label="Minimum" type="number" step="any" min="0" value={form.minimumStock} onChange={(e) => setForm({ ...form, minimumStock: e.target.value })} />
            <Input label="Cost per unit (GH₵)" type="number" step="any" min="0" value={form.costPerUnit} onChange={(e) => setForm({ ...form, costPerUnit: e.target.value })} />
          </div>
          <Input label="Supplier" value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={create.isPending}>Add ingredient</Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? `Edit ${editing.name}` : ''}>
        {editing && (
          <form onSubmit={submitEdit} style={{ display: 'grid', gap: 14 }}>
            <p className="i-small" style={NOTE}>The name and the unit ({editing.unit}) are fixed once an ingredient is added.</p>
            <Select label="Category" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })}
              options={categoryOptions([...new Set([...CATEGORIES, editing.category])])} />
            <p data-testid="edit-stock-note" className="i-small" style={NOTE}>
              In stock: {shown(editing.currentStock)} {editing.unit}. To change it, use Restock for a purchase or Adjust for waste or a count.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Input label="Minimum" type="number" step="any" min="0" value={editing.minimumStock} onChange={(e) => setEditing({ ...editing, minimumStock: e.target.value })} />
              <Input label="Cost per unit (GH₵)" type="number" step="any" min="0" value={editing.costPerUnit} onChange={(e) => setEditing({ ...editing, costPerUnit: e.target.value })} />
            </div>
            <Input label="Supplier" value={editing.supplier} onChange={(e) => setEditing({ ...editing, supplier: e.target.value })} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={update.isPending}>Save changes</Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={Boolean(adjusting)} onClose={() => setAdjusting(null)} title={adjusting ? `Adjust ${adjusting.name}` : ''}>
        {adjusting && (
          <form onSubmit={submitAdjust} style={{ display: 'grid', gap: 14 }}>
            <p className="i-small" style={NOTE}>
              In stock: {shown(adjusting.currentStock)} {adjusting.unit}. The change is applied to the stock as it is when it reaches the server, so a sale or restock in the meantime is kept.
            </p>
            <Input label={`Change by (${adjusting.unit})`} hint="-2.5 takes 2.5 off (waste, a miscount); 3 adds 3. Stock never goes below 0." inputMode="decimal"
              value={change} onChange={(e) => { setChange(e.target.value); setChangeError(''); }} />
            {changeError && <div role="alert" className="i-small" style={PROBLEM}>{changeError}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setAdjusting(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={adjust.isPending}>Adjust stock</Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={Boolean(restocking)} onClose={closeRestock} title="Restock">
        {restocking && (
          <form onSubmit={submitRestock} style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'grid', gap: 2 }}>
              <div className="i-h3">{restocking.name}</div>
              <div className="i-small">
                {shown(restocking.currentStock)} {restocking.unit} in stock · {cedi(restocking.costPerUnit)} per {restocking.unit}
              </div>
            </div>
            <Input label={`Quantity bought (${restocking.unit})`} inputMode="decimal" autoFocus placeholder="e.g. 25" value={qty}
              onChange={(e) => { setQty(e.target.value); setQtyError(''); }} hint={qtyError ? undefined : 'A plain number: 12.5, not 1e3.'} />
            {qtyError && <div role="alert" className="i-small" style={PROBLEM}>{qtyError}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={closeRestock}>Cancel</Button>
              <Button type="submit" variant="primary" busy={submitting || restock.isPending}>Restock</Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}

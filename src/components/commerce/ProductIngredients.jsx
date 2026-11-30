/**
 * The stock an item uses, per serving: the recipe the kitchen's stock is
 * counted against. The stock list is GET /restaurant/inventory (an object,
 * { items }, each with currentStock, unit and costPerUnit in cedis); the
 * recipe it starts from is GET /restaurant/recipes. Reading both needs
 * restaurant.inventory.view; linking and unlinking needs
 * restaurant.inventory.manage.
 */
import { useQuery } from '@tanstack/react-query';
import { Link2, Trash2 } from 'lucide-react';

import { Button, Input, Select, Skel, Well } from '@/components/instrument';
import { inventoryApi } from '@/lib/marketplaceApi';
import { fmtCedi } from '@/lib/commerceMoney';
import { QUERY, fmtQuantity, readInventory, readRecipes, servingCostGhs } from '@/lib/productsModel';
import QueryFailed from './QueryFailed';

/** The stock list and the recipes, asked for only when the person may read them. */
export function useProductStock({ enabled }) {
  const inventory = useQuery({ queryKey: [QUERY, 'inventory'], queryFn: async () => readInventory(await inventoryApi.list()), enabled });
  const recipes = useQuery({ queryKey: [QUERY, 'recipes'], queryFn: async () => readRecipes(await inventoryApi.recipes()), enabled });
  return { inventory, recipes };
}

let counter = 0;
export const newRow = () => ({ key: `new-${(counter += 1)}`, inventoryItemId: '', quantityRequired: '' });

export default function ProductIngredients({ rows, onRows, stock, canLink, forProduct }) {
  const { inventory, recipes } = stock;
  const items = inventory.data || [];
  const known = new Map(Object.values(recipes.data || {}).flat().map((i) => [i.inventoryItemId, i.inventoryItemName]));
  // The rows are made from the recipe once it has come; until then there is nothing honest to show.
  const wait = inventory.isLoading || (forProduct && recipes.isLoading) || rows === null;
  const cost = rows ? servingCostGhs(rows, items) : null;
  const change = (key, patch) => onRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <Well style={{ display: 'grid', gap: 10 }} data-testid="ingredients">
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div className="i-label">Ingredients</div>
          <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>The stock one serving uses.</div>
        </div>
        {canLink && (
          <Button size="xs" variant="outline" icon={Link2} disabled={!rows || !inventory.data} onClick={() => onRows([...(rows || []), newRow()])}>
            Link Ingredient
          </Button>
        )}
      </div>

      {inventory.isError ? (
        <QueryFailed query={inventory} inline what="the stock list" right="restaurant.inventory.view" />
      ) : forProduct && recipes.isError ? (
        <QueryFailed query={recipes} inline what="this item's recipe" right="restaurant.inventory.view" />
      ) : wait ? (
        <Skel h={34} />
      ) : (rows || []).length === 0 ? (
        <div style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
          {items.length === 0
            ? 'No stock items yet. Add them on the Stock page first.'
            : 'No ingredients linked, so selling this item does not count against your stock.'}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {rows.map((row, i) => {
            const item = items.find((it) => it.id === row.inventoryItemId);
            const options = [
              { value: '', label: 'Choose a stock item' },
              ...items.map((it) => ({ value: it.id, label: `${it.name} (${[fmtQuantity(it.currentStock), it.unit].filter(Boolean).join(' ')} in stock)` })),
              ...(row.inventoryItemId && !item ? [{ value: row.inventoryItemId, label: known.get(row.inventoryItemId) || 'A stock item that is no longer listed' }] : []),
            ];
            return (
              <div key={row.key} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <Select
                    aria-label={`Ingredient ${i + 1} stock item`} value={row.inventoryItemId} options={options}
                    disabled={!canLink} onChange={(e) => change(row.key, { inventoryItemId: e.target.value })}
                  />
                </div>
                <div style={{ flex: '0 0 120px' }}>
                  <Input
                    aria-label={`Ingredient ${i + 1} quantity`} type="number" step="any" min="0" placeholder="Per serving"
                    value={row.quantityRequired} disabled={!canLink} onChange={(e) => change(row.key, { quantityRequired: e.target.value })}
                  />
                </div>
                <span style={{ flex: '0 0 44px', fontSize: 12, color: 'var(--text-3)' }}>{item?.unit || ''}</span>
                {canLink && <Button iconOnly variant="ghost" size="sm" icon={Trash2} aria-label={`Remove ingredient ${i + 1}`} onClick={() => onRows(rows.filter((r) => r.key !== row.key))} />}
              </div>
            );
          })}
          {cost !== null && (
            <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
              About <span className="i-num" style={{ color: 'var(--text)' }}>{fmtCedi(cost)}</span> of stock per serving, at your stock costs in cedis.
            </div>
          )}
        </div>
      )}
    </Well>
  );
}

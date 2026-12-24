/**
 * What the product is, chosen from the server's list, with the server's
 * suggestion beside it. The suggestion is a button: pressing it chooses it, and
 * nothing is chosen for the person.
 *
 * Not drawn when the server has no subcategories for this kind of product.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sparkles } from '@/components/icons';

import { Button, Select } from '@/components/instrument';
import { products as productsApi } from '@/lib/api';
import { QUERY } from '@/lib/productsModel';
import { choicesFor, readChoices, subcategoryOptions } from '@/lib/subcategories';

const PAUSE = 400; // after the last key

export const useSubcategoryChoices = ({ enabled = true } = {}) => useQuery({
  queryKey: [QUERY, 'subcategories'], queryFn: () => readChoices(productsApi), enabled, staleTime: 10 * 60 * 1000,
});

function useSettled(value) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), PAUSE);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

export default function ProductSubcategoryField({ choices, name, sectionId, category, value, onChange }) {
  const list = choicesFor(choices.data, category);
  const words = useSettled(name.trim());
  const suggest = useQuery({
    queryKey: [QUERY, 'subcategory-suggestion', words, sectionId, category],
    queryFn: async () => (await productsApi.suggestSubcategory({ name: words, sectionId, category }))?.suggestion || null,
    enabled: !value && words.length >= 2 && list.length > 0,
  });

  if (choices.isError) {
    return (
      <Select
        label="Subcategory" value="" disabled options={[{ value: '', label: '—' }]}
        hint="The subcategories could not be loaded, so this is left as it is."
      />
    );
  }
  if (list.length === 0) return null;
  // Help, not a step: when it does not load, the list is still there to choose from.
  const found = !value && suggest.data && list.some((s) => s.id === suggest.data.id) ? suggest.data : null;
  return (
    <div style={{ display: 'grid', gap: 6, alignContent: 'start' }}>
      <Select
        label="Subcategory" value={value} onChange={(e) => onChange(e.target.value)}
        options={subcategoryOptions(list, value, 'None chosen')}
        hint={value || found ? undefined : 'Where customers find it when they browse across shops.'}
      />
      {found && (
        <Button type="button" size="sm" icon={Sparkles} onClick={() => onChange(found.id)} data-testid="use-suggestion" style={{ justifySelf: 'start' }}>
          Use {found.label}
        </Button>
      )}
    </div>
  );
}

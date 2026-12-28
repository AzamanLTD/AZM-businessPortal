import { useState } from 'react';
import { Button, Dialog, Input, Select } from '@/components/instrument';
import { FormProblem } from '@/components/transit/TransitBits';
import { cargoApi } from '@/lib/marketplaceApi';
import { toast } from '@/lib/toast';

const sizes = ['SMALL', 'MEDIUM', 'LARGE'];
export function ParcelSize({ label, value, onChange, empty = 'Choose if required' }) {
  return <Select label={label} value={value} onChange={(e) => onChange(e.target.value)}
    options={[{ value: '', label: empty }, ...sizes.map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() }))]} />;
}

function checked(response) {
  const p = response?.parcelLimits;
  if (response?.success !== true || typeof p?.allowFragile !== 'boolean' ||
      (p.maxSize !== null && !sizes.includes(p.maxSize)) ||
      (p.maxWeightKg !== null && !(Number.isFinite(p.maxWeightKg) && p.maxWeightKg > 0 && p.maxWeightKg <= 5000))) {
    throw new Error('Incomplete settings');
  }
  return p;
}

export default function ParcelLimits() {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const p = checked(await cargoApi.limits());
      setDraft({ ...p, maxWeightKg: p.maxWeightKg ?? '', maxSize: p.maxSize ?? '' });
    } catch {
      setError('Could not load parcel limits. Try again.');
    } finally { setBusy(false); }
  };
  const save = async () => {
    if (busy) return;
    const kg = draft.maxWeightKg === '' ? null : Number(draft.maxWeightKg);
    if (kg !== null && !(kg > 0 && kg <= 5000)) {
      setError('Enter a weight above zero and up to 5000 kg, or leave it blank.');
      return;
    }
    const update = { maxWeightKg: kg, maxSize: draft.maxSize || null, allowFragile: draft.allowFragile };
    setBusy(true);
    try {
      const saved = checked(await cargoApi.saveLimits(update));
      if (Object.keys(update).some((k) => saved[k] !== update[k])) throw new Error('Changed settings');
      setError('');
      setDraft(null);
      toast.go('Parcel limits saved');
    } catch { setError('Save not confirmed. Reopen parcel limits to check.'); }
    finally { setBusy(false); }
  };
  return <>
    <Button busy={busy && !draft} onClick={load}>Parcel limits</Button>
    {!draft && error && <FormProblem>{error}</FormProblem>}
    <Dialog open={!!draft} onClose={() => { if (!busy) { setDraft(null); setError(''); } }} title="Parcel limits" width={420}>
      {draft && <div style={{ display: 'grid', gap: 16 }}>
        <p>For all departures, including parcels awaiting inspection. Leave the weight blank for no extra limit.</p>
        <Input label="Maximum kg per parcel" inputMode="decimal" value={draft.maxWeightKg} disabled={busy}
          onChange={(e) => setDraft({ ...draft, maxWeightKg: e.target.value })} />
        <ParcelSize label="Maximum size" empty="Any size" value={draft.maxSize} onChange={(maxSize) => { if (!busy) setDraft({ ...draft, maxSize }); }} />
        <label><input type="checkbox" checked={draft.allowFragile} disabled={busy}
          onChange={(e) => setDraft({ ...draft, allowFragile: e.target.checked })} /> Accept fragile parcels</label>
        {error && <FormProblem>{error}</FormProblem>}
        <Button variant="primary" busy={busy} onClick={save}>Save parcel limits</Button>
      </div>}
    </Dialog>
  </>;
}

/**
 * A menu section: its name, a line about it, the hours it is served, a picture.
 *
 * POST /api/business/catalog/sections takes the branch too; PATCH takes
 * name, description, displayOrder, availableFrom, availableTo, imageUrl and
 * isActive, and not the branch, so a branch is chosen when a section is made
 * and only shown after.
 *
 * A restaurant's section can also name the kitchen station its dishes go to
 * (GRILL, DRINKS): PATCH /api/business-os/restaurant/sections/:id/station
 * { station: string|null } (restaurant.menu.manage), upper-cased by the
 * server, 50 characters at most. It is saved after the section itself.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';

import { Button, Dialog, Input, Select, Textarea } from '@/components/instrument';
import { request } from '@/lib/api';
import { restaurantOpsApi } from '@/lib/marketplaceApi';
import { toast } from '@/lib/toast';
import { UploadButton, isWebAddress, useImageUpload } from './ProductImages';

const BLANK = { name: '', description: '', availableFrom: '', availableTo: '', imageUrl: '', locationId: '', station: '' };

/** A station as the server keeps it: trimmed, upper case, or null for none. */
export const stationValue = (text) => {
  const s = String(text ?? '').trim().toUpperCase();
  return s ? s : null;
};

export default function ProductSectionDialog({ section, nextOrder, locations, onClose, onSaved, kitchenStations = false }) {
  const editing = Boolean(section);
  const [form, setForm] = useState(() => (section ? {
    name: section.name || '', description: section.description || '', availableFrom: section.availableFrom || '',
    availableTo: section.availableTo || '', imageUrl: section.imageUrl || '', locationId: section.locationId || '',
    station: section.station || '',
  } : BLANK));
  const [problem, setProblem] = useState('');
  const { busy: uploading, upload } = useImageUpload();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const stationBefore = stationValue(section?.station);

  const save = useMutation({
    mutationFn: async ({ body, station }) => {
      const answer = await (editing
        ? request(`/api/business/catalog/sections/${section.id}`, { method: 'PATCH', body: JSON.stringify(body) })
        : request('/api/business/catalog/sections', { method: 'POST', body: JSON.stringify(body) }));
      if (!kitchenStations || station === stationBefore) return { stationSaved: true };
      const id = editing ? section.id : answer?.section?.id;
      if (!id) return { stationSaved: false, stationError: 'The new section was saved, but its id did not come back, so the station could not be set. Edit the section to set it.' };
      try {
        await restaurantOpsApi.setSectionStation(id, station);
        return { stationSaved: true };
      } catch (e) {
        return { stationSaved: false, stationError: e?.message || 'The kitchen station was not saved.' };
      }
    },
    onSuccess: ({ stationSaved, stationError }) => {
      if (stationSaved) toast.go(editing ? 'Section updated' : 'Section added');
      else toast.stop(editing ? 'Section updated, but not its kitchen station' : 'Section added, but not its kitchen station', { description: stationError });
      onSaved();
    },
    onError: (e) => setProblem(e.message || 'The section was not saved.'),
  });

  const submit = () => {
    const name = form.name.trim();
    if (!name) return setProblem('Give the section a name.');
    if (name.length > 100) return setProblem('A section name can be 100 characters at most.');
    if (form.description.length > 300) return setProblem('The description can be 300 characters at most.');
    if (Boolean(form.availableFrom) !== Boolean(form.availableTo)) return setProblem('Give both times the section is served, or neither.');
    if (form.imageUrl.trim() && !isWebAddress(form.imageUrl)) return setProblem('The picture needs a full web address that starts with https://');
    if (kitchenStations && form.station.trim().length > 50) return setProblem('A kitchen station can be 50 characters at most.');
    setProblem('');
    // The edit route stores what it is given, so a cleared field is sent as null, not as an empty string.
    const common = {
      name, description: form.description.trim() || null,
      availableFrom: form.availableFrom || null, availableTo: form.availableTo || null, imageUrl: form.imageUrl.trim() || null,
    };
    save.mutate({
      body: editing ? common : { ...common, displayOrder: nextOrder, ...(form.locationId ? { locationId: form.locationId } : {}) },
      station: stationValue(form.station),
    });
  };

  const branch = locations.find((l) => l.id === form.locationId);

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} title={editing ? 'Edit section' : 'Add a section'} width={480}>
      <div style={{ display: 'grid', gap: 16 }} data-testid="section-dialog">
        <Input label="Name" placeholder="Mains, Drinks, Breakfast" value={form.name} onChange={set('name')} maxLength={100} autoFocus />
        <Textarea label="About this section" hint="Optional. Guests see it above the section." value={form.description} onChange={set('description')} maxLength={300} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          <Input label="Served from" type="time" value={form.availableFrom} onChange={set('availableFrom')} />
          <Input label="Served until" type="time" value={form.availableTo} onChange={set('availableTo')} />
        </div>
        {kitchenStations && (
          <Input
            label="Kitchen station" placeholder="GRILL, DRINKS, PASTRY" value={form.station} onChange={set('station')} maxLength={50}
            hint="Optional. Dishes in this section show at this station on the kitchen screen. Leave it empty for none."
            data-testid="section-station"
          />
        )}
        {locations.length > 0 && (editing ? (
          <div className="i-small">
            Branch: {branch ? branch.label : (form.locationId ? 'A branch not in your list' : 'All branches')}. A section's branch is set when it is added.
          </div>
        ) : (
          <Select
            label="Branch" value={form.locationId} onChange={set('locationId')}
            options={[{ value: '', label: 'All branches' }, ...locations.map((l) => ({ value: l.id, label: l.label || 'Unnamed branch' }))]}
          />
        ))}
        <div style={{ display: 'grid', gap: 8 }}>
          <Input label="Picture" placeholder="Paste a picture's web address" value={form.imageUrl} onChange={set('imageUrl')} />
          <div>
            <UploadButton busy={uploading} onPick={async (file) => { const url = await upload(file); if (url) setForm((f) => ({ ...f, imageUrl: url })); }} />
          </div>
        </div>
        {problem && (
          <div role="alert" data-testid="section-error" className="i-banner i-banner--stop">
            <AlertCircle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">{problem}</div>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button variant="primary" onClick={submit} busy={save.isPending}>{editing ? 'Save section' : 'Add section'}</Button>
        </div>
      </div>
    </Dialog>
  );
}

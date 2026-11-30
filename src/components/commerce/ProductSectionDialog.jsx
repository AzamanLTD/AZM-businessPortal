/**
 * A menu section: its name, a line about it, the hours it is served, a picture.
 *
 * POST /api/business/catalog/sections takes the branch too; PATCH takes
 * name, description, displayOrder, availableFrom, availableTo, imageUrl and
 * isActive, and not the branch, so a branch is chosen when a section is made
 * and only shown after.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { Button, Dialog, Input, Select, Textarea } from '@/components/instrument';
import { request } from '@/lib/api';
import { toast } from '@/lib/toast';
import { UploadButton, isWebAddress, useImageUpload } from './ProductImages';

const BLANK = { name: '', description: '', availableFrom: '', availableTo: '', imageUrl: '', locationId: '' };

export default function ProductSectionDialog({ section, nextOrder, locations, onClose, onSaved }) {
  const editing = Boolean(section);
  const [form, setForm] = useState(() => (section ? {
    name: section.name || '', description: section.description || '', availableFrom: section.availableFrom || '',
    availableTo: section.availableTo || '', imageUrl: section.imageUrl || '', locationId: section.locationId || '',
  } : BLANK));
  const [problem, setProblem] = useState('');
  const { busy: uploading, upload } = useImageUpload();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = useMutation({
    mutationFn: (body) => (editing
      ? request(`/api/business/catalog/sections/${section.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      : request('/api/business/catalog/sections', { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => { toast.go(editing ? 'Section updated' : 'Section added'); onSaved(); },
    onError: (e) => setProblem(e.message || 'The section was not saved.'),
  });

  const submit = () => {
    const name = form.name.trim();
    if (!name) return setProblem('Give the section a name.');
    if (name.length > 100) return setProblem('A section name can be 100 characters at most.');
    if (form.description.length > 300) return setProblem('The description can be 300 characters at most.');
    if (Boolean(form.availableFrom) !== Boolean(form.availableTo)) return setProblem('Give both times the section is served, or neither.');
    if (form.imageUrl.trim() && !isWebAddress(form.imageUrl)) return setProblem('The picture needs a full web address that starts with https://');
    setProblem('');
    // The edit route stores what it is given, so a cleared field is sent as null, not as an empty string.
    const common = {
      name, description: form.description.trim() || null,
      availableFrom: form.availableFrom || null, availableTo: form.availableTo || null, imageUrl: form.imageUrl.trim() || null,
    };
    save.mutate(editing ? common : { ...common, displayOrder: nextOrder, ...(form.locationId ? { locationId: form.locationId } : {}) });
  };

  const branch = locations.find((l) => l.id === form.locationId);

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} title={editing ? 'Edit section' : 'Add a section'} width={480}>
      <div style={{ display: 'grid', gap: 14 }} data-testid="section-dialog">
        <Input label="Name" placeholder="Mains, Drinks, Breakfast" value={form.name} onChange={set('name')} maxLength={100} autoFocus />
        <Textarea label="About this section" hint="Optional. Guests see it above the section." value={form.description} onChange={set('description')} maxLength={300} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          <Input label="Served from" type="time" value={form.availableFrom} onChange={set('availableFrom')} />
          <Input label="Served until" type="time" value={form.availableTo} onChange={set('availableTo')} />
        </div>
        {locations.length > 0 && (editing ? (
          <div style={{ fontSize: 12.5, color: 'var(--text-3)' }}>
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
          <div role="alert" data-testid="section-error" style={{ padding: '10px 12px', borderRadius: 'var(--r3)', background: 'var(--stop-bg)', border: '1px solid var(--stop-edge)', color: 'var(--stop)', fontSize: 12.5 }}>
            {problem}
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

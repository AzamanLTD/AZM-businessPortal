import { useState } from 'react';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { readStayVenue, venueTypes } from '@/lib/stayVenue';
import { Button, Card, CardBody, CardHead, Input, Switch } from '@/components/instrument';

export default function StayVenueCard() {
  const { bizProfile, isOwner, isAdminView, switching, refreshProfile } = useAuth() || {};
  if (!bizProfile?.id || bizProfile.category !== 'HOSPITALITY' || !isOwner || isAdminView || switching) return null;
  return <VenueEditor key={bizProfile.id} business={bizProfile} refreshProfile={refreshProfile} />;
}

function VenueEditor({ business, refreshProfile }) {
  const saved = readStayVenue(business);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const current = draft ?? {
    enabled: !!saved, types: saved?.types ?? [], capacity: String(saved?.capacity ?? ''),
  };
  const change = (patch) => {
    setError('');
    setConfirmed(false);
    setDraft({ ...current, ...patch });
  };
  const types = Object.keys(venueTypes).filter((type) => current.types.includes(type));
  const capacity = current.capacity.trim();
  const valid = !current.enabled || (types.length > 0 && (!capacity || (/^[1-9][0-9]{0,6}$/.test(capacity) && Number(capacity) <= 1000000)));
  const venue = current.enabled ? { enabled: true, types, capacity: capacity ? Number(capacity) : null } : { enabled: false };
  const changed = JSON.stringify(saved ?? { enabled: false }) !== JSON.stringify(venue);

  async function save() {
    if (saving || !valid || !changed) return;
    setSaving(true);
    setError('');
    try {
      const answer = await request('/api/business/profile', {
        method: 'PATCH', headers: { 'x-azaman-business': business.id },
        body: JSON.stringify({ stayVenue: venue }),
      });
      if (answer?.success !== true) throw new Error();
      const fresh = (await refreshProfile())?.business;
      const verified = fresh?.businessMeta?.stayVenue?.enabled === false ? { enabled: false } : readStayVenue(fresh);
      if (fresh?.id !== business.id || JSON.stringify(verified) !== JSON.stringify(venue)) throw new Error();
      setDraft(null);
      setConfirmed(true);
    } catch {
      setError('We could not confirm your venue settings. Check the current settings and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHead>Event hosting</CardHead>
      <CardBody>
        <div className="flex max-w-xl flex-col gap-4">
          <label className="flex min-h-12 items-center justify-between gap-4">
            Offer space for events
            <Switch label="Offer space for events" disabled={saving} checked={current.enabled}
              onChange={(enabled) => change({ enabled })} />
          </label>
          <p className="i-small">Show “Host an event” on your hotel welcome. Guests still need to confirm dates and prices with you.</p>
          {current.enabled && <>
            <fieldset disabled={saving}>
              <legend className="i-text">Which events can you host? Choose at least one.</legend>
              <div className="grid grid-cols-2 gap-x-3">
                {Object.entries(venueTypes).map(([type, label]) => (
                  <label className="flex min-h-12 items-center gap-2" key={type}>
                    <input type="checkbox" checked={types.includes(type)}
                      onChange={(event) => change({ types: event.target.checked ? [...types, type] : types.filter((t) => t !== type) })} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <Input label="Maximum guests (optional)" inputMode="numeric" disabled={saving} value={current.capacity}
              onChange={(event) => change({ capacity: event.target.value })}
              hint={types.length && !valid ? 'Enter a whole number from 1 to 1,000,000 or leave this blank.' : undefined} />
          </>}
          <div><Button variant="primary" busy={saving} disabled={saving || !valid || !changed} onClick={save}>
            {saving ? 'Saving…' : 'Save event hosting'}
          </Button></div>
          {error && <p role="alert" className="i-small">{error}</p>}
          {confirmed && <p role="status" className="i-small">Event hosting saved.</p>}
        </div>
      </CardBody>
    </Card>
  );
}

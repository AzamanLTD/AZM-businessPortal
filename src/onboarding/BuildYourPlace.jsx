import { usePhotoFrame } from '@/components/PhotoFrame';
/**
 * Build your place (plan V.7): the guided set-up for a new business.
 * Questions on the left; on the right the place assembles as they are answered.
 *
 * It uses the portal's existing routes only:
 *   POST /api/business/register          the name, the kind of place and the logo
 *   PATCH /api/business/profile          the logo, the colour (adAccentColor)
 *   POST /api/business/locations         the first outlet, with its opening hours
 *   GET  /api/business/me | locations | products   what the server holds
 *
 * Honesty rules:
 *  - a step is "Saved" only after the server's own copy shows it (each save is
 *    followed by a fresh read, and a read that does not show it is an error);
 *  - the outlet's coordinates are sent only when the person gave them;
 *  - no money is shown anywhere here, and anything unknown reads "—";
 *  - the item names typed in the items step are drafts: an item needs a price,
 *    which is set in Products, so nothing here counts as "on your menu".
 */
import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { business as businessApi, locations as locationsApi } from '@/lib/api';
import { Button, Card, CardBody, Input, Tabs, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { plainError } from '@/lib/growthShared';
import { registerErrorMessage } from '@/lib/onboardingCategories';
import { uploadPicture, validateImageFile } from '@/lib/uploads';
import { safeImageUrl } from '@/lib/safeUrl';
import { useAzTier } from '@/stage/useAzTier';
import WeekHoursFields from '@/components/WeekHoursFields';
import { pastedPair } from '@/lib/locationCoordinates';
import { weekProblem, weekSummary } from '@/lib/weekHours';
import './BuildYourPlace.css';
import AzamanMark from './AzamanMark';
import GoLiveChecklist from './GoLiveChecklist';
import PlaceScene2D from './PlaceScene2D';
import { PLACE_KEYS, usePlaceData } from './usePlaceData';
import { clearDraft, readDraft, writeDraft } from './placeDraft';
import {
  COLOUR_CHOICES, INK, STEPS, VERTICALS, colourConfirmed, confirmedSteps, firstOpenStep,
  normalizeHex, outletBody, outletProblem, profileOf, readability, setupTool, verticalFor,
} from './placeModel';

// The 3D stage loads only when this page is open and 3D will be shown.
const PlaceStage = lazy(() => import('./PlaceStage'));

/** If the stage cannot load or crashes, the flat scene stands in. */
class StageBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

const TITLE = { margin: 0, font: '600 20px/1.3 var(--font)', letterSpacing: '-0.012em', color: 'var(--text)' };
const MAX_ITEMS = 8;

function Saved({ yes }) {
  return <div>{yes === true ? <Tag tone="go">Saved</Tag> : <Tag tone="neutral">{yes === false ? 'Not saved yet' : '—'}</Tag>}</div>;
}

export default function BuildYourPlace() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const data = usePlaceData();
  const { profile, locations, products, loaded, settled } = data;
  const [tier, setTierOverride] = useAzTier();

  const [draft, setDraft] = useState(readDraft);
  const [step, setStep] = useState(draft.step);
  const [error, setError] = useState('');
  const [logoDraft, setLogoDraft] = useState('');
  const [uploading, setUploading] = useState(false);
  const [itemInput, setItemInput] = useState('');
  const seeded = useRef(false);
  const stepsRow = useRef(null);

  const update = (patch) => setDraft((d) => ({ ...d, ...patch }));
  useEffect(() => { writeDraft({ ...draft, step }); }, [draft, step]);

  const confirmed = useMemo(() => confirmedSteps({ profile, locations, products }), [profile, locations, products]);

  // Seed the draft from the server's copy once, and open on the first unconfirmed step.
  useEffect(() => {
    if (!loaded || seeded.current) return;
    seeded.current = true;
    if (profile) {
      setDraft((d) => ({
        ...d,
        vertical: d.vertical || (verticalFor(profile.category) ? profile.category : ''),
        name: d.name || profile.businessName || '',
        colour: normalizeHex(profile.adAccentColor) || d.colour,
      }));
    }
  }, [loaded, profile]);
  useEffect(() => {
    if (!settled) return;
    // No business yet: only the first two steps can be answered.
    if (!profile && step && step !== 'kind' && step !== 'name') { setStep('kind'); return; }
    if (!step) setStep(firstOpenStep(confirmedSteps({ profile, locations, products })));
  }, [settled, step, profile, locations, products]);

  const stepId = step || 'kind';
  const stepIndex = Math.max(0, STEPS.findIndex((s) => s.id === stepId));
  const go = (id) => { setError(''); setStep(id); };
  // On a phone the steps are one row to swipe: keep the present one in sight.
  useEffect(() => {
    const row = stepsRow.current;
    const now = row?.querySelector('[aria-current="step"]');
    if (now && row.scrollWidth > row.clientWidth) row.scrollLeft = now.offsetLeft - row.offsetLeft - (row.clientWidth - now.offsetWidth) / 2;
  }, [stepId]);
  const next = () => go(STEPS[Math.min(STEPS.length - 1, stepIndex + 1)].id);
  const back = () => go(STEPS[Math.max(0, stepIndex - 1)].id);

  // ── Saves. Each one reads the server again and only then counts as saved. ──
  const readMe = async () => {
    const fresh = await businessApi.me();
    qc.setQueryData(PLACE_KEYS.me, fresh);
    return profileOf(fresh);
  };

  const saveName = useMutation({
    mutationFn: async () => {
      const name = draft.name.trim();
      const logoUrl = logoDraft || undefined;
      if (profile) {
        const body = { businessName: name, ...(draft.vertical && draft.vertical !== profile.category ? { category: draft.vertical } : {}), ...(logoUrl ? { logoUrl } : {}) };
        await businessApi.update(body);
      } else {
        await businessApi.register({ businessName: name, category: draft.vertical, country: 'GH', ...(logoUrl ? { logoUrl } : {}) });
      }
      const fresh = await readMe();
      if (!fresh || fresh.businessName !== name) throw new Error('Azaman did not confirm the name. Try again.');
      if (logoUrl && fresh.logoUrl !== logoUrl) throw new Error('The name was saved, but Azaman did not confirm the logo. Try the logo again.');
      return fresh;
    },
    onSuccess: () => { setLogoDraft(''); setError(''); go('colours'); },
    onError: (e) => setError(profile ? plainError(e, 'This could not be saved.') : registerErrorMessage(e, draft.vertical)),
  });

  const saveColour = useMutation({
    mutationFn: async () => {
      const colour = normalizeHex(draft.colour);
      await businessApi.update({ adAccentColor: colour });
      const fresh = await readMe();
      if (!colourConfirmed(fresh, colour)) throw new Error('Azaman did not save the colour, so your place keeps its old one.');
      return fresh;
    },
    onSuccess: () => { setError(''); go('hours'); },
    onError: (e) => setError(plainError(e, 'The colour could not be saved.')),
  });

  const saveOutlet = useMutation({
    mutationFn: async () => {
      const answer = await locationsApi.create(outletBody({ ...draft.outlet, hours: draft.hours }));
      const list = await locationsApi.list();
      qc.setQueryData(PLACE_KEYS.locations(profile?.id), list);
      const made = answer?.location;
      const rows = Array.isArray(list?.locations) ? list.locations : [];
      const found = rows.find((l) => (made?.id ? l.id === made.id : l.label === draft.outlet.label.trim()));
      if (!found) throw new Error('Azaman did not show the outlet after saving it. Check Locations before trying again.');
      return found;
    },
    onSuccess: () => { setError(''); toast.go('Outlet saved'); go('items'); },
    onError: (e) => setError(plainError(e, 'The outlet could not be saved.')),
  });

  const framePhoto = usePhotoFrame();
  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bad = validateImageFile(file);
    if (bad) return setError(bad);
    setUploading(true);
    try {
      const cropped = await framePhoto(file, 'logo');
      if (!cropped) return null;
       setLogoDraft(await uploadPicture(cropped, 'logos')); setError(''); }
    catch (err) { setError(plainError(err, 'The logo could not be added.')); }
    finally { setUploading(false); }
  };

  // ── What the scene shows ──
  const colour = normalizeHex(draft.colour) || INK;
  const readable = readability(colour);
  const sceneName = draft.name.trim();
  const scene = {
    vertical: draft.vertical,
    name: sceneName,
    colour,
    logoUrl: safeImageUrl(profile?.logoUrl) || '',
    saved: {
      name: Boolean(profile) && profile.businessName === sceneName,
      colours: colourConfirmed(profile, colour),
      outlet: confirmed.outlet === true,
      hours: confirmed.hours === true,
      items: confirmed.items === true,
    },
    draftItems: draft.itemNames,
    itemCount: products ? products.length : undefined,
  };
  const vertical = verticalFor(draft.vertical);
  const tool = setupTool(profile?.category);
  const stepSaved = { kind: confirmed.kind, name: confirmed.name && scene.saved.name, colours: scene.saved.colours, hours: confirmed.hours, outlet: confirmed.outlet, items: confirmed.items };
  const reachable = (id) => id === 'kind' || id === 'name' || Boolean(profile);

  const leave = () => { clearDraft(); navigate('/', { replace: true }); };

  const setOutlet = (patch) => update({ outlet: { ...draft.outlet, ...patch } });

  const useMyLocation = () => {
    if (!navigator.geolocation) return setError('This device cannot share its location. You can type the coordinates, or leave them out.');
    navigator.geolocation.getCurrentPosition(
      (p) => setOutlet({ latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) }),
      () => setError('The location was not shared. You can type the coordinates, or leave them out.'),
      { timeout: 10000 },
    );
  };

  const addItem = () => {
    const n = itemInput.trim();
    if (n.length < 2) return setError('Give the item a name of at least 2 characters.');
    if (draft.itemNames.length >= MAX_ITEMS) return setError(`Add up to ${MAX_ITEMS} here; the rest go in Products.`);
    update({ itemNames: [...draft.itemNames, n.slice(0, 80)] });
    setItemInput('');
    setError('');
  };

  if (data.readFailed) return (
    <div role="alert" style={{ padding: 24 }}>
      <p>We could not load your business. Check your connection and try again.</p>
      <Button busy={data.me.isFetching} onClick={() => data.me.refetch()}>Try again</Button>
    </div>
  );

  const flatScene = <PlaceScene2D {...scene} />;
  const outletSaved = confirmed.outlet === true;
  const primary = Array.isArray(locations) ? locations.find((l) => l.isActive !== false) : null;

  return (
    <div className="min-h-screen place" style={{ background: 'var(--bg)' }} data-testid="build-your-place">
      <div style={{ maxWidth: 1180, margin: '0 auto', display: 'grid', gap: 20 }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ width: 40, height: 40, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 'var(--r2)', background: '#111', color: '#fff' }}>
            <AzamanMark size={22} />
          </span>
          <div style={{ flex: 1, minWidth: 160 }}>
            <p style={{ margin: 0, font: '600 15px/1.3 var(--font)', color: 'var(--text)' }}>Build your place</p>
            <p className="i-small" style={{ margin: 0 }}>Step {stepIndex + 1} of {STEPS.length}. Your place takes shape as you answer.</p>
          </div>
        </header>

        <div style={{ display: 'grid', gap: 20, gridTemplateColumns: 'repeat(auto-fit, minmax(min(420px, 100%), 1fr))', alignItems: 'start' }}>
          {/* Questions */}
          <div style={{ display: 'grid', gap: 14 }}>
            <ol aria-label="Steps" className="place-steps" ref={stepsRow}>
              {STEPS.map((s, i) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => reachable(s.id) && go(s.id)}
                    disabled={!reachable(s.id)}
                    aria-current={s.id === stepId ? 'step' : undefined}
                    data-saved={stepSaved[s.id] === true || undefined}
                    className="i-small"
                    style={{
                      borderRadius: 'var(--rp)', cursor: reachable(s.id) ? 'pointer' : 'default',
                      border: `1px solid ${s.id === stepId ? 'var(--accent-ink)' : 'var(--line)'}`,
                      background: stepSaved[s.id] === true ? 'var(--accent-soft)' : 'transparent', color: 'var(--text-2)',
                    }}
                  >
                    {i + 1}. {s.id === 'items' && tool ? tool.title : s.title}
                  </button>
                </li>
              ))}
            </ol>

            <Card>
              <CardBody>
                {!settled || !step ? (
                  <p className="i-muted" role="status" style={{ margin: 0 }}>Loading what you have so far…</p>
                ) : (
                  <div style={{ display: 'grid', gap: 16 }}>
                    {stepId === 'kind' && (
                      <>
                        <div>
                          <h2 style={TITLE}>What kind of place?</h2>
                          <p className="i-muted" style={{ margin: '4px 0 0' }}>Pick the one that fits best. Your place takes its shape.</p>
                        </div>
                        <div style={{ display: 'grid', gap: 8 }} role="radiogroup" aria-label="Kind of place">
                          {VERTICALS.map((v) => (
                            <button
                              key={v.value} type="button" role="radio" aria-checked={draft.vertical === v.value}
                              data-testid={`kind-${v.value}`}
                              onClick={() => update({ vertical: v.value })}
                              style={{
                                textAlign: 'left', minHeight: 56, padding: '8px 14px', borderRadius: 'var(--r2)', cursor: 'pointer',
                                border: `1.5px solid ${draft.vertical === v.value ? 'var(--accent-ink)' : 'var(--line)'}`,
                                background: draft.vertical === v.value ? 'var(--accent-soft)' : 'transparent', color: 'var(--text)',
                              }}
                            >
                              <span style={{ font: '600 15px/1.3 var(--font)' }}>{v.short}</span>
                              <span className="i-small" style={{ display: 'block' }}>{v.blurb}</span>
                            </button>
                          ))}
                        </div>
                        {profile && draft.vertical && draft.vertical !== profile.category && (
                          <p className="i-small" style={{ margin: 0 }}>The kind of place is saved with the name on the next step.</p>
                        )}
                      </>
                    )}

                    {stepId === 'name' && (
                      <>
                        <div>
                          <h2 style={TITLE}>Name and logo</h2>
                          <p className="i-muted" style={{ margin: '4px 0 0' }}>The name goes on your sign. You can add the logo now or later.</p>
                        </div>
                        <Input label="Business name" placeholder="e.g. Ama's Kitchen" value={draft.name} maxLength={100} autoFocus
                          onChange={(e) => update({ name: e.target.value })} />
                        <div style={{ display: 'grid', gap: 8 }}>
                          <span className="i-label">Logo (optional)</span>
                          <label className="i-btn" style={{ width: 'fit-content', cursor: uploading ? 'wait' : 'pointer' }}>
                            {uploading ? 'Adding the picture' : logoDraft || profile?.logoUrl ? 'Choose another picture' : 'Choose a picture'}
                            <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={upload} disabled={uploading} aria-label="Upload your logo" />
                          </label>
                          {logoDraft && <span className="i-small" role="status">Logo ready. It is saved with the name.</span>}
                          {profile?.logoUrl && !logoDraft && <span className="i-small">A logo is saved.</span>}
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <Saved yes={confirmed.name && scene.saved.name} />
                        </div>
                      </>
                    )}

                    {stepId === 'colours' && (
                      <>
                        <div>
                          <h2 style={TITLE}>Colours</h2>
                          <p className="i-muted" style={{ margin: '4px 0 0' }}>Start quiet with ink, or pick one. Your sign repaints as you choose.</p>
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="radiogroup" aria-label="Brand colour">
                          {COLOUR_CHOICES.map((c) => (
                            <button
                              key={c.value} type="button" role="radio" aria-checked={colour === c.value} aria-label={c.label}
                              data-testid={`colour-${c.label.toLowerCase()}`}
                              onClick={() => update({ colour: c.value })}
                              style={{
                                width: 44, height: 44, borderRadius: 'var(--r2)', background: c.value, cursor: 'pointer',
                                border: `2px solid ${colour === c.value ? 'var(--text)' : 'var(--line)'}`,
                              }}
                            />
                          ))}
                          <label className="i-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            Your own
                            <input type="color" aria-label="Pick your own colour" value={colour.toLowerCase()} onChange={(e) => update({ colour: e.target.value })} />
                          </label>
                        </div>
                        <p className="i-small" data-testid="readability" style={{ margin: 0 }}>
                          {readable?.ok
                            ? `Your name is easy to read on this colour (contrast ${readable.ratio.toFixed(1)} to 1).`
                            : `Small lettering is hard to read on this colour (contrast ${readable ? readable.ratio.toFixed(1) : '—'} to 1). Pick a deeper or lighter one.`}
                        </p>
                        <Saved yes={scene.saved.colours} />
                      </>
                    )}

                    {stepId === 'hours' && (
                      <>
                        <div>
                          <h2 style={TITLE}>Opening hours</h2>
                          <p className="i-muted" style={{ margin: '4px 0 0' }}>
                            {outletSaved ? 'These are the hours customers see for your outlet. Change them in Locations.' : 'The hours are saved together with your first outlet on the next step.'}
                          </p>
                        </div>
                        {outletSaved ? (
                          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                            <p data-testid="saved-hours" style={{ margin: 0 }}>{weekSummary(primary?.operatingHours)}</p>
                            <Button size="sm" onClick={() => navigate('/locations')}>Open Locations</Button>
                          </div>
                        ) : (
                          <WeekHoursFields value={draft.hours} onChange={(hours) => update({ hours })} />
                        )}
                        <Saved yes={confirmed.hours} />
                      </>
                    )}

                    {stepId === 'outlet' && (
                      <>
                        <div>
                          <h2 style={TITLE}>Your first outlet</h2>
                          <p className="i-muted" style={{ margin: '4px 0 0' }}>Where customers find you. GPS is optional.</p>
                        </div>
                        {outletSaved ? (
                          <div data-testid="saved-outlet" style={{ display: 'grid', gap: 4 }}>
                            <strong>{primary?.label || '—'}</strong>
                            <span className="i-small">{primary?.address || '—'}</span>
                            <span className="i-small">{weekSummary(primary?.operatingHours)}</span>
                            <span className="i-small">Change it or add more in Locations.</span>
                          </div>
                        ) : (
                          <div style={{ display: 'grid', gap: 12 }}>
                            <Input label="Outlet name" placeholder="Osu branch" value={draft.outlet.label} maxLength={100} onChange={(e) => setOutlet({ label: e.target.value })} />
                            <Input label="Address" placeholder="Street address" value={draft.outlet.address} maxLength={255} onChange={(e) => setOutlet({ address: e.target.value })} />
                            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                              <Input label="City" value={draft.outlet.city} onChange={(e) => setOutlet({ city: e.target.value })} />
                              <Input label="Region" value={draft.outlet.region} onChange={(e) => setOutlet({ region: e.target.value })} />
                            </div>
                            <Input label="Phone (optional)" value={draft.outlet.phoneNumber} maxLength={20} onChange={(e) => setOutlet({ phoneNumber: e.target.value })} />
                            <div style={{ display: 'grid', gap: 8 }}>
                              <span className="i-label">GPS (optional)</span>
                              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                                <Input aria-label="Latitude" placeholder="Latitude" value={draft.outlet.latitude} onChange={(e) => setOutlet(pastedPair(e.target.value) || { latitude: e.target.value })} />
                                <Input aria-label="Longitude" placeholder="Longitude" value={draft.outlet.longitude} onChange={(e) => setOutlet(pastedPair(e.target.value) || { longitude: e.target.value })} />
                              </div>
                              <div><Button size="sm" onClick={useMyLocation}>Use my location</Button></div>
                              <p className="i-small" style={{ margin: 0 }}>In Google Maps, press and hold the spot, copy the two numbers and paste them into either box. Leave both empty to add the outlet by name and address.</p>
                            </div>
                          </div>
                        )}
                        <Saved yes={confirmed.outlet} />
                      </>
                    )}

                    {stepId === 'items' && tool && profile.category !== 'FOOD_BEVERAGE' && (
                      <>
                        <h2 style={TITLE}>{tool.title}</h2>
                        <p className="i-muted" style={{ margin: 0 }}>{tool.help}</p>
                        <p data-testid="server-item-count">{tool.label}: {products?.length ?? "\u2014"}</p>
                        <div><Button style={{ minHeight: 48 }} onClick={() => navigate(tool.to)}>{tool.action}</Button></div>
                      </>
                    )}
                    {stepId === 'items' && (!tool || profile.category === 'FOOD_BEVERAGE') && (
                      <>
                        <div>
                          <h2 style={TITLE}>{tool?.title ?? 'First items'}</h2>
                          <p className="i-muted" style={{ margin: '4px 0 0' }}>
                            {tool?.help ?? 'Plan your first products here. Add prices and photos in Products.'}
                          </p>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <Input aria-label="Item name" placeholder="Item name" value={itemInput} maxLength={80} onChange={(e) => setItemInput(e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem(); } }} />
                          </div>
                          <Button onClick={addItem}>Add</Button>
                        </div>
                        <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: 6 }} data-testid="draft-items">
                          {draft.itemNames.map((n, i) => (
                            <li key={`${n}-${i}`} className="i-small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 32, padding: '0 6px 0 12px', borderRadius: 'var(--rp)', border: '1px dashed var(--line-firm)' }}>
                              {n}
                              <Button size="sm" variant="ghost" aria-label={`Remove ${n}`} onClick={() => update({ itemNames: draft.itemNames.filter((_, j) => j !== i) })}>Remove</Button>
                            </li>
                          ))}
                        </ul>
                        {draft.itemNames.length > 0 && <p className="i-small" style={{ margin: 0 }}>These are drafts. They are not on your {tool ? 'menu' : 'shelf'} until you add them, with prices, in {tool ? 'Menu' : 'Products'}.</p>}
                        <p className="i-small" style={{ margin: 0 }} data-testid="server-item-count">
                          {tool?.label ?? 'Products saved'}: {Array.isArray(products) ? products.length : '—'}
                        </p>
                        <div><Button onClick={() => navigate(tool?.to ?? '/products')}>{tool?.action ?? 'Add them with prices in Products'}</Button></div>
                      </>
                    )}

                    {stepId === 'golive' && (
                      <>
                        <div>
                          <h2 style={TITLE}>Before you go live</h2>
                          <p className="i-muted" style={{ margin: '4px 0 0' }}>What is done and what is left, as Azaman sees it.</p>
                        </div>
                        <GoLiveChecklist
                          profile={profile} locations={locations} products={products}
                          onGo={(to) => (to === '/onboarding' ? go('name') : navigate(to))}
                        />
                      </>
                    )}

                    {error && (
                      <div className="i-banner i-banner--stop" role="alert" data-testid="place-error">
                        <div className="i-banner__body">{error}</div>
                      </div>
                    )}

                    <div className="place-buttons">
                      {stepIndex > 0 && <Button onClick={back}>Back</Button>}
                      {stepId === 'kind' && (
                        <Button variant="primary" onClick={() => (draft.vertical ? next() : setError('Pick the kind of place first.'))}>Continue</Button>
                      )}
                      {stepId === 'name' && (
                        <Button
                          variant="primary" busy={saveName.isPending}
                          onClick={() => {
                            if (!draft.vertical) return setError('Pick the kind of place first.');
                            const n = draft.name.trim();
                            if (n.length < 2 || n.length > 100) return setError('The name must be 2 to 100 characters.');
                            setError('');
                            saveName.mutate();
                          }}
                        >Save name and continue</Button>
                      )}
                      {stepId === 'colours' && (
                        <Button variant="primary" busy={saveColour.isPending}
                          onClick={() => { if (!normalizeHex(draft.colour)) return setError('Pick a colour.'); setError(''); saveColour.mutate(); }}>Save colour and continue</Button>
                      )}
                      {stepId === 'hours' && (
                        <Button variant="primary"
                          onClick={() => { const p = outletSaved ? null : weekProblem(draft.hours); if (p) return setError(p); next(); }}>Continue</Button>
                      )}
                      {stepId === 'outlet' && (outletSaved ? (
                        <Button variant="primary" onClick={next}>Continue</Button>
                      ) : (
                        <Button variant="primary" busy={saveOutlet.isPending}
                          onClick={() => { const p = outletProblem({ ...draft.outlet, hours: draft.hours }); if (p) return setError(p); setError(''); saveOutlet.mutate(); }}>Save outlet and continue</Button>
                      ))}
                      {stepId === 'items' && <Button variant="primary" onClick={next}>Continue</Button>}
                      {stepId === 'golive' && (
                        <Button variant="primary" onClick={leave} disabled={!profile}>Open my portal</Button>
                      )}
                    </div>
                  </div>
                )}
              </CardBody>
            </Card>
          </div>

          {/* The place */}
          <div style={{ position: 'sticky', top: 16, display: 'grid', gap: 10 }}>
            <div className="place-frame" style={{ borderRadius: 'var(--r5, 16px)', overflow: 'hidden', border: '1px solid var(--line)' }} data-testid="place-frame" data-tier={tier}>
              <StageBoundary fallback={flatScene}>
                <Suspense fallback={flatScene}>
                  <PlaceStage scene={scene} label={sceneName ? `${sceneName}, as it looks so far` : 'Your place, as it looks so far'} />
                </Suspense>
              </StageBoundary>
            </div>
            <p className="i-small" style={{ margin: 0 }} data-testid="place-caption">
              {sceneName ? <strong>{sceneName}</strong> : 'Your place'}
              {vertical ? ` · ${vertical.short}` : ''}
              {' · '}
              {scene.saved.name ? 'name saved' : 'not saved yet'}
              {tier === 'still' ? ' · Still view' : ''}
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="i-small">View</span>
              <Tabs
                label="Picture quality"
                value={tier}
                onValueChange={(v) => setTierOverride(v)}
                options={[{ value: 'full', label: 'Full' }, { value: 'lite', label: 'Lite' }, { value: 'still', label: 'Still' }]}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

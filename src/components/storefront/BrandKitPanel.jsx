/**
 * Brand kit, in Store Studio.
 *
 * The owner chooses a logo; its colours are read on this device (nothing is
 * uploaded), a primary, an accent and a neutral are proposed, and every
 * text-on-paper pair is checked for light and dark. A colour that cannot be
 * read is flagged with what to use instead.
 *
 * The primary can be changed alone, or the owner can save the whole palette.
 * "Saved" appears only after the server has answered and the profile read back.
 */
import { useMemo, useRef, useState } from 'react';
import { Button, Dialog, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { business as businessApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { useMay, plainError } from '@/lib/growthShared';
import { cleanHex, contrast } from '@/lib/look/color';
import {
  auditBrand, extractPalette, mayUsePrimary, proposeBrand, readablePrimary, readLogoPixels,
} from '@/lib/brandKit';

const ROLE_LABEL = { primary: 'Primary', accent: 'Accent', neutral: 'Neutral' };

function Swatch({ hex, size = 36 }) {
  return (
    <span
      aria-hidden
      style={{ display: 'inline-block', width: size, height: size, borderRadius: 10, background: hex || 'transparent', border: '1px solid var(--line)', flex: 'none' }}
    />
  );
}

function ColourRow({ role, hex, derived, onPick, raw, disabled }) {
  const invalid = raw != null && !cleanHex(raw);
  const name = ROLE_LABEL[role];
  return (
    <div className="flex items-center gap-3" data-testid={`brand-${role}`}>
      <Swatch hex={hex} />
      <div className="min-w-0 flex-1">
        <div style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>{ROLE_LABEL[role]}</div>
        <input className="i-code" aria-label={name + ' hex code'} placeholder="#123456"
          value={raw ?? hex ?? ''} disabled={disabled} autoComplete="off" spellCheck={false}
          style={{ width: '100%', maxWidth: 144, minHeight: 48, borderRadius: 10, padding: 8, background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--line)' }}
          aria-invalid={invalid} aria-describedby={invalid ? 'error-' + role : undefined}
          onChange={(e) => onPick(role, e.target.value, true)} />
        {invalid && <div id={'error-' + role} className="i-small">Enter three or six hex digits, such as #126495.</div>}
        <div className="i-small i-code">{hex || '—'}{derived ? ' · worked out from your other colours' : ''}</div>
      </div>
      <input
        type="color" disabled={disabled}
        aria-label={`${ROLE_LABEL[role]} colour`}
        value={hex || '#000000'}
        onChange={(e) => onPick(role, e.target.value)}
        style={{ width: 48, height: 48, border: 0, background: 'transparent', cursor: 'pointer' }}
      />
    </div>
  );
}

function IdentitySample({ name, label, colour }) {
  if (!colour) return null;
  const ink = contrast(colour, '#ffffff') >= 4.5 ? '#ffffff' : '#000000';
  return (
    <div className="grid gap-1" style={{ minWidth: 0 }}>
      <span className="i-small">{label}</span>
      <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
        <span aria-hidden="true" style={{ background: colour, color: ink, borderRadius: 15, width: 48, height: 48, flex: 'none', display: 'grid', placeItems: 'center', fontWeight: 800 }}>
          {name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase()}
        </span>
        <div style={{ overflowWrap: 'anywhere' }}>
          <strong>{name}</strong>
          <div className="i-small i-code">{colour}</div>
        </div>
      </div>
    </div>
  );
}

const MAX_LIVERY_NAME = 24; // matches the backend; a name printed on a vehicle body stays short.

/**
 * How a Ride vehicle with no operator photo appears in the app: a generic
 * silhouette painted in the brand accent, carrying the operator's livery name
 * (or business name). The paint is the SAVED brand accent — what customers see
 * now — not a palette being edited above. With no accent chosen, the body is
 * neutral and no colour is invented.
 */
function LiveryPreview({ color, name }) {
  const painted = !!color;
  const paint = color || 'var(--line)';
  // Readable text on the body: white on a dark accent, near-black on a light
  // one; plain text colour when the body is the neutral placeholder.
  const ink = painted ? (contrast(color, '#ffffff') >= 3 ? '#ffffff' : '#111111') : 'var(--text)';
  const label = (name || '').trim().toUpperCase();
  return (
    <div
      data-testid="livery-preview"
      aria-label="How your vehicle appears in Ride"
      style={{ background: 'var(--surface-2, var(--surface))', border: '1px solid var(--line)', borderRadius: 16, padding: 12 }}
    >
      <svg viewBox="0 0 320 150" width="100%" role="img" aria-hidden style={{ display: 'block' }}>
        {/* road */}
        <rect x="0" y="126" width="320" height="5" rx="2.5" fill="var(--line)" />
        {/* cabin (upper tone) */}
        <rect x="150" y="26" width="120" height="44" rx="16" fill={paint} />
        <rect x="160" y="34" width="100" height="28" rx="9" fill="#ffffff" opacity="0.88" />
        {/* body (lower tone, carries the name) */}
        <rect x="22" y="48" width="276" height="66" rx="20" fill={paint} />
        {/* wheels */}
        <circle cx="86" cy="116" r="17" fill="#1a1815" />
        <circle cx="86" cy="116" r="6" fill="#ffffff" />
        <circle cx="244" cy="116" r="17" fill="#1a1815" />
        <circle cx="244" cy="116" r="6" fill="#ffffff" />
        {/* printed livery name on the door */}
        {label
          ? <text data-testid="livery-printed-name" x="40" y="90" fontFamily="var(--font)" fontWeight="800" fontSize={Math.min(22, 313 / Math.max(1, label.length))} letterSpacing="0.5" fill={ink}>{label}</text>
          : <text data-testid="livery-printed-name" x="40" y="90" fontFamily="var(--font)" fontWeight="700" fontSize="18" fill={ink} opacity="0.75">—</text>}
      </svg>
    </div>
  );
}

export default function BrandKitPanel({ onClose }) {
  const { bizProfile, refreshProfile, isAdminView } = useAuth() || {};
  const { may, ready } = useMay();
  // The business's own colour is the owner's, or staff's who may manage settings.
  const maySave = !isAdminView && ready && may('settings.manage');

  const [confirmClose, setConfirmClose] = useState(false);
  const [brand, setBrand] = useState(null); // { primary, accent, neutral }
  const [codes, setCodes] = useState({});
  const [derived, setDerived] = useState({ accent: false, neutral: false });
  const [palette, setPalette] = useState([]);
  const [note, setNote] = useState(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [savedAs, setSavedAs] = useState(null);
  const fileRef = useRef(null);

  // Ride livery: the short name printed on a generic vehicle. Reuses the
  // business name and brand accent; only the optional name is editable here.
  const savedLivery = String(bizProfile?.rideLiveryName ?? bizProfile?.businessMeta?.rideLivery?.name ?? '');
  const [liveryName, setLiveryName] = useState(savedLivery);
  const [liverySaving, setLiverySaving] = useState(false);
  const [liveryError, setLiveryError] = useState(null);
  const [liverySaved, setLiverySaved] = useState(false);
  // The paint is the SAVED brand accent (what Ride shows now), not the palette
  // being edited above; falls back to the ad tint, then to no colour.
  const liveryColor = cleanHex(bizProfile?.brandAccentColor) || cleanHex(bizProfile?.adAccentColor) || null;
  const liveryPrintedName = (liveryName.trim() || bizProfile?.businessName || '').trim();

  const saveLivery = async () => {
    if (!maySave || liverySaving) return;
    const value = liveryName.trim();
    const patch = { rideLiveryName: value === '' ? null : value };
    setConfirmClose(false); setLiverySaving(true); setLiveryError(null); setLiverySaved(false);
    try {
      await businessApi.update(patch);
      let fresh = null;
      try { fresh = (await refreshProfile?.())?.business; } catch { fresh = null; }
      const confirmed = String(fresh?.rideLiveryName ?? fresh?.businessMeta?.rideLivery?.name ?? '');
      if (fresh && (!bizProfile?.id || fresh.id === bizProfile.id) && confirmed === value) { setLiverySaved(true); toast.go(value ? 'Livery name saved' : 'Livery name cleared'); }
      else setLiveryError('The server answered, but the livery name could not be confirmed. Reload before trusting it.');
    } catch (err) {
      setLiveryError(plainError(err, 'Could not confirm the livery name. Reload to check before saving again.'));
    } finally {
      setLiverySaving(false);
    }
  };

  const rows = useMemo(() => (brand ? auditBrand(brand) : []), [brand]);
  const verdict = useMemo(() => mayUsePrimary(brand), [brand]);
  const failing = rows.filter((r) => r.pass === false);
  const shade = brand ? readablePrimary(brand.primary) : null;
  const current = cleanHex(bizProfile?.adAccentColor);

  const editColours = () => {
    setConfirmClose(false);
    setCodes({});
    setBrand({
      primary: current,
      accent: cleanHex(bizProfile?.brandAccentColor),
      neutral: cleanHex(bizProfile?.brandNeutralColor),
    });
    setPalette([]);
    setDerived({ accent: false, neutral: false });
    setNote(null);
    setSaveError(null);
    setSavedAs(null);
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReading(true); setNote(null); setSavedAs(null); setSaveError(null);
    try {
      const pixels = await readLogoPixels(file);
      const found = extractPalette(pixels);
      const proposal = proposeBrand(found);
      setCodes({});
      setPalette(found);
      if (!proposal) {
        setBrand(null);
        setNote(found.length
          ? 'This logo has no colour to take (it is black, white or grey). Pick the primary colour yourself below.'
          : 'No colour could be read from this picture (it may be empty or see-through).');
        if (found.length) setBrand({ primary: null, accent: null, neutral: found[0]?.hex || null });
        setDerived({ accent: false, neutral: false });
      } else {
        setBrand({ primary: proposal.primary, accent: proposal.accent, neutral: proposal.neutral });
        setDerived(proposal.derived);
      }
    } catch (err) {
      setNote(err?.message || 'That picture could not be read.');
    } finally {
      setReading(false);
    }
  };

  const pick = (role, hex, typed = false) => {
    if (saving || reading) return;
    const clean = cleanHex(hex);
    setCodes((prev) => ({ ...prev, [role]: typed ? hex : null }));
    setSavedAs(null); setSaveError(null);
    setBrand((b) => ({ primary: null, accent: null, neutral: null, ...b, [role]: clean }));
    setDerived((d) => ({ ...d, [role]: false }));
  };

  const save = async (whole = false) => {
    if (!verdict.ok || !maySave || saving) return;
    const sent = cleanHex(brand.primary);
    const patch = { adAccentColor: sent };
    if (whole) {
      patch.brandAccentColor = cleanHex(brand.accent);
      patch.brandNeutralColor = cleanHex(brand.neutral);
      if (!patch.brandAccentColor || !patch.brandNeutralColor) return;
    }
    setConfirmClose(false); setSaving(true); setSaveError(null); setSavedAs(null);
    try {
      await businessApi.update(patch);
      // Read the profile back: "saved" is what the server now holds.
      let fresh = null;
      try { fresh = (await refreshProfile?.())?.business; } catch { fresh = null; }
      const confirmed = fresh && (!bizProfile?.id || fresh.id === bizProfile.id) && Object.entries(patch).every(([field, hex]) => cleanHex(fresh?.[field]) === hex);
      if (confirmed) { setSavedAs(Object.values(patch).join(' / ')); toast.go(whole ? 'Palette saved' : 'Brand colour saved'); }
      else setSaveError('The server answered, but the saved colour could not be confirmed. Reload before trusting it.');
    } catch (err) {
      setSaveError(plainError(err, 'Could not confirm the colour. Reload to check before saving again.'));
    } finally {
      setSaving(false);
    }
  };

  const edited = (brand && (
    brand.primary !== current ||
    brand.accent !== cleanHex(bizProfile?.brandAccentColor) ||
    brand.neutral !== cleanHex(bizProfile?.brandNeutralColor) ||
    Object.values(codes).some((v) => v != null && !cleanHex(v))
  )) || liveryName.trim() !== savedLivery.trim();
  const close = () => {
    if (saving || liverySaving) return;
    if (edited) setConfirmClose(true);
    else onClose();
  };

  return (
    <Dialog open onClose={close} containFocus title="Brand kit" width={560}>
      <div className="grid gap-4" data-testid="brand-kit">
        {confirmClose && <div role="alert" className="grid gap-2">
          <strong>Discard unsaved brand changes?</strong>
          <div className="flex flex-wrap gap-2">
            <Button autoFocus onClick={() => setConfirmClose(false)}>Keep editing</Button>
            <Button onClick={onClose}>Discard changes</Button>
          </div>
        </div>}
        <p className="i-muted" style={{ margin: 0 }}>
          Choose colours by hand or start with your logo. The image stays on this device.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={editColours} disabled={reading || saving} data-testid="brand-manual">{brand ? 'Reset to saved colours' : 'Choose colours'}</Button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={onFile} data-testid="brand-logo-input" hidden />
          <Button size="sm" onClick={() => fileRef.current?.click()} disabled={reading || saving}>{reading ? 'Reading…' : brand ? 'Choose another logo' : 'Choose logo'}</Button>
          <span className="i-small">Saved brand colour: <span className="i-code" data-testid="brand-current">{current || '—'}</span></span>
        </div>

        {note && <div className="i-banner i-banner--hold" role="status"><div className="i-banner__body">{note}</div></div>}

        {palette.length > 0 && (
          <div className="flex flex-wrap items-center gap-2" aria-label="Colours found in the logo" data-testid="brand-palette">
            {palette.map((c) => (
              <button key={c.hex} type="button" title={c.hex} aria-label={`Use ${c.hex} as the primary colour`} onClick={() => pick('primary', c.hex)} style={{ background: 'none', border: 0, padding: 0, width: 48, height: 48, cursor: 'pointer' }}>
                <Swatch hex={c.hex} size={28} />
              </button>
            ))}
          </div>
        )}

        {brand && (
          <>
            <div className="grid gap-3">
              {['primary', 'accent', 'neutral'].map((role) => (
                <ColourRow key={role} role={role} hex={brand[role]} derived={derived[role]} onPick={pick} raw={codes[role]} disabled={saving || reading} />
              ))}
            </div>

            <div className="grid gap-3" role="group" aria-label="Brand colour preview" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' }}>
              <IdentitySample label="Primary only" name={bizProfile?.businessName?.trim() || 'Your business'} colour={cleanHex(bizProfile?.brandAccentColor) || brand.primary} />
              <IdentitySample label="Full palette" name={bizProfile?.businessName?.trim() || 'Your business'} colour={brand.accent} />
            </div>
            <p className="i-small" style={{ margin: 0 }}>
              These samples show the accent beside your name. Saving only the primary keeps any existing accent. Saving colours updates your profile immediately, independently of publishing a page.
            </p>
            <div className="grid gap-2" data-testid="brand-checks" aria-label="Readability checks">
              <div style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>Readability (needs 4.5 to 1)</div>
              {rows.map((r) => (
                <div key={r.id} data-testid={`check-${r.id}`} data-pass={String(r.pass)} className="flex items-start gap-2">
                  <span aria-hidden style={{ display: 'inline-block', width: 28, height: 28, borderRadius: 8, flex: 'none', background: r.surface || 'transparent', color: r.text || 'inherit', border: '1px solid var(--line)', textAlign: 'center', font: '700 14px/26px var(--font)' }}>Aa</span>
                  <div className="min-w-0 flex-1">
                    <div className="i-small" style={{ color: 'var(--text)' }}>
                      {r.label}{r.id !== 'primary-button-label' ? ` · ${r.mode}` : ''}
                    </div>
                    {r.fix && <div className="i-small" style={{ color: 'var(--text-2)' }}>{r.fix}</div>}
                  </div>
                  <Tag tone={r.pass === null ? undefined : r.pass ? 'go' : 'stop'}>
                    {r.ratio === null ? '—' : `${r.ratio.toFixed(1)} to 1 · ${r.pass ? 'Passes' : 'Fails'}`}
                  </Tag>
                </div>
              ))}
            </div>

            {!verdict.ok && <div className="i-banner i-banner--stop" role="alert" data-testid="brand-refused"><div className="i-banner__body">{verdict.reason}</div></div>}
            {verdict.ok && failing.length > 0 && (
              <div className="i-banner i-banner--hold" role="status" data-testid="brand-flagged">
                <div className="i-banner__body">
                  {failing.length === 1 ? '1 pair is hard to read' : `${failing.length} pairs are hard to read`}. The primary can still be saved; use the shades above wherever it is text.
                </div>
              </div>
            )}
            {shade && shade !== cleanHex(brand.primary) && (
              <div>
                <Button size="sm" onClick={() => pick('primary', shade)} data-testid="brand-use-readable">Use a readable primary ({shade})</Button>
              </div>
            )}

            <p className="i-small" style={{ margin: 0 }}>
              Save the full palette to update the primary, accent and neutral together. Saving only the primary keeps the other colours unchanged.
            </p>
          </>
        )}

        {bizProfile?.category === 'LOGISTICS' && <div className="grid gap-3" data-testid="livery" style={{ borderTop: '1px solid var(--line)', paddingTop: 16 }}>
          <div>
            <div style={{ font: '600 15px/1.3 var(--font)', color: 'var(--text)' }}>Ride vehicle livery</div>
            <p className="i-muted" style={{ margin: '4px 0 0' }}>
              A Ride vehicle with no photo is painted your brand accent colour and carries your name. Set a shorter name below if your full business name is too long to print; leave it blank to use {bizProfile?.businessName ? <strong>{bizProfile.businessName}</strong> : 'your business name'}.
            </p>
          </div>

          <LiveryPreview color={liveryColor} name={liveryPrintedName} />
          <div className="i-small" style={{ color: 'var(--text-2)' }}>
            Livery colour: <span className="i-code" data-testid="livery-color">{liveryColor || '—'}</span>
            {!liveryColor && ' · choose a brand accent above to paint the vehicle'}
          </div>

          <label className="grid gap-1">
            <span className="i-small" style={{ color: 'var(--text)' }}>Printed name (optional)</span>
            <input
              type="text"
              data-testid="livery-name-input"
              aria-label="Printed livery name"
              value={liveryName}
              maxLength={MAX_LIVERY_NAME}
              placeholder={bizProfile?.businessName || 'Your business name'}
              disabled={!maySave || liverySaving}
              onChange={(e) => { setLiveryName(e.target.value); setLiverySaved(false); setLiveryError(null); }}
              style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }}
            />
            <span className="i-small" style={{ color: 'var(--text-2)' }} data-testid="livery-count">{liveryName.trim().length}/{MAX_LIVERY_NAME}</span>
          </label>

          {liveryError && <div className="i-banner i-banner--stop" role="alert" data-testid="livery-error"><div className="i-banner__body">{liveryError}</div></div>}
          {liverySaved && <div className="i-banner i-banner--go" role="status" data-testid="livery-saved"><div className="i-banner__body">Saved. The server confirmed the livery name.</div></div>}

          <div className="flex justify-end">
            <Button onClick={saveLivery} disabled={!maySave || liverySaving || liveryName.trim() === savedLivery.trim()} data-testid="livery-save">
              {liverySaving ? 'Saving…' : 'Save livery name'}
            </Button>
          </div>
        </div>}

        {saveError && <div className="i-banner i-banner--stop" role="alert" data-testid="brand-save-error"><div className="i-banner__body">{saveError}</div></div>}
        {savedAs && <div className="i-banner i-banner--go" role="status" data-testid="brand-saved"><div className="i-banner__body">Saved. The server confirmed {savedAs}.</div></div>}
        {!maySave && ready && <p className="i-small" style={{ margin: 0 }} data-testid="brand-locked">Your brand colour is set by the owner, or by someone who may manage settings.</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={saving || liverySaving} onClick={close}>Close</Button>
          <Button variant="primary" onClick={() => save(true)} disabled={!brand || !cleanHex(brand.accent) || !cleanHex(brand.neutral) || !verdict.ok || !maySave || saving || reading} data-testid="brand-save-all">Save palette</Button>
          <Button onClick={() => save(false)} disabled={!brand || !verdict.ok || !maySave || saving || reading} data-testid="brand-save">
            {saving ? 'Saving…' : 'Save primary only'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

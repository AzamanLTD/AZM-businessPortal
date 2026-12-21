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
import { cleanHex } from '@/lib/look/color';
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

function ColourRow({ role, hex, derived, onPick }) {
  return (
    <div className="flex items-center gap-3" data-testid={`brand-${role}`}>
      <Swatch hex={hex} />
      <div className="min-w-0 flex-1">
        <div style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>{ROLE_LABEL[role]}</div>
        <div className="i-small i-code">{hex || '—'}{derived ? ' · worked out from your other colours' : ''}</div>
      </div>
      <input
        type="color"
        aria-label={`${ROLE_LABEL[role]} colour`}
        value={hex || '#000000'}
        onChange={(e) => onPick(role, e.target.value)}
        style={{ width: 48, height: 48, border: 0, background: 'transparent', cursor: 'pointer' }}
      />
    </div>
  );
}

export default function BrandKitPanel({ onClose }) {
  const { bizProfile, refreshProfile, isAdminView } = useAuth() || {};
  const { may, ready } = useMay();
  // The business's own colour is the owner's, or staff's who may manage settings.
  const maySave = !isAdminView && ready && may('settings.manage');

  const [brand, setBrand] = useState(null); // { primary, accent, neutral }
  const [derived, setDerived] = useState({ accent: false, neutral: false });
  const [palette, setPalette] = useState([]);
  const [note, setNote] = useState(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [savedAs, setSavedAs] = useState(null);
  const fileRef = useRef(null);

  const rows = useMemo(() => (brand ? auditBrand(brand) : []), [brand]);
  const verdict = useMemo(() => mayUsePrimary(brand), [brand]);
  const failing = rows.filter((r) => r.pass === false);
  const shade = brand ? readablePrimary(brand.primary) : null;
  const current = cleanHex(bizProfile?.adAccentColor);

  const editColours = () => {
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

  const pick = (role, hex) => {
    if (saving || reading) return;
    const clean = cleanHex(hex);
    if (!clean) return;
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
    setSaving(true); setSaveError(null); setSavedAs(null);
    try {
      await businessApi.update(patch);
      // Read the profile back: "saved" is what the server now holds.
      let fresh = null;
      try { fresh = (await refreshProfile?.())?.business; } catch { fresh = null; }
      const confirmed = Object.entries(patch).every(([field, hex]) => cleanHex(fresh?.[field]) === hex);
      if (confirmed) { setSavedAs(Object.values(patch).join(' / ')); toast.go(whole ? 'Palette saved' : 'Brand colour saved'); }
      else setSaveError('The server answered, but the saved colour could not be confirmed. Reload before trusting it.');
    } catch (err) {
      setSaveError(plainError(err, 'The brand colour could not be saved. Nothing was changed.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title="Brand kit" width={560}>
      <div className="grid gap-4" data-testid="brand-kit">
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
              <button key={c.hex} type="button" title={c.hex} aria-label={`Use ${c.hex} as the primary colour`} onClick={() => pick('primary', c.hex)} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
                <Swatch hex={c.hex} size={28} />
              </button>
            ))}
          </div>
        )}

        {brand && (
          <>
            <div className="grid gap-3">
              {['primary', 'accent', 'neutral'].map((role) => (
                <ColourRow key={role} role={role} hex={brand[role]} derived={derived[role]} onPick={pick} />
              ))}
            </div>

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

        {saveError && <div className="i-banner i-banner--stop" role="alert" data-testid="brand-save-error"><div className="i-banner__body">{saveError}</div></div>}
        {savedAs && <div className="i-banner i-banner--go" role="status" data-testid="brand-saved"><div className="i-banner__body">Saved. The server confirmed {savedAs}.</div></div>}
        {!maySave && ready && <p className="i-small" style={{ margin: 0 }} data-testid="brand-locked">Your brand colour is set by the owner, or by someone who may manage settings.</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={() => save(true)} disabled={!brand || !cleanHex(brand.accent) || !cleanHex(brand.neutral) || !verdict.ok || !maySave || saving || reading} data-testid="brand-save-all">Save palette</Button>
          <Button onClick={() => save(false)} disabled={!brand || !verdict.ok || !maySave || saving || reading} data-testid="brand-save">
            {saving ? 'Saving…' : 'Save primary only'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

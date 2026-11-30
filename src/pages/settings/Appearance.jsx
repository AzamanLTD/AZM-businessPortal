/**
 * Appearance: how the portal looks.
 *
 * Two things, kept apart:
 *
 *   The business's look   its colour, paper, rail, corners, backdrop and woven
 *                         band. Set by the owner, or by staff who may manage
 *                         settings. Every change shows at once, on the real
 *                         portal around this page.
 *   Your comfort          light or dark, how much moves, whether the menu
 *                         stays open. Anyone's own, on their own device.
 *
 * A colour is never accepted blind: what is written on it is chosen for
 * contrast (src/lib/look/color.js), and this page shows the result.
 *
 * The look is kept on the server, for the business (businessMeta.portalLook),
 * so every device of everyone who works there sees it. A change shows at once
 * and is saved a moment later; the page says whether it was, and never says
 * "saved" until the server has answered.
 */
import { useEffect, useState } from 'react';
import { Check, CloudOff, Info, LoaderCircle, RotateCcw, Undo2 } from 'lucide-react';

import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { useTheme } from '@/lib/theme';
import { cleanHex } from '@/lib/look/color';
import {
  BACKDROPS, MODES, MOTIONS, PAPERS, PRESETS, RAILS, SHAPES, deriveLook, presetLook,
} from '@/lib/look/looks';
import { Button } from '@/components/instrument';

/** Colours that suit a business: each reads well as a button in light and dark. */
const SWATCHES = [
  '#d9622b', '#c8245c', '#b3261e', '#e0a100', '#1e8a5b', '#0f9b8e',
  '#1f5fd0', '#4b3fd6', '#7a3fb8', '#8a4b2a', '#3d4a5c', '#1a1815',
];

const PAPER_CHIP = {
  warm: 'oklch(0.951 0.012 75)', cool: 'oklch(0.951 0.012 250)', stone: 'oklch(0.951 0 0)', tinted: 'var(--accent-soft)',
};
const MENUS = { drawer: 'Slides out', pinned: 'Stays open' };

function Mini({ look, dark }) {
  const d = deriveLook(look, dark);
  return (
    <span className="az-mini" data-shape={look.shape} style={{ ...d.vars, '--mini-rail': d.report.rail }}>
      <i className="az-mini__rail"><b /></i>
      <i className="az-mini__spine" />
      <span className="az-mini__sheet">
        <span className="az-mini__tab" />
        <span className="az-mini__hero" />
        <span className="az-mini__rows"><span /><span /><span /></span>
        <span className="az-mini__btn" />
      </span>
      <i className="az-mini__spine" />
    </span>
  );
}

function Choice({ label, options, value, onPick, chip }) {
  return (
    <div className="az-look__part">
      <h2>{label}</h2>
      <div className="az-opts" role="group" aria-label={label}>
        {Object.entries(options).map(([id, option]) => (
          <button
            key={id}
            type="button"
            className="az-opt"
            data-on={value === id || undefined}
            aria-pressed={value === id}
            onClick={() => onPick(id)}
          >
            {chip && <span className="az-opt__chip" style={chip(id)} />}
            {typeof option === 'string' ? option : option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Appearance() {
  const { bizProfile, isAdminView } = useAuth() || {};
  const { isOwner, hasPermission } = usePermission();
  const {
    theme, look, setLook, resetLook, retrySave, revertLook, tryLook, isOwnLook, unsaved, saving, report, comfort, setComfort,
  } = useTheme();
  const dark = theme === 'dark';
  // A look being tried under the mouse is put away when the page goes.
  useEffect(() => () => tryLook(null), [tryLook]);

  // The business's look is the owner's to set, or staff's who may manage settings.
  const maySet = !isAdminView && (isOwner || hasPermission('settings.manage'));
  const [typed, setTyped] = useState('');
  const brandColour = cleanHex(bizProfile?.adAccentColor);
  const business = bizProfile?.businessName || 'this business';

  const pickColour = (hex) => { const clean = cleanHex(hex); if (clean) { setTyped(''); setLook({ accent: clean }); } };

  return (
    <div className="az-look" data-testid="appearance">
      <header className="az-look__head">
        <h1>Appearance</h1>
        <p>
          Make the portal {business}&rsquo;s own. Every change shows straight away, here and on every page.
        </p>
      </header>

      {!maySet && (
        <div className="az-look__note" role="note" data-testid="look-locked">
          <Info size={15} style={{ flex: 'none', marginTop: 2 }} />
          <span>
            {isAdminView
              ? 'You are looking in as an Azaman admin. A business’s look is its own to choose, so it cannot be changed from here.'
              : 'The business’s look is set by the owner, or by someone who may manage settings. Your own comfort settings are below.'}
          </span>
        </div>
      )}

      <fieldset disabled={!maySet}>
        <section className="az-look__part" aria-label="Ready-made looks">
          <h2>Start from a look</h2>
          <p>Rest the mouse on one to try it on. Press to keep it.</p>
          <div className="az-looks" onPointerLeave={() => tryLook(null)}>
            {PRESETS.map((preset) => {
              const on = look.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className="az-look-card"
                  data-on={on || undefined}
                  aria-pressed={on}
                  data-testid={`look-${preset.id}`}
                  onPointerEnter={(e) => { if (maySet && e.pointerType === 'mouse') tryLook(presetLook(preset.id)); }}
                  onFocus={() => { if (maySet) tryLook(presetLook(preset.id)); }}
                  onBlur={() => tryLook(null)}
                  onClick={() => setLook(presetLook(preset.id))}
                >
                  <Mini look={presetLook(preset.id)} dark={dark} />
                  <span className="az-look-card__name">
                    {preset.name}
                    {on && <span className="az-look-card__tick" aria-label="In use"><Check size={12} strokeWidth={3} /></span>}
                  </span>
                  <span className="az-look-card__note">{preset.note}</span>
                </button>
              );
            })}
          </div>
        </section>

        <div className="az-look__cols">
          <section className="az-look__part" aria-label="Colour">
            <h2>Your colour</h2>
            <p>Buttons, the tab of the open page, the marks on the rail. Use any colour: your logo&rsquo;s, your sign&rsquo;s.</p>
            <div className="az-swatches">
              {SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className="az-swatch"
                  style={{ background: hex }}
                  data-on={look.accent === hex || undefined}
                  aria-pressed={look.accent === hex}
                  aria-label={`Colour ${hex}`}
                  onClick={() => pickColour(hex)}
                />
              ))}
            </div>
            <div className="az-own">
              <input type="color" aria-label="Pick any colour" value={look.accent} onChange={(e) => pickColour(e.target.value)} />
              <input
                className="i-input"
                aria-label="Colour as a hex code"
                placeholder={look.accent}
                value={typed}
                maxLength={7}
                onChange={(e) => { setTyped(e.target.value); if (/^#?[0-9a-f]{6}$/i.test(e.target.value.trim())) setLook({ accent: cleanHex(e.target.value) }); }}
              />
              {brandColour && brandColour !== look.accent && (
                <button type="button" className="az-opt" onClick={() => pickColour(brandColour)}>
                  <span className="az-opt__chip" style={{ background: brandColour }} />
                  Use your marketplace colour
                </button>
              )}
            </div>
            <div className="az-proof" data-testid="look-proof">
              <span className="az-proof__button">A button</span>
              <span className="az-proof__link">A link</span>
              <span className="az-proof__tint">Selected</span>
            </div>
            <div className="az-proof__say">
              Writing on your colour is {report.text === '#ffffff' ? 'white' : 'black'}, chosen so it can be read
              ({report.textRatio} to 1).
              {report.adjusted && ` Your colour is shown a little ${dark ? 'lighter in dark mode' : 'deeper'} so it stays visible.`}
            </div>
          </section>

          <div style={{ display: 'grid', gap: 22 }}>
            <Choice label="Paper" options={PAPERS} value={look.paper} onPick={(paper) => setLook({ paper })} chip={(id) => ({ background: PAPER_CHIP[id] })} />
            <Choice label="Rail" options={RAILS} value={look.rail} onPick={(rail) => setLook({ rail })} />
            <Choice label="Corners" options={SHAPES} value={look.shape} onPick={(shape) => setLook({ shape })}
              chip={(id) => ({ background: 'var(--surface-sunk)', borderRadius: { crisp: 2, soft: 6, round: 10 }[id] })} />
            <Choice label="Backdrop" options={BACKDROPS} value={look.backdrop} onPick={(backdrop) => setLook({ backdrop })} />
            <Choice label="Woven band" options={{ on: 'Shown', off: 'Hidden' }} value={look.weave ? 'on' : 'off'} onPick={(id) => setLook({ weave: id === 'on' })} />
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <Button variant="ghost" icon={RotateCcw} disabled={!isOwnLook || saving.state === 'saving'} onClick={resetLook} data-testid="look-reset">
            Back to the starting look
          </Button>
        </div>
      </fieldset>

      {/* Whether the look is saved: said only from what the server answered. */}
      <div className="az-look__note" role="status" aria-live="polite" data-testid="look-where" data-state={saving.state}>
        {saving.state === 'failed' ? (
          <>
            <CloudOff size={15} style={{ flex: 'none', marginTop: 2, color: 'var(--stop)' }} />
            <span style={{ flex: 1 }}>
              <strong style={{ color: 'var(--text)' }}>Not saved.</strong> {saving.message} {unsaved
                ? 'The change shows on this screen only, until it is saved or put back.'
                : 'Nothing was changed.'}
            </span>
            {unsaved && (
              <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Button size="sm" icon={RotateCcw} onClick={retrySave} data-testid="look-retry">Try again</Button>
                <Button size="sm" variant="ghost" icon={Undo2} onClick={revertLook} data-testid="look-revert">Put back the saved look</Button>
              </span>
            )}
          </>
        ) : saving.state === 'saving' || saving.state === 'pending' ? (
          <>
            <LoaderCircle size={15} className="animate-spin" style={{ flex: 'none', marginTop: 2 }} />
            <span>Saving for everyone at {business}…</span>
          </>
        ) : saving.state === 'saved' ? (
          <>
            <Check size={15} style={{ flex: 'none', marginTop: 2, color: 'var(--go)' }} />
            <span>Saved. Everyone at {business} sees this look, on every device.</span>
          </>
        ) : (
          <>
            <Info size={15} style={{ flex: 'none', marginTop: 2 }} />
            <span>
              {isOwnLook
                ? `This is ${business}'s look: everyone who works there sees it, on every device.`
                : `${business} is in its starting look. A look chosen here is saved for everyone who works there.`}
            </span>
          </>
        )}
      </div>

      <section className="az-look__part" aria-label="Your comfort" style={{ borderTop: '1px solid var(--line)', paddingTop: 20 }}>
        <h2 style={{ fontSize: 16 }}>Your comfort</h2>
        <p>These are yours, on this device. They change nothing for anyone else.</p>
        <div className="az-look__cols" style={{ marginTop: 6 }}>
          <Choice label="Light or dark" options={MODES} value={comfort.mode} onPick={(mode) => setComfort({ mode })} />
          <Choice label="Movement" options={MOTIONS} value={comfort.motion} onPick={(motion) => setComfort({ motion })} />
          <Choice label="Menu" options={MENUS} value={comfort.menu} onPick={(menu) => setComfort({ menu })} />
        </div>
      </section>
    </div>
  );
}

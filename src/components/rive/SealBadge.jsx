import { useState } from 'react';
import AzRiveLazy from './AzRiveLazy';
import { useAzTier } from '../../stage/useAzTier';

const SEAL_SRC = '/assets/rive/az_seal.riv';

/** Azaman blue: the Seal's colour unless a store has set its own theme colour. */
export const AZAMAN_BLUE = '#0A499E';

const LABEL = { waiting: 'Waiting for payment', confirmed: 'Payment confirmed', failed: 'Payment failed' };

/** Plain, motion-free Seal: used while loading, when the file fails, and on the 'still' tier. */
export function SealStatic({ state = 'waiting', accent = AZAMAN_BLUE, amountText = '', size = 96 }) {
  const mark = state === 'confirmed' ? '✓' : state === 'failed' ? '✕' : '…';
  return (
    <div
      data-testid="seal-static"
      data-state={state}
      style={{ width: size, height: size, borderRadius: '30%', border: `3px ${state === 'waiting' ? 'dashed' : 'solid'} ${accent}`, color: accent }}
      className="flex flex-col items-center justify-center text-center"
    >
      <span style={{ fontSize: size * 0.34, lineHeight: 1 }} aria-hidden="true">{mark}</span>
      {amountText ? <span style={{ fontSize: size * 0.14, marginTop: 4 }}>{amountText}</span> : null}
    </div>
  );
}

/**
 * The Azaman Seal. state: 'waiting' | 'confirmed' | 'failed'.
 * Only show 'confirmed' once the server has confirmed (see stage/states/twinState).
 */
export default function SealBadge({ state = 'waiting', accent, amountText = '', size = 96 }) {
  // Always pass an accent: the store's theme colour when it has one, otherwise Azaman blue.
  accent = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(accent || '') ? (accent.startsWith('#') ? accent : `#${accent}`) : AZAMAN_BLUE;
  const [tier] = useAzTier();
  const [failed, setFailed] = useState(false);
  const label = `${LABEL[state] || LABEL.waiting}${amountText ? `, ${amountText}` : ''}`;
  const fallback = <SealStatic state={state} accent={accent} amountText={amountText} size={size} />;

  if (tier === 'still' || failed) {
    return <span role="img" aria-label={label}>{fallback}</span>;
  }
  return (
    <AzRiveLazy
      src={SEAL_SRC}
      artboard="az_seal"
      stateMachine="State Machine 1"
      viewModel="SealVM"
      enums={{ state }}
      colors={{ accent }}
      strings={{ amountText }}
      fallback={fallback}
      onFail={() => setFailed(true)}
      label={label}
      style={{ width: size, height: size }}
    />
  );
}

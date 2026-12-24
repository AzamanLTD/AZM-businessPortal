/**
 * What a board shows about its new orders: the notice that stays until
 * somebody answers it, the question that turns the sound on, and the sound's
 * own controls. The ringing itself is hooks/useNewOrderAlert.js.
 */
import { useState, useSyncExternalStore } from 'react';

import { BellRing, Volume2, VolumeX } from '@/components/icons';
import { Button, Dialog } from '@/components/instrument';
import {
  getOrderSound, muteOrderSound, setOrderVolume, subscribeOrderSound, testOrderSound, turnOrderSoundOn,
} from '@/lib/orderSound';
import { useAzTier } from '@/stage/useAzTier';
import '@/styles/new-order.css';

const NAMED = 4;
const useOrderSound = () => useSyncExternalStore(subscribeOrderSound, getOrderSound);

const STATE = {
  on: { word: 'Sound on', says: 'New orders ring on this device.' },
  muted: { word: 'Sound off', says: 'Sound is off on this device. New orders show on the screen only.' },
  blocked: { word: 'Sound off: tap to turn on', says: 'This browser keeps the page silent until you press “Turn on sound”.' },
  unsupported: { word: 'No sound here', says: 'This browser cannot play the sound. New orders show on the screen only.' },
};

/** The notice. `what` is the board's word for one and for many. */
export function NewOrderNotice({ fresh, onGotIt, what = ['new order', 'new orders'] }) {
  const [tier] = useAzTier();
  const title = `${fresh.length} ${what[fresh.length === 1 ? 0 : 1]}`;
  const named = fresh.slice(0, NAMED);
  const rest = fresh.length - named.length;
  return (
    <>
      {/* Always on the page, so a screen reader hears it change. */}
      <p className="sr-only" aria-live="assertive" data-testid="new-order-heard">
        {fresh.length > 0 ? `${title}. ${named.map((row) => row.label).join('. ')}` : ''}
      </p>
      {fresh.length > 0 && (
        <section className="no-alert" data-tier={tier} data-testid="new-order-notice" aria-label={title}>
          <span className="no-alert__icon" aria-hidden><BellRing size={26} strokeWidth={1.75} /></span>
          <div className="no-alert__body">
            <p className="no-alert__title">{title}</p>
            <ul className="no-alert__list">
              {named.map((row) => <li key={row.id}>{row.label}</li>)}
              {rest > 0 && <li>and {rest} more</li>}
            </ul>
          </div>
          <Button variant="primary" size="lg" onClick={onGotIt}>Got it</Button>
        </section>
      )}
    </>
  );
}

/** Asked once on a device whose browser is waiting for a touch. Afterwards the button in the head says it. */
export function OrderSoundQuestion() {
  const { status, asked } = useOrderSound();
  if (status !== 'blocked' || asked) return null;
  return (
    <div className="i-banner i-banner--hold" data-testid="order-sound-question" style={{ marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
      <VolumeX size={18} strokeWidth={1.75} aria-hidden />
      <div className="i-banner__body" style={{ flexBasis: 220 }}>
        <div className="i-banner__title">Play a sound when a new order arrives?</div>
        Your browser keeps this page silent until you say yes. You can change it at any time.
      </div>
      <Button size="lg" variant="primary" onClick={() => turnOrderSoundOn()}>Turn on sound</Button>
      <Button size="lg" variant="ghost" onClick={muteOrderSound}>Keep it off</Button>
    </div>
  );
}

/** Says whether a new order will be heard here, and opens volume, mute and the test. */
export function OrderSoundControl() {
  const { status, volume } = useOrderSound();
  const [open, setOpen] = useState(false);
  const [silent, setSilent] = useState(false);
  const state = STATE[status];
  const heard = status === 'on';
  const attempt = async (play) => { setSilent(false); setSilent(!(await play())); };
  return (
    <>
      <Button
        size="lg" className="no-state" icon={heard ? Volume2 : VolumeX} data-heard={heard} data-testid="order-sound-state"
        aria-haspopup={status === 'blocked' ? undefined : 'dialog'}
        onClick={() => { if (status === 'blocked') attempt(turnOrderSoundOn).then(() => { if (getOrderSound().status !== 'on') setOpen(true); }); else setOpen(true); }}
      >
        {state.word}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="New order sound" width={420} containFocus>
        <div className="no-set">
          <p className="i-text" style={{ margin: 0 }} role="status">{state.says} These choices stay on this device.</p>
          {status !== 'unsupported' && (
            <>
              <label className="no-set__row i-text">
                <span>Volume: {volume}%</span>
                <input
                  className="no-set__range" type="range" min={0} max={100} step={5} value={volume}
                  aria-valuetext={`${volume}%`} onChange={(e) => setOrderVolume(e.target.value)}
                />
              </label>
              <div className="no-set__acts">
                <Button size="lg" onClick={() => attempt(testOrderSound)}>Play a test</Button>
                {status === 'on'
                  ? <Button size="lg" variant="ghost" icon={VolumeX} onClick={muteOrderSound}>Mute</Button>
                  : <Button size="lg" variant="primary" icon={Volume2} onClick={() => attempt(turnOrderSoundOn)}>Turn on sound</Button>}
              </div>
              {silent && <p role="alert" className="i-text" style={{ margin: 0, color: 'var(--stop)' }}>The browser did not let the sound play. Check that this site may play sound, and that the device is not on silent.</p>}
            </>
          )}
        </div>
      </Dialog>
    </>
  );
}

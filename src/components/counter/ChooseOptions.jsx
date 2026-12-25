/**
 * What goes with one item before it is on the ticket: its size, its extras.
 *
 * One question at a time. A size or type is one tap, and that tap moves on (or
 * puts the item on the ticket when it was the last question). Extras are ticked
 * and confirmed. A choice that is sold out, or has no cedi price yet, is shown
 * and cannot be pressed, with the reason in words.
 */
import { useMemo, useState } from 'react';

import { Button, Dialog } from '@/components/instrument';
import { ArrowLeft, CheckCircle2 } from '@/components/icons';
import { fmtCedi } from '@/lib/commerceMoney';
import { choicesOf, chosenIn, cleanSelection, leftOf, priceWith } from '@/lib/itemChoices';

const cedis = (pesewas) => fmtCedi(pesewas / 100);
const extraWords = (extra) => (extra === null ? 'No cedi price' : extra === 0 ? null : `${extra > 0 ? '+' : '−'} ${cedis(Math.abs(extra))}`);

/**
 * @param {object} props
 * @param {object} props.product
 * @param {number|null} props.base      the item's own cedi price, in pesewas
 * @param {string} props.into           where it goes, in words: 'cart', 'order', 'round'
 * @param {(selection: object|null) => void} props.onDone
 * @param {() => void} props.onClose
 */
export default function ChooseOptions({ product, base, into, onDone, onClose }) {
  const groups = useMemo(() => choicesOf(product), [product]);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState({});
  const group = groups[step];
  const last = step === groups.length - 1;
  const chosen = chosenIn(group, picked);
  const price = priceWith(product, picked, base);

  const forward = (next) => {
    if (last) onDone(cleanSelection(product, next));
    else setStep(step + 1);
  };
  const press = (name) => {
    if (!group.many) {
      const next = { ...picked, [group.name]: name };
      setPicked(next);
      forward(next);
      return;
    }
    const on = chosen.includes(name);
    // Where only one may be had, another choice takes its place.
    const list = on ? chosen.filter((one) => one !== name) : group.most === 1 ? [name] : [...chosen, name];
    setPicked({ ...picked, [group.name]: list });
  };
  const skip = () => {
    const next = { ...picked, [group.name]: undefined };
    setPicked(next);
    forward(next);
  };

  const full = group.many && group.most > 1 && chosen.length >= group.most;
  return (
    <Dialog open onClose={onClose} title={product.name} width={460}>
      <div style={{ display: 'grid', gap: 16 }} data-testid="choose-options">
        <div>
          <h3 className="i-h3" id="choose-options-question">{group.name}</h3>
          <p className="i-small" style={{ margin: '2px 0 0' }} aria-live="polite">
            {group.many
              ? `${group.needed ? 'Choose at least one' : 'If wanted'}${group.most > 1 ? `, ${group.most} at most` : ''}.`
              : group.needed ? 'Choose one.' : 'Choose one, or go on without.'}
            {groups.length > 1 && ` ${step + 1} of ${groups.length}.`}
          </p>
        </div>
        <div role="group" aria-labelledby="choose-options-question" className="pos-choose">
          {group.options.map((option) => {
            const left = leftOf(product, group.name, option.name);
            const on = chosen.includes(option.name);
            const soldOut = left !== null && left <= 0;
            const off = soldOut || option.extra === null || (full && !on);
            const under = soldOut ? 'Sold out' : [extraWords(option.extra), left !== null ? `${left} left` : null].filter(Boolean).join(' · ');
            return (
              <button key={option.name} type="button" className="pos-choose__one" aria-pressed={on} disabled={off} onClick={() => press(option.name)}>
                <span className="pos-choose__name">{option.name}</span>
                {under && <span className="pos-choose__under i-num">{under}</span>}
              </button>
            );
          })}
        </div>
        {(group.many || !group.needed || step > 0) && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {step > 0 && <Button variant="ghost" size="lg" icon={ArrowLeft} onClick={() => setStep(step - 1)}>Back</Button>}
            {!group.many && !group.needed && <Button size="lg" onClick={skip} style={{ marginLeft: 'auto' }}>Without</Button>}
            {group.many && (
              <Button variant="primary" size="lg" icon={last ? CheckCircle2 : undefined} style={{ flex: 1 }}
                disabled={(group.needed && chosen.length === 0) || price === null} onClick={() => forward(picked)}>
                {last ? `Add to the ${into}${price === null ? '' : ` · ${cedis(price)}`}` : 'Go on'}
              </Button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

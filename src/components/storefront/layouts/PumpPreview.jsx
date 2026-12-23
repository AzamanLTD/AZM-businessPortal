// The two Fuel layouts. Both take the same request and end in the same unpaid
// ticket; they differ in how it is made:
//   pump_board    large number keys fill the page, then fuel and amount
//   pump_ticket   pump number, fuel and amount on one page
// No station sends its pumps to the server, so the customer types the number
// on the pump and names the fuel they want. Nothing here says that a pump is
// free, that a fuel is in stock or what a litre costs.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check } from '@/components/icons';
import { fmtGhs } from '@/lib/cedi';
import { FUELS, PUMP_AMOUNTS, ownAmount, pumpDigits } from '@/lib/pumpRequest';

/** A canopy, two pumps and a car, in the layout's own colours. */
const Forecourt = () => (
  <svg className="sfl-forecourt" viewBox="0 0 340 116" aria-hidden="true" focusable="false">
    <path d="M0 105h340v11H0z" fill="#fff" fillOpacity=".16" />
    <path d="M52 36h9v69h-9zM279 36h9v69h-9z" fill="#fff" fillOpacity=".5" />
    <path d="M26 14h288a6 6 0 0 1 6 6v18H20V20a6 6 0 0 1 6-6z" fill="#fff" />
    <path d="M20 31h300v7H20z" className="sfl-lime" />
    {[90, 226].map((x) => <g key={x} transform={`translate(${x} 0)`}>
      <path d="M-5 99h36v6H-5z" fill="#fff" fillOpacity=".5" />
      <rect y="52" width="26" height="47" rx="4" fill="#fff" />
      <rect x="4" y="57" width="18" height="12" rx="2" fill="var(--tone)" />
      <path d="M4 76h18v4H4z" className="sfl-lime" />
      <path d="M26 64h4a4 4 0 0 1 4 4v18a3.5 3.5 0 0 0 7 0V67l-5-6" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </g>)}
    <path d="M143 98V87c0-4 3-6 7-7l9-2 9-12c2-2 4-3 7-3h16c3 0 5 1 7 4l7 11 5 2c3 1 5 3 5 7v11z" className="sfl-lime" />
    <path d="m167 78 6-8c1-1 2-2 4-2h4v10zM185 68h6c2 0 3 1 4 2l5 8h-15z" fill="var(--tone)" />
    {[160, 199].map((x) => <g key={x}><circle cx={x} cy="98" r="8" fill="#20231f" /><circle cx={x} cy="98" r="3.5" fill="#fff" /></g>)}
  </svg>
);

/** The station this request is for, and the way to choose another. */
function Branch({ station, stations, showAddress, onChange }) {
  const [choosing, setChoosing] = useState(false);
  const list = useId();
  return (
    <div className="sfl-station">
      <div className="sfl-station-now">
        <span><small>Your branch</small><b>{station.title}</b>{showAddress && station.address !== '—' && <small>{station.address}</small>}</span>
        {stations.length > 1 && <button type="button" aria-expanded={choosing} aria-controls={list} onClick={() => setChoosing((on) => !on)}>{choosing ? 'Close' : 'Switch branch'}</button>}
      </div>
      {choosing && <div id={list} role="group" aria-label="Choose your branch" className="sfl-stations">
        {stations.map((x) => <button key={x.id} type="button" aria-pressed={x.id === station.id} onClick={() => { onChange(x.id); setChoosing(false); }}>
          <span><b>{x.title}</b>{x.address !== '—' && <small>{x.address}</small>}</span>{x.id === station.id && <Check size={18} />}
        </button>)}
      </div>}
    </div>
  );
}

function Pick({ legend, options, value, onChange, className = '' }) {
  return (
    <fieldset className="sfl-ask">
      <legend>{legend}</legend>
      <div className={`sfl-options ${className}`}>{options.map(([key, title]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{title}</button>))}</div>
    </fieldset>
  );
}

/** Which fuel and for how much: the same two questions in both layouts. */
function FuelAndAmount({ request, set }) {
  const field = useId();
  const own = request.choice === 'own';
  const wrong = own && request.own.trim() !== '' && ownAmount(request.own) === null;
  return <>
    <Pick legend="Which fuel?" options={FUELS.map((x) => [x, x])} value={request.fuel} onChange={(fuel) => set({ fuel })} className="sfl-options--three" />
    <Pick legend="How much?" options={[...PUMP_AMOUNTS.map((x) => [x, `GH₵ ${x}`]), ['own', 'Own amount']]} value={request.choice} onChange={(choice) => set({ choice })} />
    {own && <label className="sfl-money" htmlFor={field}>Amount in GH₵
      <input id={field} inputMode="decimal" autoComplete="off" maxLength={9} value={request.own} aria-invalid={wrong || undefined} aria-describedby={wrong ? `${field}-wrong` : undefined} onChange={(e) => set({ own: e.target.value })} />
      {wrong && <small id={`${field}-wrong`}>Enter an amount above zero, with no more than two decimals.</small>}
    </label>}
  </>;
}

function Keypad({ value, onChange }) {
  return (
    <div className="sfl-keys" role="group" aria-label="Pump number keys">
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <button key={n} type="button" onClick={() => onChange(pumpDigits(value + n))}>{n}</button>)}
      <button type="button" className="sfl-key-word" disabled={!value} onClick={() => onChange('')}>Clear</button>
      <button type="button" onClick={() => onChange(pumpDigits(`${value}0`))}>0</button>
      <button type="button" className="sfl-key-word" disabled={!value} onClick={() => onChange(value.slice(0, -1))}>Delete</button>
    </div>
  );
}

/** What is still to be answered, said beside the button that waits for it. */
function Go({ missing, onClick, children }) {
  const hint = useId();
  return <>
    <button type="button" className="sfl-cta" disabled={missing.length > 0} aria-describedby={missing.length ? hint : undefined} onClick={onClick}><span>{children}</span><ArrowRight size={18} /></button>
    {missing.length > 0 && <p id={hint} className="sfl-meta">Still needed: {missing.join(', ')}.</p>}
  </>;
}

function Ticket({ pump, fuel, amount, onBack }) {
  const rows = [['Pump number', pump], ['Fuel', fuel], ['Amount', fmtGhs(amount)]];
  return (
    <section className="sfl-pad">
      <div className="sfl-slip sfl-pump-review">
        <header><h3 data-step tabIndex={-1}>Show the attendant</h3><strong className="sfl-unpaid">Not paid</strong></header>
        <dl>
          {rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>
        <p>No money has been taken. This request stays on your phone.</p>
      </div>
      <button type="button" className="sfl-back" onClick={onBack}><ArrowLeft size={18} /> Change request</button>
    </section>
  );
}

export default function PumpPreview({ template, title, stations, showAddress }) {
  const [branch, setBranch] = useState(stations[0].id);
  const station = stations.find((x) => x.id === branch) || stations[0];
  // A pump number is meaningful only at one branch. Reset even if a refresh
  // removed the selected branch while the customer was reviewing the ticket.
  return <BranchRequest key={JSON.stringify([station.id, template])} {...{ template, title, stations, showAddress, station, setBranch }} />;
}

function BranchRequest({ template, title, stations, showAddress, station, setBranch }) {
  const board = template === 'pump_board';
  const [step, setStep] = useState(board ? 'pump' : 'form');
  const [request, setRequest] = useState({ pump: '', fuel: '', choice: '', own: '' });
  const root = useRef(null);
  const shown = useRef(step);
  const field = useId();
  const set = (change) => setRequest((now) => ({ ...now, ...change }));
  const { pump, fuel, choice } = request;
  const amount = choice === 'own' ? ownAmount(request.own) : choice || null;
  const missing = [!pump && 'pump number', !fuel && 'fuel', !amount && 'amount'].filter(Boolean);

  // Each step starts at its top, with its heading read out.
  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    const phone = root.current.closest('.sfl-phone');
    if (phone) phone.scrollTop = 0;
    root.current.querySelector('[data-step]')?.focus({ preventScroll: true });
  }, [step]);

  return (
    <div ref={root} className="sfl-pump" data-step-name={step} data-testid={step === 'review' ? 'pump-review' : undefined}>
      <header className="sfl-pad sfl-tone">
        {(step === 'pump' || step === 'form') && <Forecourt />}
        <Branch station={station} stations={stations} showAddress={showAddress} onChange={setBranch} />
      </header>
      {step === 'review' ? <Ticket pump={pump} fuel={fuel} amount={amount} onBack={() => setStep(board ? 'fuel' : 'form')} />
        : step === 'pump' ? <section className="sfl-pad">
          <h3 data-step tabIndex={-1}>{title}</h3>
          <p>Type the number shown on the pump.</p>
          <output className="sfl-number" aria-label="Pump number" aria-live="polite">{pump || '—'}</output>
          <Keypad value={pump} onChange={(next) => set({ pump: next })} />
          <Go missing={pump ? [] : ['pump number']} onClick={() => setStep('fuel')}>Continue</Go>
        </section>
          : step === 'fuel' ? <section className="sfl-pad">
            <button type="button" className="sfl-back" onClick={() => setStep('pump')}><ArrowLeft size={18} /> Change pump</button>
            <h3 data-step tabIndex={-1}>Pump {pump}</h3>
            <FuelAndAmount request={request} set={set} />
            <Go missing={missing} onClick={() => setStep('review')}>Review request</Go>
          </section>
            : <section className="sfl-pad">
              <div className="sfl-slip sfl-slip--form">
                <h3 data-step tabIndex={-1}>{title}</h3>
                <label className="sfl-money" htmlFor={field}>Pump number
                  <input id={field} inputMode="numeric" autoComplete="off" value={pump} onChange={(e) => set({ pump: pumpDigits(e.target.value) })} />
                </label>
                <FuelAndAmount request={request} set={set} />
              </div>
              <Go missing={missing} onClick={() => setStep('review')}>Review request</Go>
            </section>}
    </div>
  );
}

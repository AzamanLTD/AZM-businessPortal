import { useState } from 'react';
import { ChevronLeft, ChevronRight } from '@/components/icons';
import { Button } from '@/components/instrument';
import { PAPER, WELCOME_DEFAULTS, WELCOME_FIELDS, readLogoTone, validWelcome, welcomeInk, welcomeLogo } from '@/lib/storefrontWelcome';
import { supportsWelcome, useWelcomeServices } from './WelcomeServices';
import './BusinessWelcome.css';

function WelcomePhone({ business, settings, tier, services, logo }) {
  const [selected, setSelected] = useState(null);
  const [failed, setFailed] = useState(false);
  const [tone, setTone] = useState(null);
  const name = business.businessName?.trim() || '—';
  const location = business.address?.trim();
  const initials = name.split(/\s+/).filter((part) => part && part !== '&')
    .slice(0, 2).map((part) => Array.from(part)[0].toUpperCase()).join('');
  const current = selected === 'browse' ? services.browse : services.choices.find((choice) => choice.name === selected && !choice.disabled);
  const ink = welcomeInk(business, settings.palette === 'logo' && tone);
  const back = () => setSelected(null);
  return (
    <div className="bw-preview">
      <div aria-label="Business welcome preview" role="region" className="bw-phone" data-tier={tier}
        data-entered={Boolean(current)} style={{ '--bw-ink': ink, '--bw-paper': PAPER }}>
        {current && <button type="button" aria-label="Back to welcome" className="bw-back" onClick={back}><ChevronLeft size={25} /></button>}
        <div className="bw-scene">
          <div className="bw-hero">
            <div className={'bw-wash bw-' + settings.template}>
              <svg aria-hidden="true" viewBox="0 0 390 34" preserveAspectRatio="none">
                <path opacity=".25" d="M0 0H390V26C261 -10 178 55 0 18Z" />
                <path d="M0 0H390V14C244 47 158 -5 0 23Z" />
              </svg>
            </div>
            <div className="bw-identity">
              <div className={'bw-mark bw-' + settings.motion} aria-hidden="true">
                {logo && !failed ? (
                  <img src={logo} crossOrigin="anonymous" referrerPolicy="no-referrer" alt="" onError={() => setFailed(true)} />
                ) : initials || '—'}
              </div>
              <h3>{name}</h3>
              {location && <small>{location}</small>}
            </div>
          </div>
          <div className="bw-body" aria-live="polite">
            {current ? <>
              <h4>{current.title}</h4>
              <p>{current.description}</p>
              <button type="button" className="bw-browse" onClick={back}>Return to preview</button>
            </> : <>
              <h4>{services.heading}</h4>
              {services.choices.map(({ name: label, icon: Icon, hint, disabled }) => (
                <button key={label} type="button" className="bw-choice" disabled={disabled} onClick={() => setSelected(label)}>
                  <Icon size={27} />
                  <span><b>{label}</b><small>{hint}</small></span>
                  {!disabled && <ChevronRight size={19} className="bw-next" />}
                </button>
              ))}
              <button type="button" className="bw-browse" onClick={() => setSelected('browse')}>{services.browse.name}</button>
            </>}
          </div>
        </div>
      </div>
      {settings.palette === 'logo' && logo && (
        <img hidden alt="" referrerPolicy="no-referrer" crossOrigin="anonymous" src={welcomeLogo(business.logoUrl, true)}
          onLoad={(event) => setTone(readLogoTone(event.currentTarget))} />
      )}
      {settings.palette === 'logo' && !tone && <p className="i-small">Brand colors appear when the logo has no readable color.</p>}
    </div>
  );
}

function ActiveWelcome({ business, category, content, scope, value, onChange }) {
  const [tier, setTier] = useState('full');
  const [replay, setReplay] = useState(0);
  const [dineOnly, setDineOnly] = useState(false);
  const canSimulate = category === 'FOOD_BEVERAGE' && business.selfServiceDineIn === true;
  const services = useWelcomeServices({ business, scope, category, content, dineOnly: canSimulate && dineOnly });
  const logo = welcomeLogo(business.logoUrl);
  return <>
    <div className="bw-controls">
      {WELCOME_FIELDS.map(([field, label, options]) => (
        <label key={field}>{label}
          <select className="i-input" value={value[field]} onChange={(event) => onChange({ ...value, [field]: event.target.value })}>
            {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </label>
      ))}
      {canSimulate && <label>Dine-in only in preview
        <input type="checkbox" checked={dineOnly} onChange={(event) => setDineOnly(event.target.checked)} />
      </label>}
      <label>Customer motion
        <select className="i-input" value={tier} onChange={(event) => setTier(event.target.value)}>
          <option value="full">Full</option><option value="lite">Lite</option><option value="still">Still</option>
        </select>
      </label>
      <Button variant="primary" type="button" onClick={() => setReplay((n) => n + 1)}>Replay welcome</Button>
      <p className="i-small">Try a service in the preview. Availability varies by customer and outlet. The preview respects reduced motion and never places an order.</p>
      <p className="i-small">Customer motion is for preview only. Service settings stay with the outlet.</p>
      {services.retry && <Button type="button" variant="outline" onClick={() => services.retry()}>Retry availability</Button>}
    </div>
    <WelcomePhone key={JSON.stringify([logo, value, tier, replay, dineOnly])} business={business} settings={value} tier={tier} services={services} logo={logo} />
  </>;
}

export default function BusinessWelcome({ value, schemaVersion, onChange, ...props }) {
  const [previous, setPrevious] = useState(WELCOME_DEFAULTS);
  if (!supportsWelcome(props.category)) return null;
  const valid = validWelcome(value, schemaVersion);
  function toggle(event) {
    if (valid) setPrevious(value);
    onChange(event.target.checked ? previous : null);
  }
  return (
    <section className="i-card bw-editor">
      <div className="bw-grid">
        <div className="bw-intro">
          <h2 className="i-h3">Business welcome</h2>
          <p className="i-small">Choose how customers arrive. Leave this off to open your storefront directly.</p>
          <label>Show welcome<input type="checkbox" checked={value != null} onChange={toggle} disabled={value == null && schemaVersion !== undefined && schemaVersion !== 1} /></label>
          {value != null && !valid && <p role="alert" className="i-small">This welcome is unsupported. Turn it off to clear it or reload Experience Studio.</p>}
        </div>
        {valid && <ActiveWelcome {...props} value={value} onChange={onChange} />}
      </div>
    </section>
  );
}

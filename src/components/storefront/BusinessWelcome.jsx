import { useLayoutEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, MoreHorizontal } from '@/components/icons';
import { Button } from '@/components/instrument';
import { layoutItems } from '@/lib/storefrontPresentation';
import { safeImageUrl } from '@/lib/safeUrl';
import { PAPER, PLACEMENT_LABELS, WELCOME_DEFAULTS, WELCOME_FIELDS, readLogoTone, validPlacement, validWelcome, welcomeInk, welcomeLogo } from '@/lib/storefrontWelcome';
import { supportsWelcome, useWelcomeServices } from './WelcomeServices';
import { useWelcomeWater } from './useWelcomeWater';
import './BusinessWelcome.css';

function Photo({ url, className }) {
  const [failed, setFailed] = useState(null);
  const src = safeImageUrl(url);
  if (!src?.startsWith('https://') || failed === src || !/\.(png|jpe?g|webp|avif)$/i.test(new URL(src).pathname)) return null;
  return <img className={className} alt="" src={src} referrerPolicy="no-referrer" onError={() => setFailed(src)} />;
}

function PreviewFeed({ business, current, items, back, following, onFollow }) {
  return (
    <div className="bw-content">
      <div className="bw-details">
        <span><b>{business.address || business.businessName || '—'}</b>
          {business.description && <small>{business.description}</small>}
        </span>
        <button type="button" className="bw-follow" aria-pressed={following} onClick={onFollow}>{following ? 'Following' : '+ Follow'}</button>
      </div>
      <div className="bw-current">
        <b>{current.name}</b>
        <button type="button" aria-label="Return to preview" onClick={back}>Change</button>
      </div>
      <h4>{current.title}</h4>
      <p>{current.description}</p>
      {(current.items ?? items).slice(0, 10).map((item) => (
        <div key={item.id} className="bw-row">
          <div>
            <b>{item.title}</b>
            <small>{[item.day, item.time, item.note, item.description].filter(Boolean).join(' · ')}</small>
            {item.price && <strong>{item.previewPrice || item.price}</strong>}
          </div>
          <Photo url={item.images?.[0]} />
        </div>
      ))}
    </div>
  );
}

function WelcomePhone({ business, settings, tier, services, logo, placement, items, selected, choose, jump }) {
  const [failed, setFailed] = useState(false);
  const [tone, setTone] = useState(null);
  const [following, setFollowing] = useState(false);
  const name = business.businessName?.trim() || '—';
  const location = business.address?.trim();
  const initials = name.split(/\s+/).filter((part) => part && part !== '&')
    .slice(0, 2).map((part) => Array.from(part)[0].toUpperCase()).join('');
  const ink = welcomeInk(business, settings.palette === 'logo' && tone);
  const sub = services.choices.find((action) => action.options && !action.disabled);
  const choices = selected === sub?.name && sub ? sub.options : services.choices;
  const current = selected === 'browse' ? services.browse
    : [...services.choices, ...(sub?.options || [])].find((action) => !action.options && !action.disabled && action.name === selected);
  const entered = Boolean(current);
  const { phone, feed, front, rear } = useWelcomeWater({ entered, placement, tier, template: settings.template });
  const back = () => choose(null);
  useLayoutEffect(() => {
    if (jump && entered) feed.current.scrollTop = jump % 2 ? 310 : 0;
  }, [jump, entered, feed]);
  return (
    <div className="bw-preview">
      <div ref={phone} aria-label="Business welcome preview" role="region" className="bw-phone" data-tier={tier}
        data-placement={placement} data-entered={entered} style={{ '--bw-ink': ink, '--bw-paper': PAPER }}>
        <div className="bw-art"><Photo url={business.coverPhotoUrl} /></div>
        <svg className="bw-sea" aria-hidden="true"><path ref={rear} /><path ref={front} /></svg>
        <div ref={feed} className="bw-feed" hidden={!entered} tabIndex={0} aria-label="Scroll the storefront preview">
          {entered && <PreviewFeed business={business} current={current} items={items} back={back}
            following={following} onFollow={() => setFollowing((value) => !value)} />}
        </div>
        {entered ? <>
          <div className="bw-mast"><h3>{name}</h3>{location && <small>{location}</small>}</div>
          <div aria-hidden="true" className="bw-pill"><span>{name}</span></div>
        </> : (
          <div className="bw-choices">
            <div className="bw-identity"><h3>{name}</h3>{location && <small>{location}</small>}</div>
            <div className="bw-options" aria-live="polite">
              <h4>{choices === services.choices ? services.heading : 'How should it reach you?'}</h4>
              {choices.map(({ name: label, icon: Icon, hint, disabled }) => (
                <button key={label} type="button" className="bw-choice" disabled={disabled} onClick={() => choose(label)}>
                  <Icon size={30} /><span><b>{label}</b><small>{hint}</small></span>
                  {!disabled && <ChevronRight size={20} className="bw-next" />}
                </button>
              ))}
              <button type="button" className="bw-browse" onClick={() => choose('browse')}>{services.browse.name}</button>
            </div>
          </div>
        )}
        <div className="bw-top">
          <button type="button" aria-label={entered || choices !== services.choices ? 'Back to welcome' : services.browse.name + ' directly'}
            onClick={entered || choices !== services.choices ? back : () => choose('browse')}><ChevronLeft size={25} /></button>
          {entered && <button type="button" aria-label="Reopen welcome" onClick={back}><MoreHorizontal size={24} /></button>}
        </div>
        <div className="bw-mark" aria-hidden="true">
          <div className={'bw-face bw-' + settings.motion}>
            {logo && !failed ? (
              <img src={logo} crossOrigin="anonymous" referrerPolicy="no-referrer" alt="" onError={() => setFailed(true)} />
            ) : initials || '—'}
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

function ActiveWelcome({ business, category, content, scope, value, onChange, placement = 'center', onPlacement }) {
  const [tier, setTier] = useState('full');
  const [replay, setReplay] = useState(0);
  const [selected, setSelected] = useState(null);
  const [jump, setJump] = useState(0);
  const [simulation, setSimulation] = useState('');
  const canSimulate = category === 'FOOD_BEVERAGE' && business.selfServiceDineIn === true;
  const services = useWelcomeServices({ business, scope, category, content,
    dineOnly: canSimulate && simulation === 'dine', aheadOnly: canSimulate && simulation === 'ahead' });
  const catalogue = useMemo(() => category === 'FUEL' ? [] : layoutItems(category, content), [category, content]);
  const items = services.items ?? catalogue;
  // Once a choice expires, a later opening must not re-enter it for the owner.
  const valid = !selected || selected === 'browse' || services.choices.some((action) => !action.disabled
    && (action.name === selected || action.options?.some((option) => !option.disabled && option.name === selected)));
  useLayoutEffect(() => {
    if (!valid) {
      setSelected(null);
      setJump(0);
    }
  }, [valid]);
  const logo = welcomeLogo(business.logoUrl);
  function choose(action) {
    setSelected(action);
    setJump(0);
  }
  function replayWelcome() {
    choose(null);
    setReplay((n) => n + 1);
  }
  function jumpToHeader() {
    if (!selected || services.choices.some((action) => action.name === selected && action.options)) setSelected('browse');
    setJump((n) => n + 1);
  }
  return <>
    <div className="bw-controls">
      <label>Logo placement
        <select className="i-input" value={placement} onChange={(event) => { onPlacement(event.target.value); choose('browse'); }}>
          {Object.entries(PLACEMENT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      {WELCOME_FIELDS.map(([field, label, options]) => (
        <label key={field}>{label}
          <select className="i-input" value={value[field]} onChange={(event) => { choose(null); onChange({ ...value, [field]: event.target.value }); }}>
            {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
        </label>
      ))}
      {canSimulate && <label>Dine-in only in preview
        <input type="checkbox" checked={simulation === 'dine'} onChange={(event) => { choose(null); setSimulation(event.target.checked ? 'dine' : ''); }} />
      </label>}
      {canSimulate && services.canOrderAhead && <label>Order ahead only in preview
        <input type="checkbox" checked={simulation === 'ahead'} onChange={(event) => { choose(null); setSimulation(event.target.checked ? 'ahead' : ''); }} />
      </label>}
      <label>Customer motion
        <select className="i-input" value={tier} onChange={(event) => { choose(null); setTier(event.target.value); }}>
          <option value="full">Full</option><option value="lite">Lite</option><option value="still">Still</option>
        </select>
      </label>
      <Button variant="primary" type="button" onClick={replayWelcome}>Replay welcome</Button>
      <Button variant="ghost" type="button" onClick={jumpToHeader}>{jump % 2 ? 'See the banner ↑' : 'See the compact header ↓'}</Button>
      <p className="i-small">Choose a service, then scroll inside the phone to see the compact header.</p>
      <p className="i-small">Motion, service availability and following are simulated here. No orders or follows are placed. Customers see the services available at their outlet.</p>
      {services.retry && <Button type="button" variant="outline" onClick={() => services.retry()}>Retry availability</Button>}
    </div>
    <WelcomePhone key={JSON.stringify([logo, value, tier, replay, simulation])} business={business} settings={value} tier={tier}
      services={services} logo={logo} placement={placement} items={items} selected={selected} choose={choose} jump={jump} />
  </>;
}

export default function BusinessWelcome({ value, schemaVersion, onChange, ...props }) {
  const [previous, setPrevious] = useState({ welcome: WELCOME_DEFAULTS });
  if (!supportsWelcome(props.category)) return null;
  const valid = validWelcome(value, schemaVersion) && validPlacement(props.placement);
  function toggle(event) {
    if (valid) setPrevious({ welcome: value, placement: props.placement });
    onChange(event.target.checked ? previous.welcome : null);
    if (event.target.checked && previous.placement) props.onPlacement(previous.placement);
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

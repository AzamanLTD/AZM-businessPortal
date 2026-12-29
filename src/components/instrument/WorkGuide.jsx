import { createContext, useContext, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { resolveNav } from '@/lib/nav';
import { markTourComplete, shouldShowTour } from './ProductTour';
import { Dialog } from './Dialog';
import Button from './Button';

const Replay = createContext(null);
export const useWorkGuide = () => useContext(Replay);

const starts = {
  RETAIL: ['Shop', '/products', 'Add your first product', 'Add a photo and a price. For clothing, add each size and its measurement ranges.'],
  RESTAURANT: ['Eat', '/products', 'Build your menu', 'Start with one dish. Set the price and any choices the kitchen needs to see.'],
  HOTEL: ['Stay', '/hotel-rooms', 'Set up a room', 'Check the room type, nightly price and availability before taking a booking.'],
  TRANSIT: ['Ride', '/transit', 'Plan a departure', 'Check the origin, destination and departure time before making seats available.'],
  FUEL: ['Fuel', '/fuel-board', 'Check your stations', 'Review the grades and prices at each station before your first shift.'],
};

export const supportsWorkGuide = kind => Object.hasOwn(starts, kind);

// Put dedicated workstations ahead of shared lists when a grant opens both.
const tasks = {
  '/transit-cargo': 'Find a parcel and check its destination before handover.',
  '/transit-fleet': 'Find the vehicle by registration and check its seating plan.',
  '/hotel-housekeeping': 'Find your assigned room and check its cleaning status.',
  '/hotel-front-desk': 'Check today’s arrivals and find the guest you are expecting.',
  '/hotel-event-entry': 'Choose the event and scan the guest’s pass. Wait for confirmation before admitting them.',
  '/restaurant-kitchen': 'Open the kitchen queue and check the next ticket.',
  '/restaurant-tables': 'Find the right table on the floor plan.',
  '/dine-in': 'Find the open table and check the items on its tab.',
  '/transit-manifests': 'Choose the correct departure and check the passenger list.',
  '/transit-counter': 'Confirm the journey and seat before issuing a ticket.',
  '/transit': 'Review your departures and their times.',
  '/fuel-board': 'Check the station and the grade before checking prices.',
  '/pos': 'Check the location and price before starting a sale.',
  '/retail-inventory': 'Find a product and check how many are available.',
  '/hotel-rooms': 'Review room types and availability before helping a guest.',
  '/reservations': 'Find the reservation and confirm the dates and guest details.',
  '/products': 'Find an item and check its current price and options.',
  '/restaurant-inventory': 'Review what is available for the kitchen today.',
  '/orders': 'Open an order and check what the customer requested.',
  '/messages': 'Find a customer conversation and read their latest message.',
};

// Every destination comes from the same filtered map as the desk. Titles
// cannot grant access and a guide never submits a transaction.
export function workSteps(props) {
  if (!supportsWorkGuide(props.businessType) || props.isAdmin || props.isAdminView) return [];
  const [, path, title, body] = starts[props.businessType];
  const pages = resolveNav(props).flatMap(d => d.groups.flatMap(g =>
    g.items.map(item => ({ ...item, area: d.label, section: g.label }))));
  const find = to => pages.find(item => item.to === to);
  if (props.isOwner) {
    return [
      ['Build your place', 'Check your business details and location. Customers will use them to find you.', '/onboarding'],
      [title, body, path],
      ['Bring in your team', 'Invite each person and review their role and access before they start work.', '/employees'],
    ].map(([heading, text, to]) => ({ heading, text, page: find(to) })).filter(step => step.page);
  }
  const options = Object.keys(tasks).map(find).filter(Boolean);
  const other = pages.filter(page => !['Home', 'Settings'].includes(page.area) && !tasks[page.to]);
  const tools = [...options, ...other].slice(0, 2);
  return [
    { heading: 'Your first shift', text: 'Check your schedule on Today. Confirm your assigned location with your manager before starting work.', page: find('/') },
    ...tools.map(page => ({ heading: page.label, text: tasks[page.to] || 'Explore this tool and check with your manager before making changes.', page })),
    { heading: 'Ready for work', text: 'Use the bottom bar to choose an area, then the top bar to find a tool. Ask your manager if you need different access.', page: tools[0] || find('/') },
  ];
}

const tall = { minHeight: 48 };

function Walkthrough({ steps, close, scope, name, isOwner }) {
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const { heading, text, page } = steps[index];
  const Icon = page.icon;
  const last = index === steps.length - 1;
  function finish() {
    markTourComplete('work-guide', scope);
    close();
  }
  function openTool() {
    finish();
    navigate(page.to);
  }
  return (
    <Dialog open onClose={finish} label={isOwner ? 'Business setup guide' : 'First shift guide'}>
      <div aria-live="polite" style={{ margin: -20 }}>
        <div style={{ background: '#47C6FF', color: '#08090C', padding: 24, overflowWrap: 'anywhere' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong style={{ flex: 1 }}>{name}</strong>
            <span>{index + 1} of {steps.length}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 20 }}>
            <h2 style={{ flex: 1, margin: 0, lineHeight: 1.08, fontSize: 30 }}>{heading}</h2>
            <Icon aria-hidden size={52} strokeWidth={1.5} />
          </div>
        </div>
        <div style={{ padding: 20 }}>
          <div className="i-small">{[...new Set([page.area, page.section, page.label])].join(' / ')}</div>
          <p style={{ lineHeight: 1.5 }}>{text}</p>
          <Button type="button" style={{ ...tall, width: '100%' }} variant="primary" onClick={last ? openTool : () => setIndex(index + 1)}>
            {last ? 'Open ' + page.label : 'Next'}
          </Button>
          {!last && <Button type="button" style={{ ...tall, width: '100%' }} variant="outline" onClick={openTool}>Open {page.label}</Button>}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            {index > 0 && <Button type="button" style={tall} variant="ghost" onClick={() => setIndex(index - 1)}>Back</Button>}
            <Button type="button" style={tall} variant="ghost" onClick={finish}>{last ? 'Finish' : 'Skip'}</Button>
          </div>
          <div className="i-small">Replay from your account menu under Work guide.</div>
        </div>
      </div>
    </Dialog>
  );
}

export function WorkGuide({ navProps, scope, enabled, children }) {
  const location = useLocation();
  const [replay, setReplay] = useState(null);
  const [dismissed, setDismissed] = useState(null);
  const steps = enabled ? workSteps(navProps) : [];
  const key = JSON.stringify([scope, navProps.isOwner ? 'owner' : 'staff', navProps.businessType, steps.map(s => s.page.to)]);
  const show = steps.length > 0 && (replay === key || (location.pathname === '/' && dismissed !== key && shouldShowTour('work-guide', key)));
  return (
    <Replay.Provider value={steps.length ? () => setReplay(key) : null}>
      {children}
      {show && <Walkthrough
        key={key}
        scope={key}
        steps={steps}
        name={[navProps.bizProfile.businessName, starts[navProps.businessType][0], navProps.isOwner ? 'Owner' : 'Staff'].filter(Boolean).join(' / ')}
        isOwner={navProps.isOwner}
        close={() => { setReplay(null); setDismissed(key); }}
      />}
    </Replay.Provider>
  );
}

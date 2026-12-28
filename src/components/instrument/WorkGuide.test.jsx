import { beforeEach, expect, test } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { WorkGuide, useWorkGuide, workSteps } from './WorkGuide';

const props = (businessType, isOwner, right) => ({
  businessType, isOwner, bizProfile: { businessName: 'Shop A' },
  hasPermission: key => [key].flat().includes(right),
});

beforeEach(() => localStorage.clear());

test.each([
  ['RETAIL', '/products', 'retail.view', '/retail-inventory'],
  ['RESTAURANT', '/products', 'restaurant.kitchen.view', '/restaurant-kitchen'],
  ['HOTEL', '/hotel-rooms', 'hotel.housekeeping.manage', '/hotel-housekeeping'],
  ['TRANSIT', '/transit', 'transit.manifests.view', '/transit-manifests'],
  ['FUEL', '/fuel-board', 'fuel.board.manage', '/fuel-board'],
])('%s separates owner setup and the worker’s own tools', (kind, path, right, destination) => {
  expect(workSteps(props(kind, true)).map(s => s.page.to)).toEqual(['/onboarding', path, '/employees']);
  const pages = workSteps(props(kind, false, right)).map(s => s.page.to);
  expect(pages).toContain(destination);
  expect(pages).not.toContain('/employees');
  expect(pages).not.toContain('/onboarding');
});

function Desk() {
  const open = useWorkGuide();
  return <><output>{useLocation().pathname}</output>{open && <button onClick={open}>Replay</button>}</>;
}
function app(scope, right, enabled = true) {
  return <MemoryRouter><WorkGuide scope={scope} enabled={enabled} navProps={props('HOTEL', false, right)}>
    <Desk />
  </WorkGuide></MemoryRouter>;
}
const click = name => fireEvent.click(screen.getByRole('button', { name }));

test('skip is scoped, replay works and the selected task opens its page', () => {
  const { rerender } = render(app('a:1', 'hotel.housekeeping.manage'));
  expect(screen.getByText('Shop A / Stay / Staff')).toBeTruthy();
  click('Skip');
  expect(screen.queryByRole('dialog')).toBeNull();
  click('Replay');
  click('Next');
  click('Back');
  click('Skip');
  rerender(app('a:2', 'hotel.housekeeping.manage'));
  click('Next');
  click('Open Housekeeping');
  expect(screen.getByText('/hotel-housekeeping')).toBeTruthy();
});

test('a withdrawn tool disappears mid-guide, and unknown access hides replay', () => {
  const { rerender } = render(app('a:1', 'hotel.housekeeping.manage'));
  click('Next');
  rerender(app('a:1', 'hotel.guests.view'));
  expect(screen.queryByText('Open Housekeeping')).toBeNull();
  click('Next');
  expect(screen.getByText('Open Front desk')).toBeTruthy();
  rerender(app('a:1', null, false));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Replay')).toBeNull();
});

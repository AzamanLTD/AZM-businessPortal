// A refusal is said as what it is, in one place (src/lib/refusal.js), and
// every helper that turns a failed request into words asks it: a business
// that is not verified yet is never told it lacks a right.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { businessRefusal, refusalMessage, refusalWords } from './refusal';
import { feedOf } from '@/components/home/homeFigures';
import { failure } from './peopleKit';
import { loadFailure } from './hotelModel';
import { failureText } from './restaurantModel';
import { plainError } from './growthShared';
import QueryFailed from '@/components/commerce/QueryFailed';
import { Problem } from '@/components/growth/Problem';
import OrderLine from '@/components/counter/OrderLine';

afterEach(cleanup);

const unverified = Object.assign(new Error('KYB verification required before posting on the marketplace.'), { statusCode: 403, code: 'KYB_REQUIRED' });
const suspended = Object.assign(new Error('Your business is suspended. Contact support.'), { statusCode: 403, code: 'BUSINESS_SUSPENDED' });
const noRight = Object.assign(new Error('You do not have permission. Required: invoices.view'), { statusCode: 403, requiredPermission: 'invoices.view' });

describe('refusalWords', () => {
  it('says a business not verified yet is not verified, points to verification and names no right', () => {
    const words = refusalWords(unverified, { right: 'restaurant.dinein.manage' });
    expect(words.kind).toBe('unverified');
    expect(words.to).toBe('/kyb');
    expect(`${words.title} ${words.line} ${words.body}`).toMatch(/verified/);
    expect(`${words.title} ${words.line} ${words.body}`).not.toMatch(/restaurant\.dinein\.manage|Team Access/);
  });
  it('names the right for a missing right, from the caller or the server', () => {
    expect(refusalWords(noRight, { right: ['orders.view', 'orders.manage'] }).line).toBe('Not open to you: it needs orders.view or orders.manage.');
    expect(refusalWords(noRight).line).toBe('Not open to you: it needs invoices.view.');
  });
  it('says a suspended business is suspended', () => {
    expect(refusalWords(suspended).kind).toBe('suspended');
  });
  it('is nothing for a failure that is not a refusal', () => {
    expect(refusalWords(Object.assign(new Error('x'), { statusCode: 500 }))).toBeNull();
    expect(refusalWords(new Error('Failed to fetch'))).toBeNull();
    expect(businessRefusal(noRight)).toBeNull();
  });
  it('a change refused for the business says so; any other keeps the server\'s words', () => {
    expect(refusalMessage(unverified, 'x')).toMatch(/not verified yet/);
    expect(refusalMessage(noRight, 'x')).toBe(noRight.message);
    expect(refusalMessage(null, 'Not saved.')).toBe('Not saved.');
  });
});

describe('every refusal-to-words helper takes the one rule', () => {
  it('the home page feeds keep the error of a refusal', () => {
    const feed = feedOf({ isError: true, error: unverified }, () => null);
    expect(feed.state).toBe('refused');
    expect(feed.error).toBe(unverified);
  });

  it.each([
    ['people', () => failure(unverified, { what: 'the team', right: 'employees.view' })],
    ['hotel', () => loadFailure(unverified, { what: 'the guests', right: 'hotel.guests.view' })],
    ['restaurant', () => failureText(unverified, 'the guest book')],
  ])('%s pages say the business is not verified, not a right', (_, words) => {
    const { title, body } = words();
    expect(`${title} ${body}`).toMatch(/not verified yet/);
    expect(`${title} ${body}`).not.toMatch(/You do not have|Team Access|Required/);
  });

  it('the growth pages\' messages say so too', () => {
    expect(plainError(unverified, 'Not saved.')).toMatch(/not verified yet/);
    expect(plainError(unverified, 'Not saved.')).not.toMatch(/marketplace/);
  });

  it('the shared failure notices say so', () => {
    render(<QueryFailed error={unverified} what="the tabs" right="restaurant.dinein.manage" testId="qf" />);
    expect(screen.getByTestId('qf').textContent).toMatch(/not verified yet/);
    expect(screen.getByTestId('qf').textContent).not.toMatch(/You do not have the right|restaurant\.dinein\.manage/);
    render(<Problem error={unverified} what="the saved versions" right="showcase.manage" testId="pr" />);
    expect(screen.getByTestId('pr').textContent).toMatch(/not verified yet/);
    expect(screen.getByTestId('pr').textContent).not.toMatch(/refused|showcase\.manage/);
  });

  it('the counter\'s open tabs, refused to an unverified business, point to verification', () => {
    render(<MemoryRouter><OrderLine tabs={[]} failed error={unverified} now={Date.now()} tableLabels={{}} /></MemoryRouter>);
    const said = screen.getByTestId('order-line-unverified');
    expect(said.textContent).toMatch(/not verified yet/);
    expect(said.querySelector('a').getAttribute('href')).toBe('/kyb');
    expect(screen.queryByTestId('order-line-failed')).toBeNull();
  });
});

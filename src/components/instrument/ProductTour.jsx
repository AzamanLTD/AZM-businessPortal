import { Joyride, STATUS } from 'react-joyride';
import { useEffect, useState, useCallback } from 'react';
import { reveal } from '@/components/desk/pageParts';

const TOUR_STORAGE_KEY = 'azm-bp-tour-completed';

/**
 * Guided product tour (react-joyride), one tour per surface. Steps are
 * declared against stable `data-tour` anchors; at run time each tour is
 * filtered down to the steps whose anchor is actually mounted, so a tour
 * degrades gracefully when a section is hidden (e.g. no revenue chart
 * yet) instead of erroring the whole run.
 */
const tourSteps = {
  dashboard: [
    {
      target: '[data-tour="dashboard-kpis"]',
      content: 'Your key business metrics at a glance — orders, revenue, and fulfillment update in real time.',
    },
    {
      target: '[data-tour="dashboard-revenue"]',
      content: 'Track revenue trends over the last 30 days.',
    },
    {
      target: '[data-tour="main-nav"]',
      content: 'Use the bottom bar to choose an area, then the top bar to switch tools.',
    },
    {
      target: '[data-tour="notification-bell"]',
      content: 'New orders, messages, and alerts land here.',
    },
  ],
  orders: [
    {
      target: '[data-tour="orders-header"]',
      content: 'See the newest orders, or change between columns and a list, here.',
    },
    {
      target: '[data-tour="orders-columns"]',
      content: 'Each column is where an order stands. Open an order to see it and move it on. New orders appear by themselves.',
    },
  ],
  employees: [
    {
      target: '[data-tour="employees-grid"]',
      content: 'Your team — everyone who works here. Click a card for shifts, payroll, and permissions.',
    },
    {
      target: '[data-tour="employees-add"]',
      content: 'Add new employees and assign them roles and schedules.',
    },
  ],
};

export function visibleTourSteps(tourName) {
  return (tourSteps[tourName] || []).flatMap((step) => {
    const target = document.querySelector(step.target);
    if (!target) return [];
    if (step.target !== '[data-tour="main-nav"]') return [step];
    const names = Array.from(target.querySelectorAll('.az-bar__label'), (el) => el.textContent.trim()).filter(Boolean);
    if (!names.length) return [step];
    const areas = new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
    return [{ ...step, content: 'Your bottom bar shows ' + areas + '. Choose an area, then use the top bar to switch tools.' }];
  });
}

/**
 * The page scrolls inside the desk, not with the window. The library's own
 * scrolling reckons with the window and left the spotlight on the bar above
 * the page, so each step's part is brought into sight here instead.
 */
async function bringIntoSight({ step }) {
  const target = typeof step?.target === 'string' ? document.querySelector(step.target) : null;
  reveal(target)?.scrollIntoView?.({ block: target.offsetHeight > window.innerHeight / 2 ? 'start' : 'center', behavior: 'auto' });
}

export function ProductTour({ tourName, run, onClose, scope }) {
  const [steps, setSteps] = useState([]);

  useEffect(() => {
    if (!run) { setSteps([]); return; }
    // Only keep steps whose anchor is mounted when the tour starts.
    setSteps(visibleTourSteps(tourName));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, tourName]);

  // react-joyride 3 reports through onEvent (its v2 `callback` is gone): a
  // tour finished or skipped is remembered, so it does not come back.
  const handleEvent = useCallback((data) => {
    const { status } = data;
    if (status === STATUS.FINISHED || status === STATUS.SKIPPED) {
      markTourComplete(tourName, scope);
      onClose?.();
    }
  }, [tourName, scope, onClose]);

  // No anchors mounted (yet) — nothing to tour, don't leave a dangling run.
  useEffect(() => {
    if (run && steps && steps.length === 0) onClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps]);

  if (!steps.length) return null;

  return (
    <Joyride
      steps={steps}
      run={run}
      continuous
      onEvent={handleEvent}
      locale={{ back: 'Back', close: 'Close', last: 'Finish', next: 'Next', skip: 'Skip' }}
      options={{
        // Each step opens as its card: no pulsing beacon waits to be found.
        skipBeacon: true,
        skipScroll: true,
        before: bringIntoSight,
        showProgress: true,
        buttons: ['back', 'skip', 'primary'],
        primaryColor: 'var(--text, #111113)',
        backgroundColor: 'var(--surface-raise, #ffffff)',
        arrowColor: 'var(--surface-raise, #ffffff)',
        textColor: 'var(--text, #111113)',
        overlayColor: 'oklch(0.15 0.01 75 / 0.4)',
        zIndex: 9999,
      }}
      styles={{
        tooltip: {
          borderRadius: 16,
          border: '1px solid var(--line, #e4e3df)',
          boxShadow: 'var(--shadow-float)',
          fontSize: 14,
          lineHeight: 1.5,
        },
        tooltipContainer: { textAlign: 'left' },
        buttonPrimary: { borderRadius: 999, background: 'var(--text)', color: 'var(--surface)', fontWeight: 600, fontSize: 14, padding: '10px 18px' },
        buttonBack: { borderRadius: 999, color: 'var(--text-2)', fontWeight: 600, fontSize: 14 },
        buttonSkip: { borderRadius: 999, color: 'var(--text-3)', fontSize: 14 },
      }}
    />
  );
}

const tourKey = (tourName, scope) => scope ? JSON.stringify([scope, tourName]) : tourName;

export function shouldShowTour(tourName, scope) {
  try {
    const completed = JSON.parse(localStorage.getItem(TOUR_STORAGE_KEY) || '{}');
    return !completed[tourKey(tourName, scope)];
  } catch {
    return true;
  }
}

export function markTourComplete(tourName, scope) {
  try {
    const completed = JSON.parse(localStorage.getItem(TOUR_STORAGE_KEY) || '{}');
    completed[tourKey(tourName, scope)] = true;
    localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(completed));
  } catch {
    // Storage unavailable — the tour simply re-runs next visit.
  }
}

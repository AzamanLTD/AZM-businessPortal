import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import VersionHistorySidebar from './VersionHistorySidebar';

const mocks = vi.hoisted(() => ({ getHistory: vi.fn() }));
vi.mock('@/services/storefrontApi', () => ({ storefrontApi: { getHistory: (...a) => mocks.getHistory(...a) } }));
vi.mock('@/components/instrument', () => ({
  // eslint-disable-next-line no-unused-vars
  Button: ({ icon, iconOnly, variant, size, children, ...p }) => <button type="button" {...p}>{children}</button>,
  Card: ({ children }) => <div>{children}</div>,
  Empty: ({ title }) => <div>{title}</div>,
  Failed: ({ title, onRetry }) => <div role="alert">{title}<button type="button" onClick={onRetry}>Try again</button></div>,
  Skel: () => <div data-testid="skel" />,
}));

const rows = [
  { id: 'v4', version: 4, themeId: 't', layoutJson: { tiles: [1, 2] }, publishedAt: '2026-12-10T09:00:00.000Z', publishedBy: 3 },
  { id: 'v3', version: 3, themeId: 't', layoutJson: { tiles: [1, 2] }, publishedAt: '2026-12-10T09:00:00.000Z', publishedBy: 3 },
  { id: 'v2', version: 2, themeId: 't', layoutJson: { tiles: [1] }, publishedAt: null, createdAt: null, publishedBy: null },
];

beforeEach(() => { vi.clearAllMocks(); mocks.getHistory.mockResolvedValue(rows); });

describe('VersionHistorySidebar', () => {
  it('lists the versions the server sent (a plain array), once each, with "—" for what is unknown', async () => {
    render(<VersionHistorySidebar businessId="b" onRevert={vi.fn()} onClose={() => {}} />);
    await screen.findByTestId('version-v4');
    expect(screen.queryByTestId('version-v3')).toBeNull();
    expect(screen.getByTestId('version-v4')).toHaveTextContent('latest published');
    expect(screen.getByTestId('version-v2')).toHaveTextContent('— · 1 tile · —');
  });

  it('says it could not be read, not "none", when the answer is not a list or the call fails', async () => {
    mocks.getHistory.mockResolvedValueOnce({ ok: true });
    const { unmount } = render(<VersionHistorySidebar businessId="b" onRevert={vi.fn()} onClose={() => {}} />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    unmount();
    mocks.getHistory.mockRejectedValueOnce(new Error('down'));
    render(<VersionHistorySidebar businessId="b" onRevert={vi.fn()} onClose={() => {}} />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText('No published versions yet.')).toBeNull();
  });

  it('shows an empty list as empty', async () => {
    mocks.getHistory.mockResolvedValueOnce([]);
    render(<VersionHistorySidebar businessId="b" onRevert={vi.fn()} onClose={() => {}} />);
    expect(await screen.findByText('No published versions yet.')).toBeInTheDocument();
  });

  it('asks first, restores into the draft, and says so only after the server answered', async () => {
    let finish;
    const onRevert = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    render(<VersionHistorySidebar businessId="b" onRevert={onRevert} onClose={() => {}} />);
    fireEvent.click(await screen.findByTestId('version-restore-v2'));
    expect(onRevert).not.toHaveBeenCalled();
    expect(screen.getByTestId('version-confirm')).toHaveTextContent('replaces your current draft');
    fireEvent.click(screen.getByTestId('version-confirm-yes'));
    expect(onRevert).toHaveBeenCalledWith('v2');
    expect(screen.queryByTestId('version-outcome')).toBeNull();
    finish();
    const done = await screen.findByTestId('version-outcome');
    expect(done).toHaveTextContent('Version 2 is now your draft');
    expect(done).toHaveTextContent('not live yet');
  });

  it('reports a refused restore and claims nothing changed', async () => {
    const onRevert = vi.fn().mockRejectedValue(new Error('Draft was modified by another editor.'));
    render(<VersionHistorySidebar businessId="b" onRevert={onRevert} onClose={() => {}} />);
    fireEvent.click(await screen.findByTestId('version-restore-v4'));
    fireEvent.click(screen.getByTestId('version-confirm-yes'));
    const out = await screen.findByTestId('version-outcome');
    expect(out).toHaveTextContent('Not restored. Draft was modified by another editor.');
    expect(out).toHaveTextContent('Your draft was not changed');
  });

  it('puts the previous draft back, and says so after the save answered', async () => {
    const onPutBack = vi.fn().mockResolvedValue();
    render(<VersionHistorySidebar businessId="b" onRevert={vi.fn()} onClose={() => {}} backup={{ layoutJson: {}, themeId: 't' }} onPutBack={onPutBack} />);
    await screen.findByTestId('version-v4');
    fireEvent.click(screen.getByTestId('version-putback'));
    await waitFor(() => expect(screen.getByTestId('version-outcome')).toHaveTextContent('previous draft is back'));
    expect(onPutBack).toHaveBeenCalledTimes(1);
  });

  it('does not say the draft is back when saving it failed', async () => {
    const onPutBack = vi.fn().mockRejectedValue(new Error('Offline.'));
    render(<VersionHistorySidebar businessId="b" onRevert={vi.fn()} onClose={() => {}} backup={{ layoutJson: {}, themeId: 't' }} onPutBack={onPutBack} />);
    await screen.findByTestId('version-v4');
    fireEvent.click(screen.getByTestId('version-putback'));
    await waitFor(() => expect(screen.getByTestId('version-outcome')).toHaveTextContent('was not put back. Offline.'));
  });
});

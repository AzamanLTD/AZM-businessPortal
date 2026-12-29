import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import CameraScan from '@/components/CameraScan';
import { PaneActiveContext } from '@/lib/paneActive';

describe('QR camera for guest entry and parcel handover', () => {
  const prior = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  let detect, request, stream, stop;
  beforeEach(() => {
    stop = vi.fn();
    stream = { getTracks: () => [{ stop }] };
    request = vi.fn().mockResolvedValue(stream);
    detect = vi.fn().mockResolvedValue([]);
    vi.stubGlobal('BarcodeDetector', class { detect = detect; });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: request }, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (prior) Object.defineProperty(navigator, 'mediaDevices', prior);
    else delete navigator.mediaDevices;
  });

  it('releases a late camera grant after the user has closed the scanner', async () => {
    let grant;
    request.mockImplementation(() => new Promise(resolve => { grant = resolve; }));
    const app = render(<CameraScan onRead={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Close the camera' })).toHaveAttribute('type', 'button');
    app.unmount();
    await act(async () => grant(stream));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(detect).not.toHaveBeenCalled();
  });

  it('stops the camera on a desk switch and discards a late QR result', async () => {
    let answer;
    const receive = vi.fn(), close = vi.fn();
    detect.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
    const page = active => <PaneActiveContext.Provider value={active}>
      <CameraScan onRead={receive} onClose={close} />
    </PaneActiveContext.Provider>;
    const app = render(page(true));
    await waitFor(() => expect(detect).toHaveBeenCalled());
    app.rerender(page(false));
    await act(async () => answer([{ rawValue: 'expired' }]));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(receive).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

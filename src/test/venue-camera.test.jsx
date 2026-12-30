import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CameraScan from '@/components/CameraScan';
import StockScanner from '@/components/commerce/StockScanner';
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

  it('uses only supported retail barcodes for stock and asks for one label when multiple are visible', async () => {
    const configure = vi.fn(), receive = vi.fn();
    vi.stubGlobal('BarcodeDetector', class {
      static async getSupportedFormats() { return ['qr_code', 'ean_13']; }
      constructor(options) { configure(options); }
      detect = detect;
    });
    detect.mockResolvedValue([{ rawValue: '0002' }, { rawValue: '0003' }]);
    render(<CameraScan stock onRead={receive} onClose={vi.fn()} />);
    await waitFor(() => expect(receive).toHaveBeenCalledWith(null));
    expect(configure).toHaveBeenCalledWith({ formats: ['ean_13'] });
    expect(receive).toHaveBeenCalledTimes(1);
  });

  it('does not request camera access for stock on a QR-only device', async () => {
    window.BarcodeDetector.getSupportedFormats = async () => ['qr_code'];
    render(<CameraScan stock onRead={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByText(/handheld scanner/)).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it('releases the camera after one product, even if the same label stays in view', async () => {
    const apply = vi.fn();
    detect.mockResolvedValue([{ rawValue: '0002' }]);
    render(<StockScanner rows={[{ id: 'a', limit: 3, label: 'Bag', barcode: '0002' }]} apply={apply} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
    expect(await screen.findByText('Bag · 1 of 3')).toBeVisible();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(detect).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Review count' }));
    expect(apply).toHaveBeenCalledWith({ a: 1 });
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

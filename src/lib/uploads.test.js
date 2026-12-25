import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./apiCore', () => ({ request: vi.fn() }));
import { request } from './apiCore';
import { MAX_IMAGE_BYTES, uploadPicture, validateImageFile } from './uploads';

const photo = (type = 'image/jpeg', name = 'a.jpg') => new File(['x'], name, { type });

describe('sending a picture', () => {
  beforeEach(() => { request.mockReset(); request.mockResolvedValue({ success: true, url: 'https://pictures.example/a.jpg' }); });

  it('goes to our own server, says what it is of, and answers the address', async () => {
    const file = photo();
    await expect(uploadPicture(file, 'branches')).resolves.toBe('https://pictures.example/a.jpg');
    const [path, options] = request.mock.calls[0];
    expect(path).toBe('/api/business/upload/image?folder=branches');
    expect(options.method).toBe('POST');
    expect(options.body.get('file')).toBe(file);
    expect(options.timeoutMs).toBeGreaterThan(30_000);
  });

  it('refuses a file that is not a picture, or is too big, before sending anything', async () => {
    await expect(uploadPicture(photo('image/svg+xml', 'a.svg'))).rejects.toThrow('Only JPEG, PNG, and WebP');
    const big = photo();
    Object.defineProperty(big, 'size', { value: MAX_IMAGE_BYTES + 1 });
    expect(validateImageFile(big)).toBe('Image must be under 5MB.');
    await expect(uploadPicture(big)).rejects.toThrow('under 5MB');
    await expect(uploadPicture(photo(), 'elsewhere')).rejects.toThrow('Unknown kind');
    expect(request).not.toHaveBeenCalled();
  });

  it('never counts an answer without an address as uploaded', async () => {
    request.mockResolvedValue({ success: true });
    await expect(uploadPicture(photo())).rejects.toThrow('The picture could not be uploaded.');
  });

  it('says so when the line is too slow, and passes on the reason of a refusal', async () => {
    request.mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await expect(uploadPicture(photo())).rejects.toThrow('took too long');
    request.mockRejectedValueOnce(Object.assign(new Error('You are not allowed to add branch pictures for this business.'), { statusCode: 403 }));
    await expect(uploadPicture(photo(), 'branches')).rejects.toThrow('not allowed to add branch pictures');
  });
});

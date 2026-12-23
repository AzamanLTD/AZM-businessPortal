/**
 * Pictures for a product or a section: uploaded to the image service, or a
 * link pasted in. The server keeps only the address.
 */
import { useState } from 'react';
import { ImagePlus, X } from '@/components/icons';

import { Button, Input } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { isCloudinaryConfigured, uploadImageToCloudinary, validateImageFile } from '@/lib/cloudinary';
import { MAX_IMAGES } from '@/lib/productsModel';
import { safeImageUrl } from '@/lib/safeUrl';

/** One upload at a time; resolves to the picture's address, or null after saying why not. */
export function useImageUpload() {
  const [busy, setBusy] = useState(false);
  const upload = async (file) => {
    if (!file) return null;
    const invalid = validateImageFile(file);
    if (invalid) { toast.stop(invalid); return null; }
    setBusy(true);
    try {
      const url = await uploadImageToCloudinary(file);
      toast.go('Image uploaded');
      return url;
    } catch (err) {
      toast.stop(err?.message || 'The image could not be uploaded.');
      return null;
    } finally { setBusy(false); }
  };
  return { busy, upload };
}

/** A pasted address is taken only if it is a web address. */
export const isWebAddress = (value) => /^https?:\/\/\S+$/i.test(String(value || '').trim());

/** The upload button: a file picker dressed as a button. Nothing when uploading is not set up. */
export function UploadButton({ onPick, busy, label = 'Upload a picture' }) {
  if (!isCloudinaryConfigured()) return null;
  return (
    <label className="i-btn" style={{ cursor: busy ? 'progress' : 'pointer', opacity: busy ? 0.6 : 1 }}>
      <ImagePlus size={14} strokeWidth={2} />
      {busy ? 'Uploading' : label}
      <input
        type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} hidden
        onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onPick(file); }}
      />
    </label>
  );
}

export default function ProductImages({ urls, onChange }) {
  const { busy, upload } = useImageUpload();
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState('');
  const full = urls.length >= MAX_IMAGES;

  const add = (url) => onChange([...urls, url]);
  const addLink = () => {
    if (!isWebAddress(link)) { setProblem('Paste a full web address that starts with https://'); return; }
    setProblem('');
    add(link.trim());
    setLink('');
  };

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span className="i-label">Pictures</span>
        <span className="i-small">
          {urls.length} of {MAX_IMAGES}. The first one is the cover.
        </span>
      </div>
      {urls.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 8 }}>
          {urls.map((url, i) => (
            <div key={`${url}-${i}`} style={{ position: 'relative', aspectRatio: '1', borderRadius: 'var(--r2)', overflow: 'hidden', background: 'var(--surface-sunk)', border: '1px solid var(--line)' }}>
              {safeImageUrl(url) && <img src={safeImageUrl(url)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
              {i === 0 && (
                <span style={{ position: 'absolute', left: 4, bottom: 4, padding: '3px 8px', borderRadius: 'var(--rp)', background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--line)', font: '500 13px/1.2 var(--font)' }}>Cover</span>
              )}
              <Button
                type="button" size="xs" iconOnly icon={X} aria-label={`Remove picture ${i + 1}`} onClick={() => onChange(urls.filter((_, k) => k !== i))}
                style={{ position: 'absolute', top: 4, right: 4 }}
              />
            </div>
          ))}
        </div>
      )}
      {full ? (
        <div className="i-small">That is the most pictures one item can have. Remove one to add another.</div>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <Input
              aria-label="Picture web address" placeholder="Paste a picture's web address" value={link}
              onChange={(e) => { setLink(e.target.value); setProblem(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }}
            />
          </div>
          <Button onClick={addLink} disabled={!link.trim()}>Add link</Button>
          <UploadButton busy={busy} onPick={async (file) => { const url = await upload(file); if (url) add(url); }} />
        </div>
      )}
      {problem && <div role="alert" className="i-small" style={{ color: 'var(--stop)', fontWeight: 500 }}>{problem}</div>}
      {!isCloudinaryConfigured() && !full && (
        <div className="i-small">Uploading pictures is not set up here, so pictures are added by web address.</div>
      )}
    </div>
  );
}

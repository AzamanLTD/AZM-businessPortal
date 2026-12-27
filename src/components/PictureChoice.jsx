import { usePhotoFrame } from '@/components/PhotoFrame';
/**
 * Choosing one picture (a logo, a cover): the button that takes the file, what
 * is happening to it, and a way to do without it. `onChange` is given the
 * address once the picture is stored, or '' when it is taken away; the page
 * saves it with its other fields.
 */
import { useRef, useState } from 'react';
import { Button } from '@/components/instrument';
import { Upload, X } from '@/components/icons';
import { ACCEPTED_IMAGE_TYPES, uploadPicture, validateImageFile } from '@/lib/uploads';

export default function PictureChoice({ value, onChange, disabled, what, kind = 'logos' }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const framePhoto = usePhotoFrame();
  const choose = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bad = validateImageFile(file);
    if (bad) { setProblem(bad); return; }
    setBusy(true); setProblem('');
    try {
      const cropped = await framePhoto(file, what === 'logo' ? 'logo' : 'banner');
      if (!cropped) return null;
       onChange(await uploadPicture(cropped, kind)); }
    catch (err) { setProblem(err?.message || `The ${what} could not be added.`); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input ref={input} type="file" className="sr-only" tabIndex={-1} accept={ACCEPTED_IMAGE_TYPES.join(',')} onChange={choose} disabled={disabled || busy} aria-label={`Upload the ${what}`} />
        <Button size="sm" icon={Upload} busy={busy} disabled={disabled || busy} onClick={() => input.current?.click()}>
          {busy ? 'Adding the picture' : value ? `Change the ${what}` : `Add a ${what}`}
        </Button>
        {value && !busy && <Button size="sm" variant="ghost" icon={X} disabled={disabled} onClick={() => { setProblem(''); onChange(''); }}>Remove</Button>}
      </div>
      {problem && <span role="alert" className="i-small" style={{ color: 'var(--stop)' }}>{problem}</span>}
    </div>
  );
}

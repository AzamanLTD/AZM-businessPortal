/**
 * The paper of one expense: a photo of the receipt. It is private, so it is read
 * only while somebody looks at it, kept in no cache, and never at an address.
 * Whoever keeps the books can add it, or put a better one in its place.
 */
import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from '@/components/icons';
import { Button, Dialog, Skel } from '@/components/instrument';
import { financeApi } from '@/lib/marketplaceApi';
import { said } from '@/lib/peopleKit';
import { toast } from '@/lib/toast';

const KINDS = ['image/jpeg', 'image/png'];
const MOST = 3 * 1024 * 1024;

export default function ExpensePaper({ entry, title, canAdd, onClose, onSaved }) {
  const picker = useRef(null);
  const [has, setHas] = useState(Boolean(entry.hasPhoto));
  const [turn, setTurn] = useState(0);
  const [picture, setPicture] = useState(null);
  const [problem, setProblem] = useState(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!has) return undefined;
    let here = true;
    setPicture(null);
    setProblem(null);
    financeApi.getExpensePaper(entry.id).then((answer) => {
      if (!here) return;
      if (!KINDS.includes(answer?.mime) || !answer.image) { setProblem('The picture could not be read.'); return; }
      setPicture(`data:${answer.mime};base64,${answer.image}`);
    }).catch((e) => { if (here) setProblem(said(e, 'The picture could not be opened.')); });
    return () => { here = false; };
  }, [entry.id, has, turn]);

  const send = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!KINDS.includes(file.type) || file.size > MOST) { setProblem('Choose a JPEG or PNG picture up to 3 MB.'); return; }
    setSending(true);
    setProblem(null);
    try {
      await financeApi.sendExpensePaper(entry.id, file);
      toast.go('The picture is kept with the expense');
      setHas(true);
      setTurn((n) => n + 1);
      onSaved();
    } catch (e) {
      setProblem(said(e, 'The picture was not sent.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={title}>
      <div style={{ display: 'grid', gap: 12 }}>
        {has && !problem && (picture
          ? <img src={picture} alt="The paper of this expense" style={{ width: '100%', borderRadius: 14, display: 'block' }} />
          : <Skel style={{ height: 260 }} />)}
        {!has && !problem && <p className="i-text" style={{ margin: 0 }}>Add a photo of the receipt. Only people here who may see the money can open it.</p>}
        {problem && <p className="i-text" role="alert" style={{ margin: 0, color: 'var(--stop)' }}>{problem}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {problem && has && <Button onClick={() => setTurn((n) => n + 1)}>Try again</Button>}
          {canAdd && (
            <>
              <input ref={picker} type="file" accept={KINDS.join(',')} hidden onChange={send} aria-label="Choose a picture of the paper" />
              <Button variant={has ? 'default' : 'primary'} icon={ImagePlus} busy={sending} onClick={() => picker.current?.click()}>{has ? 'Put another in its place' : 'Choose a picture'}</Button>
            </>
          )}
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Dialog>
  );
}

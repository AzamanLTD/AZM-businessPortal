// The customer's proof: the picture itself, large, or a plain word that there is
// none. The file is asked for with the person's sign-in and lives in this tab only.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, ImageOff } from '@/components/icons';

import { directPayments } from '@/lib/directPayments';
import { qk } from '@/lib/queryKeys';
import { Button, Dialog, Skel } from '@/components/instrument';

/** An address for the file while it is on screen. */
function useObjectUrl(blob) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!blob) return undefined;
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => { setUrl(null); URL.revokeObjectURL(made); };
  }, [blob]);
  return url;
}

function Shot({ businessId, payment, attempt, position, name }) {
  const [whole, setWhole] = useState(false);
  const [broken, setBroken] = useState(false);
  const file = useQuery({
    queryKey: [...qk.payments.one(businessId, payment.kind, payment.id), 'picture', attempt.number, position],
    queryFn: () => directPayments.picture(payment.kind, payment.id, attempt.number, position),
    staleTime: Infinity, gcTime: 60_000, retry: 1, placeholderData: () => undefined,
  });
  const url = useObjectUrl(file.data);
  if (file.isError || broken) {
    return (
      <div className="pay-shot pay-shot--none" role="status">
        <ImageOff size={24} strokeWidth={1.75} aria-hidden />
        <strong>The picture could not be opened.</strong>
        <Button onClick={() => { setBroken(false); file.refetch(); }}>Try again</Button>
      </div>
    );
  }
  if (!url) return <Skel h={360} />;
  const alt = `Proof of payment from ${name}`;
  return (
    <>
      <button type="button" className="pay-shot" onClick={() => setWhole(true)} aria-label={`${alt}. Open it full size.`}>
        <img src={url} alt="" onError={() => setBroken(true)} />
      </button>
      <Dialog open={whole} onClose={() => setWhole(false)} title={alt} width={980} containFocus>
        <img src={url} alt={alt} className="pay-shot__whole" />
        <div className="pay-form__end" style={{ marginTop: 16 }}><Button onClick={() => setWhole(false)}>Close</Button></div>
      </Dialog>
    </>
  );
}

export default function ProofPicture({ businessId, payment, attempt, name }) {
  const pictures = attempt.pictures || [];
  const [chosen, setChosen] = useState(0);
  const position = pictures[Math.min(chosen, pictures.length - 1)]?.number;
  if (!pictures.length) {
    return (
      <div className="pay-shot pay-shot--none">
        <FileText size={24} strokeWidth={1.75} aria-hidden />
        <strong>{attempt.proof === 'DETAILS' ? 'No picture, only the details' : 'The picture is no longer kept'}</strong>
        <span className="i-text">{attempt.proof === 'DETAILS' ? 'The customer sent what their payment message says. Find the same payment in your own account.' : 'What was written about this payment is kept.'}</span>
      </div>
    );
  }
  return (
    <div>
      <Shot key={position} businessId={businessId} payment={payment} attempt={attempt} position={position} name={name} />
      {pictures.length > 1 && (
        <div className="pay-shots" role="group" aria-label="Pictures the customer sent">
          {pictures.map((p, i) => (
            <Button key={p.number} aria-pressed={p.number === position} variant={p.number === position ? 'primary' : 'default'} onClick={() => setChosen(i)}>Picture {i + 1}</Button>
          ))}
        </div>
      )}
    </div>
  );
}

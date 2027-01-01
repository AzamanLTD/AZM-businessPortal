import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/instrument';
import { collectionLink, hasPublicPick } from '@/lib/storefrontCollection';
import { storefrontAt } from '@/lib/storefrontWorkplace';
import { toast } from '@/lib/toast';

export default function CollectionShare({ profile, layout, published, tile }) {
  const link = collectionLink(profile, layout, tile.id, published);
  if (!link) return null;
  return <CopyCollection key={JSON.stringify([profile.id, link, tile.props])}
    profile={profile} layout={layout} tile={tile} link={link} />;
}

function CopyCollection({ profile, layout, tile, link }) {
  const tileId = tile.id;
  // This keyed panel belongs to the editor who opened it, even if a second
  // tab signs in as someone else before the copy button is pressed.
  const [workplace] = useState(() => storefrontAt(profile.id));
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(false);
  const pending = useRef(null);
  // A switched business, edited section or folded pane retires an in-flight
  // read before it can replace the clipboard or show a confirmation.
  useLayoutEffect(() => () => { pending.current = null; }, []);
  const copy = async () => {
    if (pending.current) return;
    const token = Symbol();
    pending.current = token;
    setBusy(true);
    setManual(false);
    try {
      const current = await workplace.confirmPublishedLayout(profile.id);
      if (pending.current !== token) return;
      if (!current || collectionLink(profile, layout, tileId, current.render) !== link
        || collectionLink(profile, layout, tileId, current.published) !== link) {
        toast.stop('This collection is no longer the one on display. Refresh Studio before sharing.');
        return;
      }
      if (!hasPublicPick(tile.props, current.catalogue, profile.id)) {
        toast.stop('No items from this collection are available to customers right now.');
        return;
      }
      try {
        await navigator.clipboard.writeText(link);
        if (pending.current === token) toast.go('Collection link copied');
      } catch {
        if (pending.current === token) setManual(true);
      }
    } catch {
      if (pending.current === token) toast.stop('Could not check the published collection. Try again.');
    } finally {
      if (pending.current === token) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <div className="i-field">
      <Button type="button" busy={busy} onClick={copy} style={{ minHeight: 48 }}>Copy collection link</Button>
      {manual && (
        <label className="i-label">
          Copy this published link manually
          <input className="i-input" style={{ minHeight: 48 }} value={link} readOnly onFocus={event => event.target.select()} />
        </label>
      )}
    </div>
  );
}

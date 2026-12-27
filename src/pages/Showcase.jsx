import { usePhotoFrame } from '@/components/PhotoFrame';
/**
 * Showcase: the photo slideshow at the top of the business page in the app,
 * and its saved versions.
 *
 * The server (controllers/showcaseController.js): the slide list is public
 * ({ success, items }); changing slides and reading versions need the owner or
 * marketing.publish | showcase.manage | storefront.manage, and a verified
 * business (KYB_REQUIRED otherwise). Removing a slide hides it; a saved
 * version can bring it back.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowDown, ArrowUp, GitCommit, History, Image as ImageIcon, RefreshCw, Smartphone, Trash2, Upload } from '@/components/icons';
import { useAuth } from '@/lib/AuthContext';
import { request } from '@/lib/api';
import { uploadPicture } from '@/lib/uploads';
import { Card, CardHead, CardBody, PageHead, Button, Empty, Input, Skel, Tag, Dialog } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { formatDateTime } from '@/lib/utils';
import { Problem, NoRight } from '@/components/growth/Problem';
import { useMay, plainError, PAGE_STYLE } from '@/lib/growthShared';
import { safeImageUrl, safeUrl } from '@/lib/safeUrl';
import { needsVerification } from '@/lib/testingBusiness';

const SHOWCASE_WORK = ['marketing.publish', 'showcase.manage', 'storefront.manage'];

function Preview({ slides, name }) {
  const [active, setActive] = useState(0);
  const current = slides[Math.min(active, Math.max(slides.length - 1, 0))];
  return (
    <div style={{ width: 280, maxWidth: '100%', margin: '0 auto', padding: 10, borderRadius: 'var(--r5)', border: '1px solid var(--line-firm)', background: 'var(--surface)' }}>
      <div style={{ position: 'relative', aspectRatio: '4 / 5', borderRadius: 'var(--r4)', overflow: 'hidden', background: 'var(--surface-sunk)' }}>
        {current ? (
          current.mediaType === 'VIDEO'
            ? <video src={safeUrl(current.mediaUrl) || undefined} muted playsInline controls style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <img src={safeImageUrl(current.mediaUrl) || undefined} alt={current.caption || ''} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <div className="i-small" style={{ height: '100%', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
            No slides yet. Your business page opens with your cover photo until you add some.
          </div>
        )}
        {current?.caption && (
          // A scrim so the caption reads over any photo.
          <div style={{ position: 'absolute', inset: 'auto 0 0 0', padding: '32px 12px 10px', background: 'linear-gradient(to top, rgb(0 0 0 / 0.65), transparent)' }}>
            <span style={{ color: 'white', font: '600 13px/1.35 var(--font)' }}>{current.caption}</span>
          </div>
        )}
      </div>
      {name && <div className="i-h3" style={{ margin: '12px 4px 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</div>}
      {slides.length > 1 && (
        <div style={{ display: 'flex', gap: 6, marginTop: 10, overflowX: 'auto', paddingBottom: 2 }}>
          {slides.map((s, i) => (
            <button
              key={s.id || i} type="button" aria-label={`Show slide ${i + 1}`} onClick={() => setActive(i)}
              style={{ flex: 'none', width: 44, height: 44, padding: 0, overflow: 'hidden', borderRadius: 'var(--r2)', border: `2px solid ${i === active ? 'var(--accent-ink)' : 'transparent'}`, background: 'none', cursor: 'pointer' }}
            >
              <img src={safeImageUrl(s.thumbnailUrl || s.mediaUrl) || undefined} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A card's title and one quiet line under it. */
function CardTitle({ title, lede }) {
  return (
    <div style={{ minWidth: 0 }}>
      <h2 className="i-h3">{title}</h2>
      {lede && <p className="i-small" style={{ margin: '2px 0 0' }}>{lede}</p>}
    </div>
  );
}

export default function Showcase() {
  const { bizProfile, isAdminView } = useAuth() || {};
  const { ready, may } = useMay();
  const qc = useQueryClient();
  const bizId = bizProfile?.id;

  // The owner or staff with a showcase right change it; an admin looking in only reads.
  const canChange = may(SHOWCASE_WORK) && !isAdminView;
  const canOpen = may(SHOWCASE_WORK) || may('marketing.view');

  const slidesQ = useQuery({
    queryKey: ['showcase', bizId], queryFn: () => request(`/api/showcases/${bizId}`), enabled: ready && !!bizId && canOpen,
  });
  const slides = Array.isArray(slidesQ.data?.items) ? slidesQ.data.items : [];

  const [historyOpen, setHistoryOpen] = useState(false);
  const versionsQ = useQuery({
    queryKey: ['showcase-versions', bizId], queryFn: () => request(`/api/showcases/${bizId}/versions`),
    enabled: historyOpen && !!bizId && canChange, retry: false,
  });
  const versions = versionsQ.data?.versions || [];

  const [naming, setNaming] = useState(false);
  const [label, setLabel] = useState('');
  const [uploading, setUploading] = useState(false);

  const refreshSlides = () => qc.invalidateQueries({ queryKey: ['showcase', bizId] });
  const refreshVersions = () => qc.invalidateQueries({ queryKey: ['showcase-versions', bizId] });

  const framePhoto = usePhotoFrame();
  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const cropped = await framePhoto(file, 'photo');
      if (!cropped) return null;

      const url = await uploadPicture(cropped, 'showcase');
      await request('/api/showcases', { method: 'POST', body: JSON.stringify({ businessProfileId: bizId, mediaUrl: url }) });
      toast.go('Photo added to the showcase');
      refreshSlides();
    } catch (err) { toast.stop(plainError(err, 'The photo could not be added.')); }
    finally { setUploading(false); }
  };

  const remove = useMutation({
    mutationFn: (id) => request(`/api/showcases/${id}`, { method: 'DELETE' }),
    onSuccess: () => { toast.go('Slide removed'); refreshSlides(); },
    onError: (e) => toast.stop(plainError(e, 'The slide could not be removed.')),
  });
  const reorder = useMutation({
    mutationFn: (next) => request('/api/showcases/reorder', { method: 'POST', body: JSON.stringify({ slides: next.map((s, i) => ({ id: s.id, sortOrder: i })) }) }),
    onSuccess: () => { toast.go('Order saved'); refreshSlides(); },
    onError: (e) => { toast.stop(plainError(e, 'The new order could not be saved.')); refreshSlides(); },
  });
  const move = (i, d) => {
    const next = [...slides];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    qc.setQueryData(['showcase', bizId], (old) => ({ ...(old || {}), items: next }));
    reorder.mutate(next);
  };
  const publish = useMutation({
    mutationFn: () => request(`/api/showcases/${bizId}/publish`, { method: 'POST', body: JSON.stringify({ label: label.trim() || null }) }),
    onSuccess: () => { toast.go('Version saved'); setLabel(''); setNaming(false); refreshVersions(); },
    onError: (e) => toast.stop(plainError(e, 'The version could not be saved.')),
  });
  const revert = useMutation({
    mutationFn: (id) => request(`/api/showcases/${bizId}/revert/${id}`, { method: 'POST' }),
    onSuccess: () => { toast.go('Showcase restored to that version'); refreshSlides(); refreshVersions(); },
    onError: (e) => toast.stop(plainError(e, 'That version could not be restored.')),
  });

  if (ready && !canOpen) {
    return (
      <div style={PAGE_STYLE}>
        <PageHead title="Showcase" lede="The photos at the top of your business page in the app." />
        <NoRight what="the showcase" right={[...SHOWCASE_WORK, 'marketing.view']} inline={false} testId="showcase-no-right" />
      </div>
    );
  }

  const unverified = bizProfile?.kybStatus && needsVerification(bizProfile);

  return (
    <div style={PAGE_STYLE}>
      <PageHead
        title="Showcase"
        lede="The photos at the top of your business page in the app. Save a version before big changes so you can go back to it."
        actions={canChange ? (
          <>
            {naming ? (
              <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <Input placeholder="Version name (optional)" value={label} onChange={(e) => setLabel(e.target.value)} style={{ width: 200 }} onKeyDown={(e) => e.key === 'Enter' && publish.mutate()} />
                <Button size="sm" variant="primary" icon={GitCommit} onClick={() => publish.mutate()} busy={publish.isPending} disabled={slides.length === 0}>Save version</Button>
                <Button size="sm" variant="ghost" onClick={() => { setNaming(false); setLabel(''); }}>Cancel</Button>
              </span>
            ) : (
              <Button size="sm" icon={GitCommit} onClick={() => setNaming(true)} disabled={slides.length === 0}>Publish a version</Button>
            )}
            <Button size="sm" variant="ghost" icon={History} onClick={() => setHistoryOpen(true)}>See version history</Button>
          </>
        ) : null}
      />

      {unverified && canChange && (
        <div className="i-banner i-banner--hold" role="status" data-testid="showcase-unverified">
          <AlertCircle size={16} strokeWidth={1.75} aria-hidden />
          <div className="i-banner__body">Your business is not verified yet, so Azaman will not let you change the showcase. Complete verification first.</div>
        </div>
      )}

      <div className="i-grid-2">
        <Card>
          <CardHead>
            <CardTitle title="Slides" lede={slidesQ.isSuccess ? `${slides.length} photo${slides.length === 1 ? '' : 's'}, shown in this order` : 'Shown in this order'} />
            {slidesQ.isSuccess && <span className="i-count">{slides.length}</span>}
          </CardHead>
          <CardBody>
            <div style={{ display: 'grid', gap: 16 }}>
              {canChange && (
                <label className="i-btn" style={{ justifyContent: 'center', cursor: uploading ? 'wait' : 'pointer' }}>
                  <Upload size={16} strokeWidth={1.75} /> {uploading ? 'Adding the photo' : 'Add a photo'}
                  <input type="file" accept="image/*" onChange={upload} style={{ display: 'none' }} disabled={uploading} />
                </label>
              )}
              {slidesQ.isLoading || !ready ? <Skel h={150} />
                : slidesQ.isError ? <Problem error={slidesQ.error} what="the showcase" onRetry={() => slidesQ.refetch()} testId="showcase-failed" />
                  : slides.length === 0 ? <Empty icon={ImageIcon} title="Your slideshow is empty" body={canChange ? 'Add photos to lead your business page with them.' : 'No photos have been added yet.'} />
                    : (
                      <div className="i-rows">
                        {slides.map((slide, i) => (
                          <div key={slide.id || i} className="i-row" style={{ justifyContent: 'flex-start' }}>
                            <img src={safeImageUrl(slide.thumbnailUrl || slide.mediaUrl) || undefined} alt="" style={{ width: 64, height: 48, flex: 'none', objectFit: 'cover', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)' }} />
                            <div className="i-row__main">
                              <div className="i-row__title">Slide {i + 1}</div>
                              <div className="i-row__meta" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{slide.caption || (slide.mediaType === 'VIDEO' ? 'Video' : 'No caption')}</div>
                            </div>
                            {canChange && (
                              <div className="i-row__end" style={{ gap: 2 }}>
                                <Button size="sm" variant="ghost" iconOnly icon={ArrowUp} aria-label={`Move slide ${i + 1} up`} onClick={() => move(i, -1)} disabled={i === 0 || reorder.isPending} />
                                <Button size="sm" variant="ghost" iconOnly icon={ArrowDown} aria-label={`Move slide ${i + 1} down`} onClick={() => move(i, 1)} disabled={i === slides.length - 1 || reorder.isPending} />
                                <Button
                                  size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Remove slide ${i + 1}`}
                                  onClick={() => { if (window.confirm('Remove this photo from the showcase?')) remove.mutate(slide.id); }}
                                />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHead><CardTitle title="Preview" lede="How the slideshow opens your business page" /><Smartphone size={16} strokeWidth={1.75} color="var(--text-3)" /></CardHead>
          <CardBody>
            {slidesQ.isSuccess ? <Preview slides={slides} name={bizProfile?.businessName} /> : <Skel h={260} />}
          </CardBody>
        </Card>
      </div>

      <Dialog open={historyOpen} onClose={() => setHistoryOpen(false)} title="Version history" width={520}>
        {versionsQ.isLoading ? <Skel h={120} />
          : versionsQ.isError ? <Problem error={versionsQ.error} what="the saved versions" right={SHOWCASE_WORK} onRetry={() => versionsQ.refetch()} testId="versions-failed" />
            : versions.length === 0 ? <Empty icon={GitCommit} title="No saved versions yet" body="Use “Publish a version” to save the slideshow as it is now." />
              : (
                <div className="i-rows">
                  {versions.map((v, i) => (
                    <div key={v.id} className="i-row">
                      <div className="i-row__main">
                        <div className="i-row__title" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          {v.label || `Version ${versions.length - i}`} {i === 0 && <Tag tone="neutral">Latest</Tag>}
                        </div>
                        <div className="i-row__meta">{formatDateTime(v.createdAt)} · {v.slideCount} slide{v.slideCount === 1 ? '' : 's'}</div>
                      </div>
                      {i > 0 && (
                        <div className="i-row__end">
                          <Button
                            size="sm" icon={RefreshCw} busy={revert.isPending && revert.variables === v.id}
                            onClick={() => { if (window.confirm('Restoring replaces every current slide with this saved version. Continue?')) revert.mutate(v.id); }}
                          >
                            Restore this version
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
      </Dialog>
    </div>
  );
}

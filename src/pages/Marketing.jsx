import { usePhotoFrame } from '@/components/PhotoFrame';
/**
 * Campaigns: discount promotions, ads in the marketplace feed, news to
 * followers, and the business's brand colour.
 *
 * What the server sends and asks (routes/businessOSRoutes.js unless named):
 *   promotions  GET { data: [BusinessPromotion] } (marketing.view | marketing.promotions.manage)
 *               POST/PATCH/DELETE (marketing.publish | marketing.promotions.manage). A promotion
 *               has discountType PERCENT | FLAT | BUY_X_GET_Y, scope ORDER | PRODUCT | FIRST_TIME |
 *               MIN_SPEND, a start and an end date (both required, full ISO), usageCount. DELETE
 *               only stops it: it is switched off and ends now.
 *   followers   GET { data: { total, wantNews, newThisMonth } } (marketing.view | followers.broadcast)
 *   broadcasts  GET history, POST send (marketing.publish | followers.broadcast), three a week; the same words go out once
 *   ads         /api/ad-posts: GET active/:businessProfileId, POST, DELETE (the owner). An ad
 *               runs for 24 hours.
 *   stories     lib/storiesApi.js: what the business sells from a story (marketing.publish)
 *   brand       PATCH /api/business/profile { adAccentColor } (settings.manage)
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Megaphone, Pencil, Radio, Plus, Upload, XCircle, Tag as TagIcon, Image as ImageIcon, Users,
} from '@/components/icons';
import { useAuth } from '@/lib/AuthContext';
import { getBusinessType } from '@/lib/businessTypes';
import { business as businessApi } from '@/lib/api';
import { marketingApi, marketplaceApi } from '@/lib/marketplaceApi';
import { uploadPicture } from '@/lib/uploads';
import {
  Card, CardHead, CardBody, PageHead, StatCard, Button, Input, Select, Textarea, Dialog, Empty, Failed,
  Skel, Switch, Tabs,
} from '@/components/instrument';
import { Dots, Pair, Row, Rows, Says, Stands, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import { safeImageUrl } from '@/lib/safeUrl';
import { Problem, NoRight } from '@/components/growth/Problem';
import {
  num, count, useMay, plainError, isRefusal, formatDateOnly, onColour, PAGE_STYLE,
} from '@/lib/growthShared';
import { fmtGhs, fromUsdc } from '@/lib/cedi';
import { useCediRate } from '@/lib/CediRate';
import { storiesApi } from '@/lib/storiesApi';
import StoryShop from '@/components/growth/StoryShop';

const PROMO_READ = ['marketing.view', 'marketing.promotions.manage'];
const PROMO_WRITE = ['marketing.publish', 'marketing.promotions.manage'];
const FOLLOWER_READ = ['marketing.view', 'followers.broadcast'];
const BROADCAST_WRITE = ['marketing.publish', 'followers.broadcast'];

// An amount off and a smallest order are kept in cedis (amountOffGhs,
// minSpendGhs). An older offer that has them only in USDC is left off every
// cedi order by the server (services/promotionService.js computeDiscount).
const TYPES = [
  { value: 'PERCENT', label: 'Percent off' },
  { value: 'FLAT', label: 'Cedis off' },
  { value: 'BUY_X_GET_Y', label: 'Buy some, get some free' },
];
const SCOPES = [
  { value: 'ORDER', label: 'The whole order' },
  { value: 'FIRST_TIME', label: "A customer's first order" },
];
const AD_TEMPLATES = [
  { value: 'PROMO', label: 'Promotion' },
  { value: 'NEW_ITEM', label: 'New item' },
  { value: 'EVENT', label: 'Event' },
  { value: 'FLASH_SALE', label: 'Flash sale' },
];

const BLANK_PROMO = {
  code: '', name: '', discountType: 'PERCENT', discountValue: '', amountOffGhs: '', minSpendGhs: '', buyQuantity: '', getQuantity: '', scope: 'ORDER',
  startDate: '', endDate: '', usageLimit: '', perCustomerLimit: '',
};
const BLANK_AD = { templateType: 'PROMO', title: '', bodyText: '', mediaUrl: '', ctaLabel: '', ctaTarget: '' };

const dateInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');
const endsAt = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** A card's title and one quiet line under it. */
function CardTitle({ title, lede }) {
  return (
    <div style={{ minWidth: 0 }}>
      <h2 className="i-h3">{title}</h2>
      {lede && <p className="i-small" style={{ margin: '2px 0 0' }}>{lede}</p>}
    </div>
  );
}
const CEDIS = /^\d{1,9}(\.\d{1,2})?$/;
// An older offer kept in USDC only is shown in cedis at the current rate.
const offerOf = (p, rate) => {
  if (p.discountType === 'PERCENT') return `${num(p.discountValue)}% off`;
  if (p.discountType === 'FLAT' && p.amountOffGhs != null) return `${fmtGhs(p.amountOffGhs)} off`;
  if (p.discountType === 'FLAT') return `${fromUsdc(p.discountValue, rate)} off`;
  if (p.discountType === 'BUY_X_GET_Y') return `Buy ${p.buyQuantity}, get ${p.getQuantity} free`;
  return String(p.discountType);
};
const scopeOf = (p, rate) => {
  if (p.scope === 'MIN_QUANTITY') return `Carts with ${p.buyQuantity ?? '—'} or more items`;
  if (p.minSpendGhs != null) {
    const who = { FIRST_TIME: 'First orders', PRODUCT: 'Chosen products, in orders' }[p.scope] || 'Orders';
    return `${who} of ${fmtGhs(p.minSpendGhs)} or more`;
  }
  if (p.scope === 'ORDER') return 'The whole order';
  if (p.scope === 'FIRST_TIME') return 'First orders';
  if (p.scope === 'MIN_SPEND') return `Orders over ${fromUsdc(p.minSpendUsdc, rate)}`;
  if (p.scope === 'PRODUCT') return 'Chosen products';
  return String(p.scope);
};
/** An older promotion the server leaves off every cedi order. */
const leftOff = (p) => (p.discountType === 'FLAT' && p.amountOffGhs == null)
  || (p.minSpendGhs == null && (p.scope === 'MIN_SPEND' || p.minSpendUsdc != null));
const stateOf = (p) => {
  const now = Date.now();
  if (!p.isActive) return ['Off', 'neutral'];
  if (new Date(p.endDate).getTime() < now) return ['Ended', 'neutral'];
  if (new Date(p.startDate).getTime() > now) return ['Scheduled', 'hold'];
  if (p.usageLimit != null && p.usageCount >= p.usageLimit) return ['Used up', 'hold'];
  if (leftOff(p)) return ['Not used at checkout', 'hold'];
  return ['Live', 'go'];
};

function storyImage(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return value.trim();
  } catch { /* No usable image yet. */ }
  return null;
}

export default function Marketing() {
  const { bizProfile } = useAuth() || {};
  return <Campaigns key={bizProfile?.id} />;
}

function Campaigns() {
  const { rate } = useCediRate();
  const { bizProfile, isOwner, isAdmin, isAdminView, actsAsOwner, user } = useAuth() || {};
  const { ready, may, unknown } = useMay();
  // DELETE /api/ad-posts/:id removes an ad only for the business's owner
  // (adPostService removeAdPost checks the caller's own user), so only the
  // owner is offered "Remove".
  const qc = useQueryClient();
  const bizId = bizProfile?.id;
  // /marketing?sell=<product id> opens Stories with that product chosen.
  const [searchParams] = useSearchParams();
  const startWith = searchParams.get('sell');
  const [chosenTab, setTab] = useState(startWith ? 'stories' : null);

  const canSeePromos = may(PROMO_READ);
  const canSeeFollowers = may(FOLLOWER_READ);
  const canManagePromos = may(PROMO_WRITE);
  const canBroadcast = may(BROADCAST_WRITE);
  const canPostAds = may('marketing.publish');
  const canBrand = may('settings.manage');
  // A story carries the account that posts it, so an admin looking in may not.
  const maySell = ready && !unknown && canPostAds && !isAdminView;
  const sellingQ = useQuery({ queryKey: ['story-selling'], queryFn: storiesApi.selling, enabled: ready && maySell, staleTime: 300_000 });
  const canSell = maySell && sellingQ.data === true;
  const canOpen = canSeePromos || canSeeFollowers || canPostAds;
  const tabs = [
    canSeePromos && { value: 'promotions', label: 'Promotions' },
    (canPostAds || canSeePromos) && { value: 'ads', label: 'Ads' },
    canSell && { value: 'stories', label: 'Stories' },
    canSeeFollowers && { value: 'broadcasts', label: 'News' },
    (canBrand || may('marketing.view')) && { value: 'brand', label: 'Brand colour' },
  ].filter(Boolean);
  const tab = tabs.find((item) => item.value === chosenTab)?.value ?? tabs[0]?.value;

  const promosQ = useQuery({ queryKey: ['marketing-promotions', bizId], queryFn: () => marketingApi.getPromotions(), enabled: ready && canSeePromos });
  const followersQ = useQuery({ queryKey: ['marketing-followers', bizId], queryFn: () => marketingApi.getFollowers(), enabled: ready && canSeeFollowers });
  const historyQ = useQuery({ queryKey: ['marketing-broadcasts', bizId], queryFn: () => marketingApi.broadcastHistory(), enabled: ready && canSeeFollowers && tab === 'broadcasts', retry: false });
  const adsQ = useQuery({ queryKey: ['marketing-ads', bizId], queryFn: () => marketplaceApi.getAdPosts(bizId), enabled: ready && !!bizId && tab === 'ads' });

  const promos = canSeePromos && Array.isArray(promosQ.data?.data) ? promosQ.data.data : [];
  const followers = canSeeFollowers ? followersQ.data?.data || null : null;
  const ads = adsQ.data?.ads || [];

  // ── Promotions ──
  const [promoOpen, setPromoOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(BLANK_PROMO);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const refreshPromos = () => qc.invalidateQueries({ queryKey: ['marketing-promotions'] });

  const openCreate = () => { setEditing(null); setForm(BLANK_PROMO); setPromoOpen(true); };
  const openEdit = (p) => {
    setEditing(p);
    setForm({
      code: p.code || '', name: p.name || '', discountType: p.discountType, discountValue: String(num(p.discountValue) ?? ''),
      amountOffGhs: p.amountOffGhs ?? '', minSpendGhs: p.minSpendGhs ?? '',
      // "Orders of at least" is one field here, whatever the offer applies to.
      buyQuantity: p.buyQuantity ?? '', getQuantity: p.getQuantity ?? '', scope: p.scope === 'MIN_SPEND' && p.minSpendGhs != null ? 'ORDER' : p.scope,
      startDate: dateInput(p.startDate), endDate: dateInput(p.endDate), usageLimit: p.usageLimit ?? '', perCustomerLimit: p.perCustomerLimit ?? '',
    });
    setPromoOpen(true);
  };

  const savePromo = useMutation({
    mutationFn: async (body) => {
      const saved = editing ? await marketingApi.updatePromotion(editing.id, body) : await marketingApi.createPromotion(body);
      if (body.scope === 'MIN_QUANTITY') {
        const promo = saved?.data;
        if (!promo?.id || (editing && promo.id !== editing.id) || promo.scope !== body.scope || promo.code ||
            promo.buyQuantity !== body.buyQuantity || promo.discountType !== 'PERCENT' ||
            Number(promo.discountValue) !== body.discountValue) {
          refreshPromos();
          throw new Error('Check the promotions list before trying again. The quantity discount was not confirmed.');
        }
      }
      return saved;
    },
    onSuccess: () => { toast.go(editing ? 'Promotion updated' : 'Promotion created'); setPromoOpen(false); refreshPromos(); },
    onError: (e) => toast.stop(plainError(e, 'The promotion could not be saved.')),
  });
  const togglePromo = useMutation({
    mutationFn: (p) => marketingApi.updatePromotion(p.id, { isActive: !p.isActive }),
    onSuccess: (_, p) => { toast.go(p.isActive ? 'Promotion switched off' : 'Promotion switched on'); refreshPromos(); },
    onError: (e) => toast.stop(plainError(e, 'The promotion could not be changed.')),
  });
  const stopPromo = useMutation({
    mutationFn: (p) => marketingApi.deletePromotion(p.id),
    onSuccess: () => { toast.go('Promotion stopped'); refreshPromos(); },
    onError: (e) => toast.stop(plainError(e, 'The promotion could not be stopped.')),
  });

  const quantityOffer = form.scope === 'MIN_QUANTITY';
  const quantityShop = ['RETAIL', 'RESTAURANT'].includes(getBusinessType(bizProfile?.category));
  const submitPromo = (e) => {
    e.preventDefault();
    const kept = Boolean(editing) && leftOff(editing);
    const type = form.discountType;
    const value = type === 'PERCENT' ? Number(form.discountValue) : 0;
    const off = String(form.amountOffGhs).trim();
    const least = quantityOffer ? '' : String(form.minSpendGhs).trim();
    if (!form.name.trim()) return toast.stop('Give the promotion a name.');
    if (quantityOffer && (!quantityShop || type !== 'PERCENT' || !Number.isInteger(value) || value < 1 || value > 99 ||
        !/^\d+$/.test(form.buyQuantity) || Number(form.buyQuantity) < 2 || Number(form.buyQuantity) > 1000)) {
      return toast.stop('Choose 2 to 1,000 items and a whole percentage from 1 to 99.');
    }
    if (type === 'PERCENT' && !kept && !(value > 0 && value <= 100)) return toast.stop('A percentage is between 0 and 100.');
    if (type === 'FLAT' && !kept && !(CEDIS.test(off) && Number(off) > 0)) return toast.stop('Type the amount off in cedis, for example 20 or 20.50.');
    if (!kept && least && !(CEDIS.test(least) && Number(least) > 0)) return toast.stop('Type the smallest order in cedis, or leave it empty.');
    if (type === 'BUY_X_GET_Y' && !(Number(form.buyQuantity) > 0 && Number(form.getQuantity) > 0)) return toast.stop('Say how many to buy and how many come free.');
    if (!form.startDate || !form.endDate) return toast.stop('A promotion needs a start date and an end date.');
    if (form.endDate < form.startDate) return toast.stop('The end date is before the start date.');
    savePromo.mutate({
      code: !quantityOffer && form.code.trim() ? form.code.trim().toUpperCase() : null,
      name: form.name.trim(),
      // An offer kept in USDC is left as it is: only its name, code, dates and limits are sent.
      ...(kept ? {} : {
        discountType: type,
        ...(type === 'FLAT' ? { amountOffGhs: off } : { discountValue: value, amountOffGhs: null }),
        minSpendGhs: quantityOffer ? null : least || null,
        buyQuantity: type === 'BUY_X_GET_Y' || quantityOffer ? Number(form.buyQuantity) : null,
        getQuantity: type === 'BUY_X_GET_Y' ? Number(form.getQuantity) : null,
        scope: form.scope, minSpendUsdc: null,
      }),
      startDate: new Date(`${form.startDate}T00:00:00`).toISOString(), endDate: new Date(`${form.endDate}T23:59:59`).toISOString(),
      usageLimit: form.usageLimit === '' ? null : Number(form.usageLimit),
      perCustomerLimit: form.perCustomerLimit === '' ? null : Number(form.perCustomerLimit),
      ...(editing ? {} : { isActive: true }),
    });
  };

  // ── Ads ──
  const [ad, setAd] = useState(BLANK_AD);
  const [uploading, setUploading] = useState(false);
  const picture = storyImage(ad.mediaUrl || bizProfile?.logoUrl);
  const [fileFocus, setFileFocus] = useState(false);
  const [postProblem, setPostProblem] = useState('');
  const setA = (k) => (e) => setAd((a) => ({ ...a, [k]: e.target.value }));
  const framePhoto = usePhotoFrame();
  const uploadAd = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canPostAds || uploading || postAd.isPending) return;
    setUploading(true);
    try {
      const cropped = await framePhoto(file, 'banner');
      if (!cropped) return null;

      const url = await uploadPicture(cropped, 'adverts');
      if (!storyImage(url)) throw new Error('Upload a different picture.');
      setAd((a) => ({ ...a, mediaUrl: url }));
      toast.go('Picture uploaded');
    } catch (err) { toast.stop(plainError(err, 'The picture could not be uploaded.')); }
    finally { setUploading(false); }
  };
  const postAd = useMutation({
    mutationFn: () => marketplaceApi.createAdPost({
      businessProfileId: bizId, templateType: ad.templateType, title: ad.title.trim(), bodyText: ad.bodyText.trim(),
      mediaUrl: picture, ...(ad.ctaLabel.trim() ? { ctaLabel: ad.ctaLabel.trim() } : {}),
      ...(ad.ctaTarget.trim() ? { ctaTarget: ad.ctaTarget.trim() } : {}),
    }),
    onSuccess: (saved, submitted) => {
      qc.invalidateQueries({ queryKey: ['marketing-ads', bizId] });
      if (!saved?.id || !Number.isInteger(saved.storyId) || saved.storyId <= 0 ||
          saved.businessProfileId !== bizId || saved.title !== submitted.title ||
          saved.bodyText !== submitted.bodyText || saved.mediaUrl !== submitted.picture ||
          saved.status !== 'ACTIVE' || !Number.isFinite(Date.parse(saved.expiresAt))) {
        setPostProblem('Posting could not be confirmed. Check Running now before trying again.');
        return;
      }
      toast.go('Ad is live for the next 24 hours');
      setAd(BLANK_AD);
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: ['marketing-ads', bizId] });
      setPostProblem(e?.statusCode >= 400 && e.statusCode < 500
        ? plainError(e, 'Check the ad details and try again.')
        : 'Posting could not be confirmed. Check Running now before trying again.');
    },
  });
  const removeAd = useMutation({
    mutationFn: (id) => marketplaceApi.deleteAdPost(id),
    onSuccess: () => { toast.go('Ad removed'); qc.invalidateQueries({ queryKey: ['marketing-ads', bizId] }); },
    onError: (e) => toast.stop(plainError(e, 'The ad could not be removed.')),
  });
  const submitAd = (e) => {
    e.preventDefault();
    if (!ad.title.trim() || !ad.bodyText.trim()) return toast.stop('An ad needs a title and some text.');
    if (!picture || !bizId || !canPostAds || uploading || postAd.isPending) return;
    setPostProblem('');
    postAd.mutate({ title: ad.title.trim(), bodyText: ad.bodyText.trim(), picture });
  };

  // ── Broadcasts ──
  const [message, setMessage] = useState({ title: '', message: '' });
  const send = useMutation({
    mutationFn: () => marketingApi.broadcast(message.title.trim() || undefined, message.message.trim()),
    onSuccess: (res) => {
      toast.go(`Sent to ${count(res?.sentTo)} ${res?.sentTo === 1 ? 'person' : 'people'}`);
      setMessage({ title: '', message: '' });
      setAskNews(false);
      qc.invalidateQueries({ queryKey: ['marketing-broadcasts'] });
    },
    onError: (e) => {
      // An answer can be lost on the way. The list says whether it went out, and the server sends the same words once.
      toast.stop(plainError(e, 'We could not tell whether it went out. Try again: the same words are sent only once.'));
      qc.invalidateQueries({ queryKey: ['marketing-broadcasts'] });
    },
  });
  const [askNews, setAskNews] = useState(false);
  const readers = followers?.wantNews ?? followers?.total;
  const newsLeft = historyQ.data?.leftThisWeek;
  const newsWords = newsLeft === 0
    ? `All the news of this week is out.${historyQ.data?.nextAt ? ` The next can go on ${formatDateOnly(historyQ.data.nextAt)}.` : ''}`
    : newsLeft != null ? `${newsLeft} of ${historyQ.data.perWeek} left this week. People can stop the news of one shop and still follow it.`
      : 'A few times a week at most, so it stays worth reading.';
  const submitBroadcast = (e) => {
    e.preventDefault();
    if (!message.message.trim()) return toast.stop('Write the news first.');
    setAskNews(true);
  };

  // ── Brand colour ──
  const [accent, setAccent] = useState(bizProfile?.adAccentColor || '#6C5FC7');
  const saveAccent = useMutation({
    mutationFn: () => businessApi.update({ adAccentColor: accent }),
    onSuccess: () => toast.go('Brand colour saved'),
    onError: (e) => toast.stop(plainError(e, 'The brand colour could not be saved.')),
  });

  if (ready && !canOpen) {
    return (
      <div style={PAGE_STYLE}>
        <PageHead title="Campaigns" lede={tabs.length > 1 ? 'Promotions, ads and news that bring customers in.' : tab === 'ads' ? 'Post an ad for your followers and check what is running.' : 'Send a message to your followers.'} />
        <NoRight what="campaigns" right={['marketing.view', 'marketing.promotions.manage', 'followers.broadcast', 'marketing.publish']} inline={false} testId="campaigns-no-right" />
      </div>
    );
  }



  return (
    <div style={PAGE_STYLE}>
      <PageHead
        title="Campaigns"
        lede="Promotions, ads and news that bring customers in."
        actions={tab === 'promotions' && canSeePromos && canManagePromos
          ? <Button variant="primary" size="sm" icon={Plus} onClick={openCreate} data-testid="new-promotion">Add a promotion</Button>
          : null}
      >
        <Tabs value={tab} onValueChange={setTab} options={tabs} label="Campaign sections" />
      </PageHead>

      {(canSeeFollowers || canSeePromos) && <div className="i-stat-row">
        {canSeeFollowers && <StatCard
          label="Followers" icon={Users} testId="followers-stat"
          loading={!ready || followersQ.isLoading} failed={followersQ.isError || (ready && !canSeeFollowers)}
          value={count(followers?.total)} hint={followers ? `${count(followers.newThisMonth)} new in the last 30 days` : undefined}
        />}
        {canSeePromos && <StatCard
          label="Live promotions" icon={TagIcon}
          loading={!ready || promosQ.isLoading} failed={promosQ.isError || (ready && !canSeePromos)}
          value={count(promos.filter((p) => stateOf(p)[0] === 'Live').length)}
        />}
      </div>}

      {tab === 'promotions' && (canSeePromos && ready && !promosQ.isLoading && !promosQ.isError && promos.length > 0
        ? (
          <Rows name="Promotions" testId="promotions-table" dots={canManagePromos} head={['Promotion', 'Offer', 'Runs', 'Taken up', 'How it stands', ...(canManagePromos ? ['On'] : [])]}>
            {promos.map((p) => {
              const [label, tone] = stateOf(p);
              return (
                <Row key={p.id} quiet={!p.isActive}>
                  <Who noFace name={p.code || p.name} detail={p.code ? p.name : 'No code'} />
                  <Pair main={offerOf(p, rate)} sub={scopeOf(p, rate)} />
                  <Pair main={`${formatDateOnly(p.startDate)} to ${formatDateOnly(p.endDate)}`} />
                  <Pair main={p.usageLimit == null ? `Used ${count(p.usageCount)} ${p.usageCount === 1 ? 'time' : 'times'}` : `Used ${count(p.usageCount)} of ${count(p.usageLimit)}`} />
                  <Pair main={<Stands tone={tone}>{label}</Stands>} />
                  {canManagePromos && <Says><Switch label={`${p.name}: running`} checked={Boolean(p.isActive)} onChange={() => togglePromo.mutate(p)} disabled={togglePromo.isPending} /></Says>}
                  {canManagePromos && (
                    <Dots of={p.code || p.name} items={[
                      { label: 'Edit', icon: Pencil, onClick: () => openEdit(p) },
                      p.isActive && {
                        label: 'Stop it now', icon: XCircle, danger: true,
                        onClick: () => { if (window.confirm('Stop this promotion? It is switched off and ends now.')) stopPromo.mutate(p); },
                      },
                    ]} />
                  )}
                </Row>
              );
            })}
          </Rows>
        ) : (
        <Card>
          {!canSeePromos ? <CardBody><NoRight what="promotions" right={PROMO_READ} testId="promotions-no-right" /></CardBody>
            : promosQ.isLoading || !ready ? <CardBody><Skel h={140} /></CardBody>
              : promosQ.isError ? <CardBody><Problem error={promosQ.error} what="the promotions" right={PROMO_READ} onRetry={() => promosQ.refetch()} testId="promotions-failed" /></CardBody>
                : (
                  <Empty
                    icon={TagIcon} title="No promotions yet" body="A promotion gives customers a discount for a set time."
                    action={canManagePromos ? <Button size="sm" icon={Plus} onClick={openCreate}>Add a promotion</Button> : null}
                  />
                )}
        </Card>
      ))}

      {tab === 'ads' && (
        <div className="i-grid-2">
          <Card>
            <CardHead><CardTitle title="New ad" lede="Shown to your followers in the marketplace for 24 hours" /></CardHead>
            <CardBody>
              <form onSubmit={submitAd}>
              <fieldset disabled={!canPostAds || postAd.isPending} style={{ padding: 0, margin: 0, border: 0, minWidth: 0, display: 'grid', gap: 14 }}>
                <Select label="Kind of ad" value={ad.templateType} onChange={setA('templateType')} options={AD_TEMPLATES} />
                <Input label="Title" value={ad.title} onChange={setA('title')} maxLength={200} required />
                <Textarea label="Text" rows={3} value={ad.bodyText} onChange={setA('bodyText')} maxLength={2000} required />
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <label className="i-btn i-btn--sm" style={{ cursor: 'pointer', position: 'relative', minHeight: 48, outline: fileFocus ? '2px solid currentColor' : undefined }}>
                    <Upload size={16} strokeWidth={1.75} /> {uploading ? 'Uploading' : ad.mediaUrl ? 'Change picture' : 'Add a picture'}
                    <input type="file" onFocus={() => setFileFocus(true)} onBlur={() => setFileFocus(false)} disabled={uploading} accept="image/*" onChange={uploadAd} style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', cursor: 'pointer' }} />
                  </label>
                </div>
                <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))' }}>
                  <Input label="Button label" value={ad.ctaLabel} onChange={setA('ctaLabel')} maxLength={50} placeholder="Order now" />
                  <Input label="Button goes to" value={ad.ctaTarget} onChange={setA('ctaTarget')} maxLength={500} placeholder="/menu" />
                </div>
                <section aria-label="Follower story preview" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
                  <strong>Follower story</strong>
                  {picture ? <>
                    <p className="i-small">{ad.mediaUrl ? 'Your uploaded picture' : 'Using your business logo'}</p>
                    <img src={picture} referrerPolicy="no-referrer" alt="Story picture" style={{ width: '100%', maxHeight: 196, objectFit: 'contain', borderRadius: 'var(--r2)' }} />
                  </> : <p role="status">Add a picture or a business logo before posting.</p>}
                  <p style={{ whiteSpace: 'pre-wrap' }}>{[ad.title.trim(), ad.bodyText.trim()].filter(Boolean).join(' \u2014 ')}{ad.ctaLabel.trim() && ' | ' + ad.ctaLabel.trim()}</p>
                  {(ad.ctaLabel.trim() || ad.ctaTarget.trim()) && <p className="i-small">In the story, the button label appears as text. The link stays with the ad.</p>}
                </section>
                {postProblem && <p role="alert">{postProblem}</p>}
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                  <Button type="submit" variant="primary" disabled={!canPostAds || !bizId || !picture || uploading || postAd.isPending} busy={postAd.isPending}>Post the ad</Button>
                  {!canPostAds && <span className="i-small">Posting needs the marketing.publish right.</span>}
                </div>
              </fieldset>
              </form>
            </CardBody>
          </Card>
          <Card>
            <CardHead><CardTitle title="Running now" lede="Ads that have not yet ended" /></CardHead>
            {adsQ.isLoading || !ready ? <CardBody><Skel h={110} /></CardBody>
              : adsQ.isError ? <CardBody><Problem error={adsQ.error} what="the ads" onRetry={() => adsQ.refetch()} testId="ads-failed" /></CardBody>
                : ads.length === 0 ? <Empty icon={Megaphone} title="No ads are running" body="An ad you post appears here until it ends." />
                  : (
                    <CardBody>
                      <div className="i-rows">
                        {ads.map((a) => (
                          <div key={a.id} className="i-row" style={{ justifyContent: 'flex-start' }}>
                            {safeImageUrl(a.mediaUrl)
                              ? <img src={safeImageUrl(a.mediaUrl)} alt="" style={{ width: 44, height: 44, flex: 'none', objectFit: 'cover', borderRadius: 'var(--r2)' }} />
                              : <span style={{ width: 44, height: 44, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', color: 'var(--text-2)' }}><ImageIcon size={18} strokeWidth={1.75} /></span>}
                            <div className="i-row__main">
                              <div className="i-row__title">{a.title}</div>
                              <div className="i-row__meta" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.bodyText}</div>
                              <div className="i-row__meta">Ends {endsAt(a.expiresAt)}</div>
                            </div>
                            {isOwner && <div className="i-row__end"><Button size="sm" variant="ghost" onClick={() => removeAd.mutate(a.id)} disabled={removeAd.isPending}>Remove</Button></div>}
                          </div>
                        ))}
                      </div>
                    </CardBody>
                  )}
          </Card>
        </div>
      )}

      {tab === 'stories' && bizProfile && (
        <StoryShop key={JSON.stringify([bizProfile.id, user?.id])} business={bizProfile} userId={user?.id}
          canAdmit={maySell && !isAdmin && !actsAsOwner && may('hotel.events.admit')} isOwner={isOwner} startWith={startWith} />
      )}

      {tab === 'broadcasts' && (
        <div className="i-grid-2">
          <Card>
            <CardHead><CardTitle title="News to your followers" lede={newsWords} /></CardHead>
            <CardBody>
              <form onSubmit={submitBroadcast} style={{ display: 'grid', gap: 14 }}>
                <Textarea label="What is new?" rows={4} maxLength={1000} value={message.message} onChange={(e) => setMessage((m) => ({ ...m, message: e.target.value }))} />
                <Input label="A headline, if you want one" maxLength={120} value={message.title} onChange={(e) => setMessage((m) => ({ ...m, title: e.target.value }))} />
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                  <Button type="submit" variant="primary" icon={Radio} disabled={!canBroadcast || newsLeft === 0 || readers === 0}>
                    See it and send
                  </Button>
                  {!canBroadcast && <span className="i-small">You may not send news here. Ask the owner.</span>}
                </div>
              </form>
            </CardBody>
          </Card>
          <Card>
            <CardHead><CardTitle title="Sent" lede="The news that went out" /></CardHead>
            {!canSeeFollowers ? <CardBody><NoRight what="past news" right={FOLLOWER_READ} /></CardBody>
              : historyQ.isLoading || !ready ? <CardBody><Skel h={110} /></CardBody>
                : historyQ.isError ? (
                  <CardBody>
                    {isRefusal(historyQ.error)
                      ? <Problem error={historyQ.error} what="the past news" right={FOLLOWER_READ} testId="broadcasts-failed" />
                      : <Failed inline testId="broadcasts-failed" title="The past news could not be loaded." onRetry={() => historyQ.refetch()} />}
                  </CardBody>
                ) : (historyQ.data?.broadcasts || []).length === 0 ? <Empty icon={Radio} title="Nothing sent yet" body="News you send appears here." />
                  : (
                    <CardBody>
                      <div className="i-rows">
                        {historyQ.data.broadcasts.map((b) => (
                          <div key={b.id} className="i-row" style={{ alignItems: 'flex-start' }}>
                            <div className="i-row__main">
                              {b.title && <div className="i-row__title">{b.title}</div>}
                              <div className="i-text">{b.message}</div>
                              <div className="i-row__meta">Sent to {count(b.recipientCount)} {b.recipientCount === 1 ? 'person' : 'people'}</div>
                            </div>
                            <div className="i-row__end"><span className="i-small">{formatDateOnly(b.sentAt)}</span></div>
                          </div>
                        ))}
                      </div>
                    </CardBody>
                  )}
          </Card>
        </div>
      )}

      <Dialog open={askNews} onClose={send.isPending ? undefined : () => setAskNews(false)} title="Send it?">
        <div className="i-stack">
          <p>{readers != null ? `It goes to ${count(readers)} ${readers === 1 ? 'person' : 'people'} now. ` : ''}You cannot take it back.</p>
          <div className="i-well" data-testid="news-preview" style={{ padding: 14, overflowWrap: 'anywhere' }}>
            <strong>{message.title.trim() ? `${bizProfile?.businessName || 'Your shop'}: ${message.title.trim()}` : `News from ${bizProfile?.businessName || 'your shop'}`}</strong>
            <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{message.message.trim()}</div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="ghost" disabled={send.isPending} onClick={() => setAskNews(false)}>Change it</Button>
            <Button variant="primary" busy={send.isPending} onClick={() => send.mutate()}>Send it now</Button>
          </div>
        </div>
      </Dialog>

      {tab === 'brand' && (
        <Card>
          <CardHead><CardTitle title="Brand colour" lede="Tints your card in the marketplace" /></CardHead>
          <CardBody>
            <div style={{ display: 'grid', gap: 16, maxWidth: 440 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} disabled={!canBrand} aria-label="Brand colour" style={{ width: 44, height: 44, padding: 0, border: 0, borderRadius: 'var(--r2)', background: 'transparent', cursor: 'pointer' }} />
                <Input value={accent} onChange={(e) => setAccent(e.target.value)} disabled={!canBrand} style={{ width: 130, fontFamily: 'var(--mono)' }} aria-label="Colour code" />
              </div>
              <div className="i-well" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14 }}>
                <span style={{ width: 40, height: 40, flex: 'none', borderRadius: 'var(--r2)', display: 'grid', placeItems: 'center', background: accent, color: onColour(accent), font: '600 15px/1 var(--font)' }}>{(bizProfile?.businessName || 'B').charAt(0)}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="i-h3">{bizProfile?.businessName || 'Your business'}</div>
                  <div className="i-small">How your card is tinted</div>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                <Button variant="primary" onClick={() => saveAccent.mutate()} disabled={!canBrand || saveAccent.isPending} busy={saveAccent.isPending}>Save colour</Button>
                {!canBrand && <span className="i-small">Saving needs the settings.manage right.</span>}
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      <Dialog open={promoOpen} onClose={() => setPromoOpen(false)} title={editing ? `Edit ${editing.code || editing.name}` : 'New promotion'} width={560}>
        <form onSubmit={submitPromo} style={{ display: 'grid', gap: 12 }}>
          {quantityShop && !editing && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 48 }}>
              <Switch aria-label="Quantity discount" checked={quantityOffer} onChange={() => setForm((f) => ({
                ...f, scope: quantityOffer ? 'ORDER' : 'MIN_QUANTITY', discountType: 'PERCENT', buyQuantity: '', getQuantity: '',
              }))} />
              Quantity discount
            </label>
          )}
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            {quantityOffer ? (
              <Input label="Minimum items" type="number" min="2" max="1000" required value={form.buyQuantity} onChange={set('buyQuantity')} />
            ) : <Input label="Code" hint="Leave empty to apply it automatically" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} maxLength={50} />}
            <Input label="Name" value={form.name} onChange={set('name')} maxLength={120} required />
          </div>
          {quantityOffer ? (
            <Input label="Percent off" hint="Applied automatically to the cart when it has enough items. Any combination of products counts."
              type="number" min="1" max="99" step="1" required value={form.discountValue} onChange={set('discountValue')} />
          ) : editing && leftOff(editing) ? (
            <p className="i-text" style={{ margin: 0 }} data-testid="promo-left-off">
              {offerOf(editing, rate)}, {scopeOf(editing, rate)}. This kind of offer is not used on orders in cedis, so no customer gets it. Stop it and make one with a percentage off instead.
            </p>
          ) : (
            <>
              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                <Select label="Kind of offer" value={form.discountType} onChange={set('discountType')} options={TYPES} />
                {form.discountType === 'BUY_X_GET_Y' ? (
                  <div style={{ display: 'grid', gap: 8, gridTemplateColumns: '1fr 1fr' }}>
                    <Input label="Buy" type="number" min="1" value={form.buyQuantity} onChange={set('buyQuantity')} />
                    <Input label="Get free" type="number" min="1" value={form.getQuantity} onChange={set('getQuantity')} />
                  </div>
                ) : form.discountType === 'FLAT' ? (
                  <Input label="Cedis off" inputMode="decimal" placeholder="20" value={form.amountOffGhs} onChange={set('amountOffGhs')} />
                ) : (
                  <Input label="Percent off" type="number" min="0" step="any" value={form.discountValue} onChange={set('discountValue')} />
                )}
              </div>
              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                <Select
                  label="Applies to" value={form.scope} onChange={set('scope')}
                  options={editing?.scope === 'PRODUCT' ? [...SCOPES, { value: 'PRODUCT', label: 'Chosen products (set in the app)' }] : SCOPES}
                />
                <Input label="Only for orders of at least" hint="In cedis. Empty for any order" inputMode="decimal" placeholder="100" value={form.minSpendGhs} onChange={set('minSpendGhs')} />
              </div>
            </>
          )}
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Starts" type="date" value={form.startDate} onChange={set('startDate')} required />
            <Input label="Ends" type="date" value={form.endDate} onChange={set('endDate')} required />
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Input label="Times it can be used" hint="Empty for no limit" type="number" min="1" value={form.usageLimit} onChange={set('usageLimit')} />
            <Input label="Times each customer can use it" hint="Empty for no limit" type="number" min="1" value={form.perCustomerLimit} onChange={set('perCustomerLimit')} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
            <Button type="button" variant="ghost" onClick={() => setPromoOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={savePromo.isPending} busy={savePromo.isPending}>{editing ? 'Save changes' : 'Create promotion'}</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

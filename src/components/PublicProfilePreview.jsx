import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, CalendarCheck, Clock, Globe, Package, ShoppingBag, Star, Users } from '@/components/icons';
import { business as businessApi, locations as locationsApi, products as productsApi } from '@/lib/api';
import { marketingApi } from '@/lib/marketplaceApi';
import { Dialog, Skel, Tag, Failed } from '@/components/instrument';
import { Problem } from '@/components/growth/Problem';
import { count, num, statusOf, useMay } from '@/lib/growthShared';
import { memberSince, openNow, ratingFigure } from '@/components/profileSocial';
import { fmtGhs } from '@/lib/cedi';
import { safeImageUrl, safeUrl } from '@/lib/safeUrl';

// 'FOOD_BEVERAGE' → 'Food beverage': a server word shown as words.
const sentence = (value) => {
  const text = String(value || '').replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * The business as a customer sees it in the app: logo (or initial), verified
 * badge, six social tiles (rating, followers, Seal, open now, member since,
 * completed orders) and the first products. Data comes from the PUBLIC
 * GET /api/business/:bizId and /locations, the follower count the owner may
 * read, and the business's own product list. Trade volume, revenue and
 * balances are never shown. Nothing here animates, so Full, Lite and Still
 * look the same. Settings is the only page that opens it.
 */
export default function PublicProfilePreview({ open, onClose, bizId }) {
  const profileQ = useQuery({
    queryKey: ['public-business', bizId], queryFn: () => businessApi.getPublic(bizId), enabled: open && !!bizId, retry: false,
  });
  const productsQ = useQuery({
    queryKey: ['products'], queryFn: () => productsApi.list(), enabled: open, retry: false,
  });

  const { ready, may } = useMay();
  const canSeeFollowers = may(['marketing.view', 'followers.broadcast']);
  const placesQ = useQuery({
    queryKey: ['public-business-locations', bizId], queryFn: () => locationsApi.getPublic(bizId), enabled: open && !!bizId, retry: false,
  });
  const followersQ = useQuery({
    queryKey: ['marketing-followers'], queryFn: () => marketingApi.getFollowers(), enabled: open && ready && canSeeFollowers, retry: false,
  });

  const biz = profileQ.data?.business;
  const rating = ratingFigure(biz);
  const hours = placesQ.isSuccess ? openNow(placesQ.data?.locations) : { state: 'unknown', hint: '' };
  const followerTotal = num(followersQ.data?.data?.total);
  const newFollowers = num(followersQ.data?.data?.newThisMonth);
  // [icon, label, value, hint]: the best social proof first.
  const tiles = biz ? [
    [Star, 'Rating', rating.value, rating.hint],
    [Users, 'Followers', followerTotal === null ? '—' : count(followerTotal), newFollowers > 0 ? `${count(newFollowers)} new this month` : ''],
    [BadgeCheck, 'Seal', typeof biz.isVerified === 'boolean' ? (biz.isVerified ? 'Verified' : 'Not yet') : '—', ''],
    [Clock, 'Right now', hours.state === 'open' ? 'Open' : hours.state === 'closed' ? 'Closed' : '—', hours.hint],
    [CalendarCheck, 'Member since', memberSince(biz.createdAt), ''],
    [ShoppingBag, 'Completed orders', count(biz.completedEscrows), ''],
  ] : [];
  const products = (productsQ.data?.products || []).filter((p) => p.isActive).slice(0, 6);

  return (
    <Dialog open={open} onClose={onClose} title="How customers see you" width={460}>
      {profileQ.isLoading ? (
        <div style={{ display: 'grid', gap: 12 }}><Skel h={64} /><Skel h={40} /><Skel h={72} /></div>
      ) : profileQ.isError ? (
        statusOf(profileQ.error) === 404
          ? <Failed inline testId="preview-not-public" title="Your business page is not public yet." />
          : <Problem error={profileQ.error} what="your public page" onRetry={() => profileQ.refetch()} testId="preview-failed" />
      ) : biz ? (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <span style={{ width: 56, height: 56, borderRadius: 'var(--r4)', overflow: 'hidden', flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)', color: 'var(--text-2)', fontWeight: 600, fontSize: 20 }}>
              {safeImageUrl(biz.logoUrl) ? <img src={safeImageUrl(biz.logoUrl)} alt={biz.businessName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (biz.businessName || 'B').charAt(0).toUpperCase()}
            </span>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 15, color: 'var(--text)', marginBottom: 4 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{biz.businessName}</span>
                {biz.isVerified && <BadgeCheck size={16} color="var(--accent-ink)" />}
              </div>
              {biz.category && <Tag>{sentence(biz.category)}</Tag>}
            </div>
          </div>
          {biz.description && <p className="i-text" style={{ margin: 0 }}>{biz.description}</p>}
          {safeUrl(biz.website) && (
            <a href={safeUrl(biz.website)} target="_blank" rel="noopener noreferrer" className="i-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14, justifySelf: 'start' }}>
              <Globe size={16} strokeWidth={1.75} /> {biz.website}
            </a>
          )}
          <div data-testid="profile-social" style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(3, 1fr)' }}>
            {tiles.map(([Icon, label, value, hint]) => (
              <div key={label} data-testid={`social-${label}`} style={{ padding: 12, textAlign: 'center', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', display: 'grid', justifyItems: 'center', alignContent: 'start', gap: 2, minWidth: 0 }}>
                <Icon size={16} strokeWidth={1.75} color="var(--text-3)" />
                <div className="i-num" style={{ fontWeight: 600, fontSize: 15, color: 'var(--text)' }}>{value}</div>
                <div className="i-small">{label}</div>
                {hint && <div className="i-small" style={{ color: 'var(--text-3)' }}>{hint}</div>}
              </div>
            ))}
          </div>
          <div>
            <p className="i-caption" style={{ marginBottom: 8 }}>Products</p>
            {productsQ.isLoading ? <Skel h={80} />
              : productsQ.isError ? <Problem error={productsQ.error} what="your products" onRetry={() => productsQ.refetch()} />
                : products.length === 0 ? <p className="i-small" style={{ margin: 0 }}>No active products are listed yet.</p>
                  : (
                    <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(3, 1fr)' }}>
                      {products.map((p) => (
                        <div key={p.id} style={{ borderRadius: 'var(--r2)', overflow: 'hidden', border: '1px solid var(--line)' }}>
                          <div style={{ aspectRatio: '1', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)' }}>
                            {Array.isArray(p.imageUrls) && safeImageUrl(p.imageUrls[0])
                              ? <img src={safeImageUrl(p.imageUrls[0])} alt={p.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                              : <Package size={20} strokeWidth={1.75} color="var(--text-3)" />}
                          </div>
                          <div style={{ padding: '8px 10px' }}>
                            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                            <div className="i-num" style={{ fontSize: 13, color: 'var(--text-2)' }}>
                              {fmtGhs(p.priceGhs)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

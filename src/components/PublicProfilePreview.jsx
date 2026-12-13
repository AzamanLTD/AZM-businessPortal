import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Globe, Package, ShoppingBag, Star } from '@/components/icons';
import { business as businessApi, products as productsApi } from '@/lib/api';
import { Dialog, Skel, Tag, Failed } from '@/components/instrument';
import { Problem } from '@/components/growth/Problem';
import { count, num, statusOf } from '@/lib/growthShared';
import { useCedi } from '@/lib/CediRate';
import { safeImageUrl, safeUrl } from '@/lib/safeUrl';

// 'FOOD_BEVERAGE' → 'Food beverage': a server word shown as words.
const sentence = (value) => {
  const text = String(value || '').replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * The business as a customer sees it in the app: logo (or initial), verified
 * badge, a few figures and the first products. Data comes from the PUBLIC
 * GET /api/business/:bizId and from the business's own product list.
 * Settings is the only page that opens it.
 */
export default function PublicProfilePreview({ open, onClose, bizId }) {
  const c = useCedi();
  const profileQ = useQuery({
    queryKey: ['public-business', bizId], queryFn: () => businessApi.getPublic(bizId), enabled: open && !!bizId, retry: false,
  });
  const productsQ = useQuery({
    queryKey: ['products'], queryFn: () => productsApi.list(), enabled: open, retry: false,
  });

  const biz = profileQ.data?.business;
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
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(3, 1fr)' }}>
            {[[ShoppingBag, 'Orders', count(biz.totalEscrows)], [Star, 'Completed', count(biz.completedEscrows)], [Package, 'Volume', c.usdc(biz.totalVolume)]].map(([Icon, label, value]) => (
              <div key={label} style={{ padding: 12, textAlign: 'center', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)', display: 'grid', justifyItems: 'center', gap: 2 }}>
                <Icon size={16} strokeWidth={1.75} color="var(--text-3)" />
                <div className="i-num" style={{ fontWeight: 600, fontSize: 15, color: 'var(--text)' }}>{value}</div>
                <div className="i-small">{label}</div>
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
                              {p.priceGhs ? c.ghs(p.priceGhs) : num(p.priceUsdc) !== null ? c.usdc(p.priceUsdc) : ''}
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

// src/components/storefront/ThemePicker.jsx
import { Tag } from '@/components/instrument';
import { Lock, Check, Palette } from 'lucide-react';
import { cn } from '@/lib/utils';

// Map business types to theme categories for "Recommended" badges
const BUSINESS_TO_THEME_CATEGORY = {
  RESTAURANT: 'RESTAURANT',
  HOTEL: 'HOTEL',
  TRANSIT: 'UNIVERSAL', // no specific transit theme yet
  RETAIL: 'RETAIL',
  SERVICES: 'UNIVERSAL',
  GENERAL: 'UNIVERSAL',
};

// 'NITRO_BRONZE' → 'Bronze'
const tierWord = (tier) => {
  const text = String(tier || '').replace('NITRO_', '').replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export default function ThemePicker({ themes, currentThemeId, eligibility, onThemeChange, businessType = 'GENERAL' }) {
  if (!themes?.length) return null;
  const recommendedCategory = BUSINESS_TO_THEME_CATEGORY[businessType] || 'UNIVERSAL';

  // Sort themes: recommended first, then by displayOrder
  const sortedThemes = [...themes].sort((a, b) => {
    const aRec = a.category === recommendedCategory && a.category !== 'UNIVERSAL' ? 0 : 1;
    const bRec = b.category === recommendedCategory && b.category !== 'UNIVERSAL' ? 0 : 1;
    if (aRec !== bRec) return aRec - bRec;
    return (a.displayOrder ?? 0) - (b.displayOrder ?? 0);
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Palette size={16} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
        <h3 className="i-h3">Theme</h3>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {sortedThemes.map(theme => {
          const locked = theme.minAzmStake > (eligibility?.stakedBalance ?? 0);
          const isActive = theme.id === currentThemeId;
          const isRecommended = theme.category === recommendedCategory && theme.category !== 'UNIVERSAL';
          // The swatches are the theme's own colours: that is what is chosen.
          const tokens = theme.tokenSet || {};
          const swatches = [tokens.accent, tokens.background, tokens.surface, tokens.textPrimary || tokens.text].filter(Boolean);
          return (
            <button key={theme.id} type="button" disabled={locked} onClick={() => onThemeChange(theme.id)}
              aria-pressed={isActive}
              className={cn(
                'relative p-3 text-left border transition-colors rounded-[var(--r4)]',
                isActive ? 'border-[color:var(--accent-ink)] bg-[var(--accent-soft)]' : 'border-[color:var(--line)] bg-[var(--surface)]',
                locked ? 'opacity-50 cursor-not-allowed' : !isActive && 'hover:border-[color:var(--line-firm)]',
              )}>
              <div className="flex gap-1 mb-2">
                {swatches.map((colour, i) => (
                  <div key={i} className="w-5 h-5" style={{ background: colour, border: '1px solid var(--line)', borderRadius: 6 }} />
                ))}
              </div>
              <p className="truncate" style={{ margin: 0, font: '500 13px/1.35 var(--font)', color: 'var(--text)' }}>{theme.name}</p>
              {locked
                ? <div className="absolute top-2.5 right-2.5" style={{ color: 'var(--text-3)' }}><Lock size={14} strokeWidth={1.75} aria-label="Locked" /></div>
                : isActive
                  ? <div className="absolute top-2.5 right-2.5" style={{ color: 'var(--accent-ink)' }}><Check size={16} strokeWidth={1.75} aria-label="Chosen" /></div>
                  : null
              }
              {theme.minAzmStake > 0 && (
                <p className="i-small" style={{ margin: '2px 0 0' }}>
                  {locked ? `Stake ${theme.minAzmStake} AZM` : tierWord(theme.tier)}
                </p>
              )}
              {isRecommended && !isActive && !locked && (
                <div style={{ marginTop: 6 }}><Tag>Recommended</Tag></div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

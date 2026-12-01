// src/components/storefront/StorefrontHealthScore.jsx
// Live storefront scoring panel — evaluates completeness and suggests improvements.
import { Card, Tag } from '@/components/instrument';
import { Check, X, TrendingUp, AlertTriangle, Lightbulb } from 'lucide-react';

// ── Scoring Rules ─────────────────────────────────────────────────────
// Each rule checks whether the storefront has an essential element.
// Weight determines how much each rule contributes to the total score.

const SCORING_RULES = [
  {
    id: 'has_hero',
    label: 'Has a hero banner',
    weight: 15,
    check: (tiles) => tiles.some(t => t.widgetType === 'hero_header' || t.widgetType === 'gradient_hero'),
    suggestion: 'Add a hero header to make a strong first impression.',
  },
  {
    id: 'has_info_bar',
    label: 'Has business info (hours, rating)',
    weight: 10,
    check: (tiles) => tiles.some(t => t.widgetType === 'quick_info_bar'),
    suggestion: 'Add a quick info bar so customers see your hours and rating at a glance.',
  },
  {
    id: 'has_products',
    label: 'Has products/services listing',
    weight: 15,
    check: (tiles) => tiles.some(t => t.widgetType === 'product_grid'),
    suggestion: 'Add a product grid to showcase what you offer.',
  },
  {
    id: 'has_cta',
    label: 'Has action buttons (order/book)',
    weight: 12,
    check: (tiles) => tiles.some(t => t.widgetType === 'action_buttons'),
    suggestion: 'Add action buttons so customers can order or book directly.',
  },
  {
    id: 'has_reviews',
    label: 'Has customer reviews',
    weight: 10,
    check: (tiles) => tiles.some(t => t.widgetType === 'review_carousel'),
    suggestion: 'Add a review carousel — social proof drives 40% more engagement.',
  },
  {
    id: 'has_contact',
    label: 'Has contact information',
    weight: 10,
    check: (tiles) => tiles.some(t => t.widgetType === 'contact_card'),
    suggestion: 'Add a contact card so customers can reach you.',
  },
  {
    id: 'has_location',
    label: 'Has location/map',
    weight: 8,
    check: (tiles) => tiles.some(t => t.widgetType === 'location_map'),
    suggestion: 'Add a location map so customers can find you.',
  },
  {
    id: 'has_gallery',
    label: 'Has photo gallery',
    weight: 8,
    check: (tiles) => tiles.some(t => t.widgetType === 'showcase_gallery'),
    suggestion: 'Add a showcase gallery — visual content increases time on page.',
  },
  {
    id: 'has_4plus_widgets',
    label: 'Has 4+ widgets',
    weight: 7,
    check: (tiles) => tiles.length >= 4,
    suggestion: 'Add more widgets — successful storefronts typically have 6+ widgets.',
  },
  {
    id: 'has_promo',
    label: 'Has promotional content',
    weight: 5,
    check: (tiles) => tiles.some(t => t.widgetType === 'promo_banner'),
    suggestion: 'Add a promo banner to highlight special offers and drive conversions.',
  },
];

// Smart tips based on what's present (not just what's missing)
function getEnhancementTips(tiles, businessType) {
  const tips = [];
  const hasVideo = tiles.some(t => t.widgetType === 'video_player');
  const hasSocial = tiles.some(t => t.widgetType === 'social_feed');
  const hasStats = tiles.some(t => t.widgetType === 'live_stats' || t.widgetType === 'animated_counter');
  const widgetCount = tiles.length;

  if (!hasVideo && widgetCount >= 4) {
    tips.push({
      icon: TrendingUp,
      title: 'Add video content',
      desc: 'Storefronts with video see 2x more engagement. Try the video player widget.',
      tier: 'NITRO_BRONZE',
    });
  }
  if (!hasSocial && widgetCount >= 5) {
    tips.push({
      icon: TrendingUp,
      title: 'Connect your social feed',
      desc: 'Show your latest Instagram posts to keep your storefront fresh and active.',
      tier: 'NITRO_BRONZE',
    });
  }
  if (!hasStats && widgetCount >= 5) {
    tips.push({
      icon: TrendingUp,
      title: 'Show live stats',
      desc: 'Display follower count, orders, or rating to build trust at a glance.',
      tier: 'NITRO_SILVER',
    });
  }
  if (widgetCount >= 6 && businessType === 'RESTAURANT') {
    tips.push({
      icon: Lightbulb,
      title: 'Pro tip for restaurants',
      desc: 'Put your best-looking food photo in the hero header — it\'s the #1 driver of menu orders.',
      tier: null,
    });
  }
  if (widgetCount >= 6 && businessType === 'HOTEL') {
    tips.push({
      icon: Lightbulb,
      title: 'Pro tip for hotels',
      desc: 'Use the showcase gallery before the product grid — guests browse rooms visually first.',
      tier: null,
    });
  }
  return tips.slice(0, 3);
}

// The ring and the word beside it say the same thing; the word is the status.
function getScoreTone(score) {
  if (score >= 80) return 'go';
  if (score >= 50) return 'hold';
  return 'stop';
}

function getScoreLabel(score) {
  if (score >= 80) return 'Excellent';
  if (score >= 60) return 'Good';
  if (score >= 40) return 'Needs work';
  if (score >= 20) return 'Getting started';
  return 'Empty';
}

// 'NITRO_BRONZE' → 'Bronze'
const tierWord = (tier) => {
  const text = String(tier || '').replace('NITRO_', '').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export default function StorefrontHealthScore({ draft, businessType }) {
  const tiles = draft?.layoutJson?.tiles || [];
  const totalWeight = SCORING_RULES.reduce((sum, r) => sum + r.weight, 0);
  const passedWeight = SCORING_RULES.reduce((sum, r) => sum + (r.check(tiles) ? r.weight : 0), 0);
  const score = Math.round((passedWeight / totalWeight) * 100);
  const tone = getScoreTone(score);
  const failedRules = SCORING_RULES.filter(r => !r.check(tiles));
  const enhancementTips = getEnhancementTips(tiles, businessType);

  // Circular progress SVG
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (score / 100) * circumference;

  return (
    <Card className="p-4 space-y-5">
      {/* Score Header */}
      <div className="flex items-center gap-4">
        <div className="relative flex-shrink-0" style={{ width: 76, height: 76 }} role="img" aria-label={`Score ${score} of 100`}>
          <svg width="76" height="76" className="transform -rotate-90" aria-hidden>
            <circle cx="38" cy="38" r={radius} fill="none"
              stroke="var(--line)" strokeWidth="4" />
            <circle cx="38" cy="38" r={radius} fill="none"
              stroke={`var(--${tone})`} strokeWidth="4" strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset} />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center flex-col" aria-hidden>
            <span className="i-num" style={{ font: '600 20px/1.1 var(--font)', color: 'var(--text)' }}>{score}</span>
            <span className="i-small" style={{ lineHeight: 1.2 }}>of 100</span>
          </div>
        </div>
        <div className="flex-1 min-w-0 grid gap-1.5 justify-items-start">
          <h3 className="i-h3">Storefront score</h3>
          <Tag tone={tone}>{getScoreLabel(score)}</Tag>
          <p className="i-small" style={{ margin: 0 }}>
            {tiles.length} widget{tiles.length !== 1 ? 's' : ''} · <span className="i-num">{SCORING_RULES.length - failedRules.length}/{SCORING_RULES.length}</span> checks passed
          </p>
        </div>
      </div>

      {/* Checklist */}
      <ul className="grid gap-2" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
        {SCORING_RULES.map(rule => {
          const passed = rule.check(tiles);
          return (
            <li key={rule.id} className="flex items-start gap-2" style={{ font: '400 13px/1.4 var(--font)' }}>
              {passed
                ? <Check size={16} strokeWidth={1.75} className="flex-shrink-0" style={{ color: 'var(--go)' }} aria-label="Done" />
                : <X size={16} strokeWidth={1.75} className="flex-shrink-0" style={{ color: 'var(--text-3)' }} aria-label="Not yet" />}
              <span style={{ color: passed ? 'var(--text-2)' : 'var(--text-3)' }}>
                {rule.label}
              </span>
              <span className="i-num ml-auto flex-shrink-0" style={{ color: 'var(--text-3)' }}>
                {rule.weight} pts
              </span>
            </li>
          );
        })}
      </ul>

      {/* Smart Suggestions */}
      {failedRules.length > 0 && (
        <div className="space-y-2">
          <p className="i-caption">Suggested actions</p>
          {failedRules.slice(0, 3).map(rule => (
            <div key={rule.id} className="flex items-start gap-2 p-3"
              style={{ background: 'var(--surface-sunk)', borderRadius: 'var(--r2)' }}>
              <AlertTriangle size={16} strokeWidth={1.75} className="flex-shrink-0" style={{ color: 'var(--text-3)', marginTop: 1 }} />
              <p style={{ margin: 0, font: '400 13px/1.45 var(--font)', color: 'var(--text-2)' }}>{rule.suggestion}</p>
            </div>
          ))}
        </div>
      )}

      {/* Enhancement Tips */}
      {enhancementTips.length > 0 && (
        <div className="space-y-2">
          <p className="i-caption">Enhancement tips</p>
          {enhancementTips.map((tip, i) => (
            <div key={i} className="flex items-start gap-2 p-3"
              style={{ border: '1px solid var(--line)', borderRadius: 'var(--r2)' }}>
              <tip.icon size={16} strokeWidth={1.75} className="flex-shrink-0" style={{ color: 'var(--text-3)', marginTop: 1 }} />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p style={{ margin: 0, font: '500 13px/1.4 var(--font)', color: 'var(--text)' }}>{tip.title}</p>
                  {tip.tier && <Tag>{tierWord(tip.tier)}</Tag>}
                </div>
                <p className="i-small" style={{ margin: '2px 0 0' }}>{tip.desc}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/**
 * The picture and the colour of a subject, so it is known before it is read.
 *
 * One subject has one colour on every page: money is green, people violet,
 * businesses and what they sell yellow, what waits coral, the system blue,
 * growth lime. The colours themselves are in styles/desk.css ([data-tone]).
 */
import {
  AlertTriangle, BarChart3, Bell, Clock, FileText, History, KeyRound, Layers, LayoutDashboard, MapPin,
  MessageSquare, Package, Palette, Percent, QrCode, Receipt, Settings, ShieldCheck, Smartphone, Star, Store,
  TrendingUp, Users, Utensils, Wallet,
} from '@/components/icons';

export const TONES = ['money', 'people', 'trade', 'wait', 'system', 'growth'];

/** By what a name says; the first that fits. @type {Array<[RegExp, any, string]>} */
const SUBJECTS = [
  [/^summary$|glance|overview/i, LayoutDashboard, 'ink'],
  [/need|waiting|alert|incident|problem|risk|dispute|attention|failed/i, AlertTriangle, 'wait'],
  [/fee|tax|discount|rate|percent|limit/i, Percent, 'money'],
  [/health|trend|chart|traffic|busiest|next|forecast|analytic|perform|growth|compare|week/i, TrendingUp, 'growth'],
  [/revenue|sales|figure|count|report|number/i, BarChart3, 'growth'],
  [/money|pay|payout|wallet|treasury|balance|cash|settle|transfer|withdraw/i, Wallet, 'money'],
  [/order|invoice|bill|receipt|refund/i, Receipt, 'trade'],
  [/access|right|role|key|session|sign|password|pin\b/i, KeyRound, 'system'],
  [/secur|kyc|verif|guard|complian|proof|identity/i, ShieldCheck, 'system'],
  [/user|people|team|staff|person|customer|member|admin|driver|guest|employee/i, Users, 'people'],
  [/notif|sound|push/i, Bell, 'wait'],
  [/chat|message|review|said|feedback|support|story|stories|word/i, MessageSquare, 'people'],
  [/star|rating|reward|point/i, Star, 'trade'],
  [/menu|kitchen|dish|recipe|food/i, Utensils, 'trade'],
  [/business|shop|store|front|branch|merchant|vertical/i, Store, 'trade'],
  [/stock|product|item|catalog|ingredient|section|category/i, Package, 'trade'],
  [/hour|time|schedule|shift|day|when|window|expir|deadline/i, Clock, 'wait'],
  [/map|place|address|zone|route|deliver|station|table|floor|forecourt/i, MapPin, 'growth'],
  [/qr|code|link|scan/i, QrCode, 'system'],
  [/colou?r|look|appearance|theme|design|layout|comfort|picture/i, Palette, 'people'],
  [/phone|device|app\b|version/i, Smartphone, 'system'],
  [/log|history|record|change|activity|past|settled/i, History, 'system'],
  [/setting|config|switch|preference|option|provider|system|server/i, Settings, 'system'],
  [/page|text|term|paper|document|note|detail/i, FileText, 'people'],
];

/** The look of one thing by its own words alone. @param {string} name @returns {{ Picture: any, tone: string }} */
export function lookOf(name) {
  const [, Picture, tone] = SUBJECTS.find(([says]) => says.test(name)) || [null, Layers, 'system'];
  return { Picture, tone };
}

/**
 * The looks of the parts of one page, in order. The first part of a subject
 * has its colour; a second one takes a colour not used yet, so two boxes are
 * never told apart by their words alone while colours are left.
 * @param {string[]} names
 * @returns {Array<{ Picture: any, tone: string }>}
 */
export function looksOf(names) {
  const own = names.map((name) => SUBJECTS.find(([says]) => says.test(name)) || [null, Layers, 'system']);
  let used = new Set();
  return own.map(([, Picture, wanted], i) => {
    if (used.size >= TONES.length) used = new Set();
    let tone = String(wanted);
    if (used.has(tone)) {
      const later = own.slice(i + 1).map((o) => o[2]);
      const left = TONES.filter((t) => !used.has(t));
      tone = left.find((t) => !later.includes(t)) || left[0] || tone;
    }
    if (tone !== 'ink') used.add(tone);
    return { Picture, tone };
  });
}

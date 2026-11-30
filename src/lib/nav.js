/**
 * NAV — the SINGLE source of truth for navigation.
 * Delete ALL_NAVIGATION_ITEMS from Layout.jsx and the parallel navItems arrays
 * in businessTypes.js.
 */

import {
  LayoutDashboard, CalendarCheck, ConciergeBell, ChefHat, BedDouble, Sparkles,
  Bus, Route, Users, Package, Wallet, Receipt, LineChart, Megaphone, Store,
  Star, Settings, Building2, MessageSquare, Bell, ClipboardList, Boxes,
  UserCog, CalendarClock, Banknote, Plane, WandSparkles, Palette,
} from 'lucide-react';

/**
 * A domain is a mode of work, not a feature list.
 * `verticals: null` means "every business type".
 */
export const DOMAINS = [
  {
    id:'today', label:'Today', icon:LayoutDashboard, verticals:null,
    groups:[
      { label:'Overview', items:[
        { to:'/',              label:'Command Center', icon:LayoutDashboard },
        // Owner-only on main (bizNotificationController.js:21); staff with
        // notifications.view once the server answers them (backend batch, C1).
        { to:'/notifications', label:'Notifications',  icon:Bell, count:'notifications', ownerOnly:true },
        { to:'/messages',      label:'Messages',       icon:MessageSquare, perm:'customers.messages' },
      ]},
      { label:'Front line', vertical:['HOTEL'], items:[
        { to:'/hotel-front-desk',   label:'Front desk',    icon:ConciergeBell, perm:['hotel.front_desk.manage', 'hotel.guests.view'] },
        { to:'/checkin',            label:'Check-in',      icon:ClipboardList, perm:'reservations.manage' },
        { to:'/hotel-housekeeping', label:'Housekeeping',  icon:Sparkles, perm:'hotel.housekeeping.manage' },
      ]},
      { label:'Front line', vertical:['RESTAURANT'], items:[
        { to:'/restaurant-kitchen', label:'Kitchen', icon:ChefHat, perm:'restaurant.kitchen.view' },
        { to:'/restaurant-tables',  label:'Floor plan',      icon:ClipboardList, perm:'restaurant.tables.manage' },
        { to:'/pos',                label:'Point of sale',   icon:Store, perm:'orders.manage' },
      ]},
      { label:'Front line', vertical:['TRANSIT'], items:[
        { to:'/transit-fleet',   label:'Fleet',     icon:Bus, perm:'transit.fleet.view' },
        { to:'/transit',         label:'Trips',     icon:Route, perm:['transit.trips.view', 'transit.trips.manage'] },
        { to:'/transit-drivers', label:'Drivers',   icon:UserCog, perm:'transit.drivers.manage' },
        { to:'/transit-manifests', label:'Manifests', icon:ClipboardList, perm:'transit.manifests.view' },
        { to:'/transit-cargo',   label:'Cargo',     icon:Package, perm:'transit.cargo.view' },
      ]},
    ],
  },
  {
    id:'bookings', label:'Bookings', icon:CalendarCheck, verticals:null,
    groups:[
      { label:'Demand', items:[
        { to:'/reservations', label:'Reservations', icon:CalendarCheck, perm:['reservations.view', 'reservations.manage', 'hotel.front_desk.manage', 'hotel.guests.view'] },
        { to:'/orders',       label:'Orders',       icon:Receipt, perm:['orders.view', 'orders.manage'] },
        { to:'/invoices',     label:'Invoices',     icon:Receipt, perm:['invoices.view', 'invoices.manage'] },
      ]},
      { label:'Inventory', items:[
        { to:'/hotel-rooms',           label:'Rooms',    icon:BedDouble, vertical:['HOTEL'], perm:'hotel.rooms.view' },
        { to:'/restaurant-inventory',  label:'Stock',    icon:Boxes, vertical:['RESTAURANT','HOTEL'], perm:'restaurant.inventory.view' },
        { to:'/retail-inventory',      label:'Products', icon:Package, perm:'retail.view' },
        { to:'/dine-in',               label:'Dine-in',  icon:ChefHat, vertical:['RESTAURANT','HOTEL'], perm:'restaurant.dinein.manage' },
      ]},
      { label:'Guests', items:[
        { to:'/guests',  label:'Guest book', icon:Users, perm:'restaurant.dinein.manage' },
        { to:'/reviews', label:'Reviews',    icon:Star, perm:['marketing.view', 'reviews.view', 'reviews.respond'] },
      ]},
    ],
  },
  {
    id:'money', label:'Money', icon:Wallet, verticals:null,
    groups:[
      { label:'Position', items:[
        { to:'/finance',           label:'Overview',  icon:Wallet, perm:'finance.view' },
        { to:'/finance/pnl',       label:'P&L',       icon:LineChart, perm:'finance.view' },
        { to:'/finance/expenses',  label:'Expenses',  icon:Receipt, perm:'finance.view' },
      ]},
      { label:'Settlement', items:[
        { to:'/finance/payouts',   label:'Payouts',   icon:Banknote, perm:'finance.view' },
        // The disputed orders: GET /api/business/orders?status=DISPUTED (businessOrderController ORDER_READ).
        { to:'/finance/disputes',  label:'Disputes',  icon:Receipt, perm:['orders.view', 'orders.manage'] },
      ]},
    ],
  },
  {
    id:'people', label:'People', icon:Users, verticals:null,
    groups:[
      { label:'Workforce', items:[
        { to:'/employees',  label:'Employees',  icon:Users, perm:'employees.view' },
        { to:'/scheduling', label:'Scheduling', icon:CalendarClock, perm:'shifts.view' },
        { to:'/payroll',    label:'Payroll',    icon:Banknote, perm:'payroll.view' },
        { to:'/time-off',   label:'Time off',   icon:Plane, perm:'shifts.view' },
      ]},
    ],
  },
  {
    id:'growth', label:'Growth', icon:Megaphone, verticals:null,
    groups:[
      { label:'Storefront', items:[
        { to:'/storefront',           label:'Editor',    icon:Store, perm:'storefront.manage' },
        { to:'/storefront/experience', label:'Experience Studio', icon:WandSparkles, perm:'storefront.manage' },
        { to:'/storefront/analytics', label:'Traffic',   icon:LineChart, perm:'storefront.manage' },
        { to:'/marketing/web-ordering', label:'Web ordering', icon:Store, perm:'marketing.view' },
      ]},
      { label:'Reach', items:[
        { to:'/marketing', label:'Campaigns', icon:Megaphone, perm:['marketing.view', 'marketing.promotions.manage', 'followers.broadcast'] },
        { to:'/analytics', label:'Analytics', icon:LineChart, perm:'analytics.view' },
        { to:'/showcase',  label:'Showcase',  icon:Star, perm:['marketing.view', 'marketing.publish', 'showcase.manage', 'storefront.manage'] },
      ]},
    ],
  },
  {
    id:'setup', label:'Setup', icon:Settings, verticals:null,
    groups:[
      { label:'Business', items:[
        { to:'/settings',           label:'Profile & brand', icon:Settings },
        { to:'/settings/appearance', label:'Appearance',     icon:Palette },
        { to:'/locations',          label:'Locations',       icon:Building2, perm:'locations.manage' },
        { to:'/groups',             label:'Business groups', icon:Building2 },
      ]},
      { label:'Platform', items:[
        { to:'/settings/stays',     label:'Stays & check-in', icon:BedDouble, vertical:['HOTEL'], perm:'settings.manage' },
        { to:'/settings/messaging', label:'Messaging',  icon:MessageSquare, perm:'settings.manage' },
        { to:'/settings/developer', label:'Developer',  icon:Settings, perm:'settings.manage' },
        { to:'/kyb',                label:'Verification', icon:ClipboardList, ownerOnly:true },
      ]},
    ],
  },
];

/** Single gating function. Layout must not re-derive vertical booleans. */
export function resolveNav({ businessType, hasPermission, isOwner, isAdminView = false, counts = {} }) {
  // Nav visibility mirrors the backend contract: `perm` is the exact key
  // requirePermission() enforces on that surface; `ownerOnly` marks surfaces
  // the backend scopes by business ownership. Hiding nav is UX only — the
  // server enforces either way.
  // An admin looking in sees every page the business has: the ones the
  // server would refuse them stay listed and are switched off, with the
  // reason, by the desk (src/lib/adminContract.js). Hiding them would
  // pretend the business has no such page.
  const allow = n =>
    (!n.vertical || n.vertical.includes(businessType)) &&
    (n.ownerOnly ? (isOwner || isAdminView) : true) &&
    (!n.perm || isOwner || isAdminView || hasPermission(n.perm));

  return DOMAINS
    .filter(allow)
    .map(d => ({
      ...d,
      groups: d.groups
        .filter(allow)
        .map(g => ({ ...g, items: g.items.filter(allow)
                       .map(i => ({ ...i, badge: i.count ? counts[i.count] : undefined })) }))
        .filter(g => g.items.length),
    }))
    .filter(d => d.groups.length);
}

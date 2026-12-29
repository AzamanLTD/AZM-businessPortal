/**
 * Jump: Ctrl K (or the search button), type a page or task, go.
 *
 * It lists exactly the pages this person's menu lists, by the same rules, so
 * it can never offer a page they may not open. A page they are refused stays
 * in the list, switched off, as it does in the menu.
 */
import { useNavigate } from 'react-router-dom';
import { Command } from 'cmdk';
import { Moon, Palette, Search, Sun, X } from '@/components/icons';

import { useCommandPalette } from '@/lib/command';
import { useTheme } from '@/lib/theme';
import { useRef } from 'react';
import * as Modal from '@radix-ui/react-dialog';

const tasks = {
  '/retail-inventory': ['stock count', 'purchase orders', 'stock history', 'suppliers', 'low stock', 'receive delivery', 'stock movements'],
  '/restaurant-kitchen': ['kitchen tickets', 'meal prep', 'ready to serve'],
  '/restaurant-tables': ['table layout', 'dining room'],
  '/table-bookings': ['table bookings', 'book a table', 'reservations'],
  '/restaurant-table-codes': ['table QR codes'],
  '/dine-in': ['table bill', 'open a tab', 'dine in', 'counter and tabs', 'take a table order'],
  '/restaurant-inventory': ['ingredients', 'kitchen stock'],
  '/hotel-front-desk': ['check in a guest', 'walk in', 'move room', 'check out', 'arrivals', 'departures', 'room rack', 'change room'],
  '/hotel-event-entry': ['event attendance', 'scan guest pass', 'door count', 'check in guest', 'RSVP'],
  '/hotel-housekeeping': ['clean a room', 'room cleaning'],
  '/hotel-rooms': ['room rates', 'room types'],
  '/fuel-board': ['petrol price', 'diesel price', 'fuel finished', 'price per litre', 'gas price'],
  '/transit-counter': ['sell a ticket', 'reprint a ticket', 'bus seats', 'cash sale'],
  '/transit-manifests': ['passenger list', 'boarding', 'board passengers', 'board by ticket', 'board by ID'],
  '/transit': ['bus departures', 'routes', 'assign a driver'],
  '/transit-cargo': ['parcels', 'parcel tracking'],
  '/transit-fleet': ['vehicle maintenance', 'repair journal', 'service history'],
  '/team-chat': ['message a colleague', 'staff chat'],
  '/scheduling': ['shift swaps', 'rota', 'find cover'],
  '/employees': ['staff roles', 'permissions', 'hire'],
  '/time-off': ['leave requests', 'holiday requests'],
  '/settings': ['business logo', 'cover photo', 'brand kit', 'brand colors'],
  '/settings/devices': ['pair a phone', 'barcode scanner'],
  '/onboarding': ['getting started', 'setup checklist'],
  '/marketing': ['discount codes', 'promotions', 'stories', 'ads'],
  '/order-report': ['compare sales', 'orders by date'],
  '/storefront': ['edit store page', 'brand colours', 'shop design'],
  '/messages': ['customer inbox', 'customer enquiries'],
};

function taskNames(to, type) {
  if (to === '/' && type === 'FUEL') return ['station details', 'station directions', 'station phone'];
  if (to === '/reservations') return type === 'HOTEL' ? ['room bookings', 'stay requests'] : [];
  if (to === '/locations') return type === 'FUEL'
    ? ['station hours', 'station map pin', 'fuel station address', 'opening hours']
    : ['opening hours', 'branch address', 'map pin'];
  if (to === '/pos') return type === 'RESTAURANT' ? ['takeaway till', 'cash sale'] : type === 'RETAIL' ? ['cash register', 'till', 'checkout'] : [];
  if (to === '/products') return type === 'RESTAURANT'
    ? ['menu prices', 'dish photos'] : ['product photos', 'change price'];
  return tasks[to] || [];
}


/**
 * @param {object} props
 * @param {Array<object>} props.nav   the menu, already cut to what this person may see
 * @param {(to: string) => (string|null)} [props.refusal]  why a listed page cannot be opened, or null
 * @param {string} [props.businessType]
 * @param {string} [props.appearanceTo]
 */
export function Jump({ nav, refusal, businessType, appearanceTo = '/settings/appearance' }) {
  const opener = useRef(null);
  const palette = useCommandPalette();
  const navigate = useNavigate();
  const { theme, toggle } = useTheme();
  const open = !!palette?.isOpen;
  const close = () => palette?.setOpen(false);
  const go = (to) => { close(); navigate(to); };

  return (
    <Modal.Root open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <Modal.Portal>
        <Modal.Overlay className="az-scrim" />
        <Modal.Content className="az-jump-panel" aria-describedby={undefined}
          onOpenAutoFocus={() => { opener.current = document.activeElement; }}
          onCloseAutoFocus={(event) => {
            if (opener.current?.isConnected) {
              event.preventDefault();
              opener.current.focus({ preventScroll: true });
            }
          }}>
          <Modal.Title className="az-jump-panel__title">Jump to a page</Modal.Title>
          <Command label="Find a page or task" loop>
            <div className="az-jump-panel__ask">
              <Search size={17} />
              <Command.Input placeholder="Find a page or task" />
              <Modal.Close className="az-icon-btn" aria-label="Close search"><X size={18} /></Modal.Close>
            </div>
            <Command.List>
              <Command.Empty>No matching tools. Try a shorter phrase or a page name.</Command.Empty>
              {nav.map((domain) => (
                <Command.Group key={domain.id} heading={domain.label}>
                  {domain.groups.flatMap((group) => group.items).map((item) => {
                    const off = !!(refusal && refusal(item.to));
                    return (
                      <Command.Item
                        key={item.to}
                        value={`${item.label} ${domain.label} ${item.to}`}
                        keywords={off ? [] : taskNames(item.to, businessType)}
                        disabled={off}
                        onSelect={() => go(item.to)}
                      >
                        <span className="az-jump-panel__icon"><item.icon size={15} /></span>
                        {item.label}
                        {off && <span className="az-jump-panel__note">Not available to you here</span>}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              ))}
              <Command.Group heading="Look">
                <Command.Item value="appearance look theme colour color" onSelect={() => go(appearanceTo)}>
                  <span className="az-jump-panel__icon"><Palette size={15} /></span>
                  Appearance
                </Command.Item>
                <Command.Item value="dark light mode" onSelect={() => { close(); toggle(); }}>
                  <span className="az-jump-panel__icon">{theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}</span>
                  {theme === 'dark' ? 'Switch to light' : 'Switch to dark'}
                </Command.Item>
              </Command.Group>
            </Command.List>
          </Command>
        </Modal.Content>
      </Modal.Portal>
    </Modal.Root>
  );
}

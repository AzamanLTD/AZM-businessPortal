/**
 * Jump: Ctrl K (or the search button), type a page's name, go.
 *
 * It lists exactly the pages this person's menu lists, by the same rules, so
 * it can never offer a page they may not open. A page they are refused stays
 * in the list, switched off, as it does in the menu.
 */
import { useNavigate } from 'react-router-dom';
import { Command } from 'cmdk';
import { Moon, Palette, Search, Sun } from '@/components/icons';

import { useCommandPalette } from '@/lib/command';
import { useTheme } from '@/lib/theme';
import { AnimatePresence, m } from './motion';

/**
 * @param {object} props
 * @param {Array<object>} props.nav   the menu, already cut to what this person may see
 * @param {(to: string) => (string|null)} [props.refusal]  why a listed page cannot be opened, or null
 * @param {string} [props.appearanceTo]
 */
export function Jump({ nav, refusal, appearanceTo = '/settings/appearance' }) {
  const palette = useCommandPalette();
  const navigate = useNavigate();
  const { theme, toggle } = useTheme();
  const open = !!palette?.isOpen;
  const close = () => palette?.setOpen(false);
  const go = (to) => { close(); navigate(to); };

  return (
    <AnimatePresence>
      {open && (
        <>
          <m.div
            key="scrim"
            className="az-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={close}
          />
          <m.div
            key="panel"
            className="az-jump-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Jump to a page"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <Command label="Jump to a page" loop onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
              <div className="az-jump-panel__ask">
                <Search size={17} />
                <Command.Input autoFocus placeholder="Where to? Type a page's name…" />
                <kbd className="i-kbd">Esc</kbd>
              </div>
              <Command.List>
                <Command.Empty>No page by that name.</Command.Empty>
                {nav.map((domain) => (
                  <Command.Group key={domain.id} heading={domain.label}>
                    {domain.groups.flatMap((group) => group.items).map((item) => {
                      const off = !!(refusal && refusal(item.to));
                      return (
                        <Command.Item
                          key={item.to}
                          value={`${item.label} ${domain.label} ${item.to}`}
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
          </m.div>
        </>
      )}
    </AnimatePresence>
  );
}

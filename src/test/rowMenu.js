/** What stands behind the dots of a row, for the page tests. */
import { fireEvent, screen, within } from '@testing-library/react';

/** Opens the dots of a row and gives its menu. @param {string|RegExp} of  whose row, or a pattern for the whole name of the dots  @param {number} [at]  which one, where two carry the name */
export async function openMenu(of, at = 0) {
  fireEvent.click((await screen.findAllByRole('button', { name: of instanceof RegExp ? of : `More for ${of}` }))[at]);
  return screen.findByRole('menu');
}

/** Presses one thing behind the dots of a row. */
export async function pressInMenu(of, item, at = 0) {
  fireEvent.click(within(await openMenu(of, at)).getByRole('menuitem', { name: item }));
}

/** Everything behind the dots of every row on the page: [whose row, its things]. Each menu is closed again. */
export async function everyMenu() {
  const dots = await screen.findAllByRole('button', { name: /^More for / });
  const all = [];
  for (const button of dots) {
    fireEvent.click(button);
    const menu = screen.getByRole('menu');
    all.push([button.getAttribute('aria-label').replace('More for ', ''), within(menu).getAllByRole('menuitem').map((i) => i.querySelector('.rw-item__words').firstChild.textContent)]);
    fireEvent.keyDown(menu, { key: 'Escape' });
  }
  return all;
}

// Run through the backend's test-support/studio-client.cjs on a fresh lab.
import { expect, it, vi } from 'vitest';
import { storefrontApi } from '@/services/storefrontApi';

const shop = 'publishing-lab';
const welcome = { version: 1, template: 'curtain', palette: 'logo', motion: 'reveal' };
const studio = storefrontApi.at(shop);
const hero = layout => layout.tiles.find(tile => tile.widgetType === 'hero_header').props.subtitle;
function save(draft, text) {
  const { schemaVersion, gridColumns, tiles } = draft.layoutJson;
  return studio.saveDraft({
    schemaVersion, gridColumns,
    tiles: tiles.map(tile => tile.widgetType === 'hero_header'
      ? { ...tile, props: { ...tile.props, subtitle: text } } : tile),
  }, draft.themeId, draft.updatedAt);
}

it.skipIf(process.env.PUBLISHING_LAB !== '1')('keeps a competing edit and a restored revision private until an authorised publish', async () => {
  const send = globalThis.fetch;
  let actor = 1;
  vi.stubGlobal('fetch', (url, options) => {
    if (new URL(url).origin !== 'http://127.0.0.1:53124') throw new Error('Local publishing server only');
    const headers = new Headers(options.headers);
    if (actor) headers.set('x-lab-user', String(actor));
    return send(url, { ...options, headers, redirect: 'error' });
  });
  const visible = async text => {
    const previous = actor;
    try {
      for (actor of [null, 3]) expect(hero((await storefrontApi.getPublishedLayout(shop)).layout)).toBe(text);
    } finally { actor = previous; }
  };
  try {
    if (process.env.STUDIO_STEP === 'after-phone') {
      await visible('Afternoon collection');
      const ownerView = await studio.getExperience();
      expect(ownerView.blueprint.welcome).toEqual(welcome);
      expect(ownerView.blueprint.welcomePlacement).toBe('left');
      expect(ownerView.blueprint.styling).toMatchObject({ price: 'tag', photo: 'soft' });
      expect(ownerView.blueprint.presentation).toMatchObject({ template: 'lookbook', heading: 'Morning edit' });
      actor = 2;
      const managerView = await studio.getExperience();
      expect(managerView.draftUpdatedAt).toBe(ownerView.draftUpdatedAt);
      const changed = structuredClone(managerView.blueprint);
      // A legacy editor knows nothing of the optional branded entrance.
      delete changed.welcome;
      delete changed.welcomePlacement;
      changed.navigation.showProgress = !changed.navigation.showProgress;
      const confirmed = await studio.saveExperience(changed, managerView.draftUpdatedAt);
      expect(confirmed.draftUpdatedAt).not.toBe(ownerView.draftUpdatedAt);
      actor = 1;
      await expect(studio.saveExperience(ownerView.blueprint, ownerView.draftUpdatedAt))
        .rejects.toMatchObject({ statusCode: 409 });
      const latest = await studio.getExperience();
      expect(latest.blueprint.navigation.showProgress).toBe(changed.navigation.showProgress);
      expect(latest.draftUpdatedAt).toBe(confirmed.draftUpdatedAt);
      expect(latest.blueprint.welcome).toEqual(welcome);
      expect(latest.blueprint.welcomePlacement).toBe('left');
      await visible('Afternoon collection');
      expect((await studio.getHistory()).map(v => v.publishedBy)).toEqual([1, 1, 2, 1]);
      return;
    }
    const owner = await studio.getDraft();
    expect(owner.businessProfileId).toBe(shop);
    // Both people can edit this shop. An old editor must still stop when
    // the second person signs in, before the server would accept their write.
    localStorage.setItem('biz_user', JSON.stringify({ id: 1 }));
    const originalEditor = storefrontApi.at(shop);
    localStorage.setItem('biz_user', JSON.stringify({ id: 2 }));
    actor = 2;
    await expect(originalEditor.saveDraft(owner.layoutJson, owner.themeId, owner.updatedAt))
      .rejects.toThrow(/signed-in person changed/);
    const freshEditor = storefrontApi.at(shop);
    expect((await freshEditor.getDraft()).updatedAt).toBe(owner.updatedAt);
    localStorage.removeItem('biz_user');
    const initial = await studio.getExperience();
    const presentation = {
      version: 1, template: 'lookbook', heading: 'Morning edit', palette: 'forest',
      density: 'airy', media: 'portrait', selection: [], showDescription: true,
    };
    const styling = { version: 1, price: 'tag', heading: 'editorial', label: 'numbered', photo: 'soft' };
    const designed = await studio.saveExperience({ ...initial.blueprint, presentation, styling, welcome, welcomePlacement: 'left' }, initial.draftUpdatedAt);
    expect(designed.blueprint.welcome).toEqual(welcome);
    expect(designed.blueprint.welcomePlacement).toBe('left');
    expect(designed.blueprint.presentation).toEqual(presentation);
    expect(designed.blueprint.styling).toEqual(styling);
    const first = await save(await studio.getDraft(), 'Morning collection');
    actor = 1;
    await expect(save(owner, 'Overwritten')).rejects.toMatchObject({ statusCode: 409 });
    await expect(studio.publish(owner.updatedAt)).rejects.toMatchObject({ statusCode: 409 });
    actor = null;
    await expect(storefrontApi.getPublishedLayout(shop)).rejects.toMatchObject({ statusCode: 404 });
    actor = 1;
    await studio.publish(first.updatedAt);
    await visible('Morning collection');
    const [original] = await studio.getHistory();
    const copy = await studio.getDraft();
    actor = 2;
    const second = await save(copy, 'Evening collection');
    await visible('Morning collection');
    await expect(studio.revertToVersion(original.id, copy.updatedAt)).rejects.toMatchObject({ statusCode: 409 });
    await studio.publish(second.updatedAt);
    await visible('Evening collection');
    actor = 4;
    await expect(studio.getDraft()).rejects.toMatchObject({ statusCode: 403 });
    const otherStudio = storefrontApi.at('other-lab');
    const other = await otherStudio.getDraft();
    await expect(otherStudio.revertToVersion(original.id, other.updatedAt)).rejects.toMatchObject({ statusCode: 400 });
    actor = 5;
    await expect(studio.publish(second.updatedAt)).rejects.toMatchObject({ statusCode: 403 });
    actor = 1;
    const restored = await studio.revertToVersion(original.id, (await studio.getDraft()).updatedAt);
    expect(hero(restored.layoutJson)).toBe('Morning collection');
    await visible('Evening collection');
    await studio.publish(restored.updatedAt);
    await visible('Morning collection');
    expect((await studio.getHistory()).map(v => v.publishedBy)).toEqual([1, 2, 1]);
  } finally {
    localStorage.removeItem('biz_user');
    vi.unstubAllGlobals();
  }
}, 60000);

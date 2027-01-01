// Exercise the real React frame and compiled Flutter renderer without an HTTP
// server, login, live products or external traffic. The Flutter build is local.
import { verifyStudio } from './verify-build.mjs';
import { resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

// Use the output of dart run tool/build_studio_preview.dart, never build/web.
const web = resolve(process.argv[2] || 'studio-flutter');
verifyStudio(web);
const host = 'http://127.0.0.1:5173';
const entry = resolve('studio-fixture.jsx');
const source = [
  "import {createRoot} from 'react-dom/client';",
  "import StudioCanvas from '@/components/storefront/layouts/StudioCanvas';",
  "import {newPresentation,productItems} from '@/lib/storefrontPresentation';",
  "import {newComponents} from '@/lib/storefrontComponents';",
  "const root=createRoot(document.querySelector('#root'));",
  "const products=[{id:'one', name:'Coffee', priceGhs:'24.00'}];",
  "window.update=(category,custom)=>{",
  "const draft={category, products, items:productItems(products,[]),",
  "business:{businessName:'Market',brandAccentColor:'#2468bc'},",
  "presentation:newPresentation(category==='RETAIL'?'catalogue':'counter'),",
  "sections:custom?{version:1,flow:'rail',price:'below',paper:null,accent:null,",
  "forms:{corners:category==='RETAIL'?'square':'soft'},",
  "blocks:['banner','categories','products'].map(kind=>({kind,id:kind}))}:undefined,",
  "branchLabel:custom?'Osu East':undefined,",
  "components:custom?{...newComponents(category),header:'split'}:undefined};",
  "root.render(<StudioCanvas key={category} draft={draft}><span>Editor preview</span></StudioCanvas>);",
  "};",
  "window.painted=[];",
  "window.addEventListener('message',event=>{",
  "if(typeof event.data!=='string'||!event.data.startsWith('{'))return;",
  "const m=JSON.parse(event.data);",
  "if(m.type==='azaman.studio.painted')window.painted.push(m.revision);",
  "});",
  "window.update('RETAIL',false);",
].join('\n');
const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  resolve: { alias: { '@': resolve('src') } },
  plugins: [react(), {
    name: 'studio-fixture',
    resolveId: id => id === entry ? id : null,
    load: id => id === entry ? source : null,
  }],
  build: {
    write: false,
    minify: false,
    rollupOptions: { input: entry, output: { inlineDynamicImports: true } },
  },
});
const script = result.output.find(output => output.isEntry).code;
const browser = await chromium.launch({
  channel: process.env.STUDIO_BROWSER || 'chrome',
});
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  let buildKind = 'ordinary';
  let childNavigations = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== host) return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html',
      body: '<div id="root"></div><script type="module" src="/fixture.js"></script>',
    });
    if (url.pathname === '/fixture.js') {
      return route.fulfill({ contentType: 'text/javascript', body: script });
    }
    if (!url.pathname.startsWith('/studio-flutter/')) return route.abort();
    if (route.request().isNavigationRequest()) childNavigations++;
    if (buildKind !== 'current' && url.pathname === '/studio-flutter/index.html') {
      const tag = buildKind === 'older' ? '<meta name="azaman-studio-canvas" content="1">' : '';
      return route.fulfill({
        contentType: 'text/html',
        body: tag + '<base href="/studio-flutter/"><script src="flutter_bootstrap.js"></script>',
      });
    }
    if (buildKind === 'older' && url.pathname === '/studio-flutter/flutter_bootstrap.js') {
      return route.fulfill({
        contentType: 'text/javascript',
        body: `parent.postMessage(JSON.stringify({
          type:'azaman.studio.ready', session:location.hash.slice(1), canvas:'azaman-studio-preview-v1'
        }), location.origin);`,
      });
    }
    const path = resolve(web, decodeURIComponent(url.pathname.slice('/studio-flutter/'.length)));
    if (!path.startsWith(web + sep)) return route.abort();
    return route.fulfill({ path }).catch(() => route.abort());
  });

  await page.goto(host);
  await page.getByText('Try app preview').click();
  await expect(page.getByRole('status')).toContainText('App preview unavailable');
  await expect(page.getByText('Editor preview', { exact: true })).toBeVisible();
  expect(childNavigations).toBe(0);
  console.log('The unmarked Flutter build stayed closed.');
  buildKind = 'older';
  await page.evaluate(() => window.update('RETAIL', true));
  await page.getByText('Retry app preview').click();
  await expect(page.getByRole('status')).toContainText('App preview unavailable');
  await expect(page.getByText('Editor preview', { exact: true })).toBeVisible();
  await expect(page.getByTitle('Flutter storefront preview')).toHaveCount(0);
  expect(childNavigations).toBe(1);
  console.log('The older marked build without branch support returned to the editor.');
  buildKind = 'current';
  for (const category of ['RETAIL', 'FOOD_BEVERAGE']) {
    await page.evaluate(c => { window.painted = []; window.update(c, false); }, category);
    const action = category === 'RETAIL' ? 'Retry app preview' : 'Try app preview';
    await page.getByText(action).click();
    await expect(page.getByLabel('Zoom in')).toBeVisible({ timeout: 25000 });
    const viewport = page.getByRole('region', { name: 'Storefront preview window' });
    const centre = scale => viewport.evaluate((box, zoom) => [
      (box.scrollLeft + box.clientWidth / 2) / zoom,
      (box.scrollTop + box.clientHeight / 2) / zoom,
    ], scale);
    await viewport.evaluate(box => {
      box.style.width = '320px';
      box.scrollLeft = 40;
      box.scrollTop = 150;
    });
    const before = await centre(1);
    await page.getByLabel('Zoom in').click();
    await expect(page.getByLabel('Reset zoom')).toHaveText('125%');
    const after = await centre(1.25);
    for (const i of [0, 1]) expect(Math.abs(after[i] - before[i])).toBeLessThanOrEqual(1);
    await page.evaluate(c => window.update(c, true), category);
    await page.waitForFunction(() => window.painted.includes(2), null, { timeout: 10000 });
    await expect(page.getByTitle('Flutter storefront preview')).toBeVisible();
    await page.getByLabel('Reset zoom').click();
    await expect(page.getByLabel('Reset zoom')).toHaveText('100%');
    const reset = await centre(1);
    for (const i of [0, 1]) expect(Math.abs(reset[i] - before[i])).toBeLessThanOrEqual(1);
    await page.getByText('Use editor preview').click();
    await expect(page.getByText('Editor preview', { exact: true })).toBeVisible();
    console.log(category + ' painted both drafts, zoomed and returned to the editor.');
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}

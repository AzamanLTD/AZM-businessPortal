// Verify the emitted files, not just the source template. Read nothing from
// the network and never execute a script from the build directory.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const contact = 'Contact: mailto:pyprophunt@gmail.com\nExpires: 2027-11-30T00:00:00Z\n';

function read(root, path) {
  let file = root;
  // Windows accepts mismatched filename case that a Linux host will reject.
  for (const part of path.split('/')) {
    if (!part || part === '.' || part === '..' || !readdirSync(file).includes(part)) {
      throw new Error(`Missing file or incorrect case: ${path}`);
    }
    file = join(file, part);
    if (lstatSync(file).isSymbolicLink()) throw new Error(`Unexpected symlink: ${path}`);
  }
  if (!lstatSync(file).isFile()) throw new Error(`Expected file: ${path}`);
  const source = readFileSync(file, 'utf8');
  if (!source.trim()) throw new Error(`Empty file: ${path}`);
  return source;
}

// Both generators use ordinary HTML tags with quoted attributes. Ignore
// commented-out tags and inline script bodies when locating entry points.
function* tags(html) {
  const markup = html.replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1');
  for (const [, name, attrs] of markup.matchAll(/<(script|link|base|meta)\b([^>]*)>/gi)) {
    const values = Object.create(null);
    for (const [, key, double, single, bare] of attrs.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      values[key.toLowerCase()] = double ?? single ?? bare;
    }
    yield [name.toLowerCase(), values];
  }
}

function asset(root, url, style = false) {
  const path = (url ?? '').split(/[?#]/)[0];
  if (!/^[a-zA-Z0-9_./-]+$/.test(path) || !(style ? /\.css$/ : /\.m?js$/).test(path)) {
    throw new Error(`Unexpected local asset path: ${path}`);
  }
  const source = read(root, path);
  if (source.trimStart().startsWith('<')) throw new Error(`HTML served as an asset: ${path}`);
  return source;
}

export function verifyPortal(root) {
  const scripts = new Set();
  let entry = false;
  let stylesheet = false;
  for (const [tag, attrs] of tags(read(root, 'index.html'))) {
    if (tag === 'script' && attrs.src !== undefined) {
      // Relative paths break on a hard refresh at a nested route.
      if (!attrs.src.startsWith('/')) throw new Error('Expected a root-relative portal script');
      asset(root, attrs.src.slice(1));
      scripts.add(attrs.src.split(/[?#]/)[0]);
      if (attrs.type === 'module' && attrs.src.startsWith('/assets/')) entry = true;
    }
    if (tag !== 'link') continue;
    const rel = (attrs.rel ?? '').toLowerCase().split(/\s+/);
    const style = rel.includes('stylesheet');
    if (!style && !rel.includes('modulepreload')) continue;
    if (!attrs.href?.startsWith('/')) throw new Error('Expected a root-relative portal link');
    asset(root, attrs.href.slice(1), style);
    if (style) stylesheet = true;
  }
  if (!entry || !stylesheet || !scripts.has('/theme-first.js') || !scripts.has('/load-recovery.js')) {
    throw new Error('Portal entry, styles, theme or recovery script missing from index.html');
  }
  if (read(root, '.well-known/security.txt').replaceAll('\r\n', '\n') !== contact) {
    throw new Error('Unexpected reporting channel or expiry in security.txt');
  }
  if (readdirSync(root).some(name => name.toLowerCase() === 'studio-flutter')) {
    throw new Error('The local Studio renderer must stay outside the production build');
  }
}

export function verifyStudio(root) {
  const markup = [...tags(read(root, 'index.html'))];
  const markers = markup.filter(([tag, attrs]) => tag === 'meta' && attrs.name === 'azaman-studio-canvas');
  const base = markup.find(([tag]) => tag === 'base');
  const scripts = markup.filter(([tag, attrs]) => tag === 'script' && attrs.src !== undefined);
  if (markers.length !== 1 || markers[0][1].content !== '1' || base?.[1].href !== '/studio-flutter/' ||
      !scripts.some(([, attrs]) => attrs.src === 'flutter_bootstrap.js')) {
    throw new Error('Expected the dedicated Studio preview entry');
  }
  for (const [, attrs] of scripts) asset(root, attrs.src);
  if (!asset(root, 'main.dart.js').includes('azaman-studio-preview-v1')) {
    throw new Error('Expected the dedicated Studio preview renderer');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyPortal(resolve('dist'));
  if (readdirSync('.').includes('studio-flutter')) verifyStudio(resolve('studio-flutter'));
  console.log('Verified the compiled portal entry, linked assets and security contact.');
}

// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { verifyPortal, verifyStudio } from '../scripts/verify-build.mjs';

const shell = `<!doctype html>
<script src="/theme-first.js"></script>
<script crossorigin type="module" src="/assets/index-aZ_90.js?v=1"></script>
<link href='/assets/preload.js#build' rel='modulepreload'>
<link rel="stylesheet" crossorigin href="/assets/index.css">
<script src="/load-recovery.js"></script>`;
const contact = 'Contact: mailto:pyprophunt@gmail.com\nExpires: 2027-11-30T00:00:00Z\n';
const canvas = `<head><base href="/studio-flutter/">
<meta name="azaman-studio-canvas" content="1"></head>
<script src="flutter_bootstrap.js" async></script>`;

let root;
function put(name, content) {
  const file = join(root, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  root = mkdtempSync(resolve('.portal-dist-test-'));
});
afterEach(() => {
  if (dirname(root) === process.cwd() && root.startsWith(resolve('.portal-dist-test-'))) {
    rmSync(root, { recursive: true });
  }
});

describe('compiled business portal', () => {
  const files = ['theme-first.js', 'load-recovery.js', 'assets/index-aZ_90.js',
    'assets/preload.js', 'assets/index.css', '.well-known/security.txt'];
  beforeEach(() => {
    put('index.html', shell);
    for (const file of files) put(file, file.endsWith('.txt') ? contact : '/* generated */');
  });

  it('validates actual files and accepts Windows line endings for the contact', () => {
    put('.well-known/security.txt', contact.replaceAll('\n', '\r\n'));
    expect(() => verifyPortal(root)).not.toThrow();
  });

  it.each(files)('fails when %s disappears', file => {
    rmSync(join(root, file));
    expect(() => verifyPortal(root)).toThrow(/Missing file/);
  });

  it.each(files.slice(0, -1))('rejects blank files and an HTML response at %s', file => {
    put(file, '  \n');
    expect(() => verifyPortal(root)).toThrow(/Empty file/);
    put(file, '\uFEFF\n' + shell);
    expect(() => verifyPortal(root)).toThrow(/HTML served/);
  });

  it.each(['index-aZ_90.js', 'preload.js'])('checks filename case even on Windows for %s', file => {
    put('index.html', shell.replace(file, file.toUpperCase().replace('.JS', '.js')));
    expect(() => verifyPortal(root)).toThrow(/incorrect case/);
  });

  it('rejects relative scripts which would break a direct visit to a nested route', () => {
    put('index.html', shell.replace('"/assets/', '"assets/'));
    expect(() => verifyPortal(root)).toThrow(/root-relative/);
  });

  it.each(['type="module"', 'rel="stylesheet"', 'src="/theme-first.js"', 'src="/load-recovery.js"'])(
    'requires the actual tag containing %s', attr => {
      put('index.html', shell.replace(attr, '') + '<!--' + shell + '-->');
      expect(() => verifyPortal(root)).toThrow(/missing from index/);
    },
  );

  it('rejects extra reporting channels or a stale expiry', () => {
    put('.well-known/security.txt', contact + 'Contact: mailto:other@example.com\n');
    expect(() => verifyPortal(root)).toThrow(/security.txt/);
    put('.well-known/security.txt', contact.replace('2027', '2026'));
    expect(() => verifyPortal(root)).toThrow(/security.txt/);
  });

  it('keeps the optional local canvas out of production', () => {
    put('studio-flutter/index.html', canvas);
    expect(() => verifyPortal(root)).toThrow(/outside the production build/);
  });
});

describe('optional local Studio', () => {
  beforeEach(() => {
    put('index.html', canvas);
    put('flutter_bootstrap.js', 'bootstrap()');
    put('main.dart.js', 'const marker="azaman-studio-preview-v1"');
  });

  it('requires a dedicated preview and the matching compiled renderer', () => {
    expect(() => verifyStudio(root)).not.toThrow();
    put('main.dart.js', 'app()');
    expect(() => verifyStudio(root)).toThrow(/renderer/);
    put('index.html', shell);
    expect(() => verifyStudio(root)).toThrow(/preview entry/);
  });

  it.each(['flutter_bootstrap.js', 'main.dart.js'])('checks the real %s contents', file => {
    put(file, shell);
    expect(() => verifyStudio(root)).toThrow(/HTML served/);
    rmSync(join(root, file));
    expect(() => verifyStudio(root)).toThrow(/Missing file/);
  });
});

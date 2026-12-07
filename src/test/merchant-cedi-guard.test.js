// The owner's rule (7 Dec 2026): a store owner never sees USDC. Not a
// figure, not a label, not an input. Every merchant screen shows cedis
// (src/lib/cedi.js). This test reads every source file the portal ships and
// fails on text that would put "USDC" or a dollar amount in front of a
// merchant: a "USDC" in words (a label, a sentence, a hint), or a `$`
// money format ("$12.50", `$${n}`, '$' + n).
//
// Code may still NAME the currency: the server's own fields and values
// (`amountUsdc`, `currency === 'USDC'`, `byCurrency.USDC`, `{ GHS, USDC }`)
// are how the page knows what to convert. Comments are not shown to anyone
// and are left out. What is left must be justified line by line in ALLOW
// (src/test/merchantCediGuard.js).

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { ALLOW, fileFindings, findings, sourceFiles } from './merchantCediGuard';

const SRC = path.resolve(__dirname, '..');
const relOf = (file) => path.relative(SRC, file).split(path.sep).join('/');

describe('no USDC and no dollar amounts on merchant screens', () => {
  it('reads the rules right', () => {
    expect(findings("const a = o.currency === 'USDC' ? o.amountUsdc : 0;")).toEqual([]);
    expect(findings('const t = { GHS: 1, USDC: 2 }; t.USDC += 1;')).toEqual([]);
    expect(findings('// Earned in USDC\n/* "$12" */')).toEqual([]);
    expect(findings('<div>Earned in USDC</div>')).toHaveLength(1);
    expect(findings("label: 'Amount (USDC)'")).toHaveLength(1);
    expect(findings('const s = `$${n}`;')).toHaveLength(1);
    expect(findings("const s = '$' + n;")).toHaveLength(1);
    expect(findings("title: 'Only $14 today'")).toHaveLength(1);
    expect(findings("s.replace(/([A-Z])/g, ' $1')")).toEqual([]);
    expect(findings('const s = `${n} items`;')).toEqual([]);
    expect(findings('<b>${total}</b>', { jsx: true })).toHaveLength(1);
    expect(findings('const h = `<b>${total}</b>`;', { jsx: true })).toEqual([]);
  });

  it('every merchant-facing source shows cedis only', () => {
    const bad = [];
    for (const file of sourceFiles(SRC)) {
      const rel = relOf(file);
      for (const f of fileFindings(rel, fs.readFileSync(file, 'utf8'))) bad.push(`${rel}:${f.line} ${f.what}: ${f.text}`);
    }
    expect(bad).toEqual([]);
  });

  it('every allowlist entry says why and is still needed', () => {
    for (const entry of ALLOW) {
      expect(entry.why.length, entry.file).toBeGreaterThan(20);
      const file = path.join(SRC, entry.file);
      expect(fs.existsSync(file), entry.file).toBe(true);
      const hit = findings(fs.readFileSync(file, 'utf8'), { jsx: entry.file.endsWith('.jsx') })
        .some((f) => f.text.includes(entry.line));
      expect(hit, `${entry.file}: ${entry.line}`).toBe(true);
    }
  });
});

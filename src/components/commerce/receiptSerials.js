// A serial describes one unpacked unit on the receipt. It is never a
// product barcode, a size allocation or a proof of current ownership.
export const validSerial = value => typeof value === 'string' &&
  /^[\x20-\x7e]{1,64}$/.test(value) && value === value.trim();

// A tab at the end of a pasted row can mark a missing spreadsheet cell.
// Discard only space padding, never control characters or non-ASCII input.
export const trimSerial = text => /[^\x20-\x7e]/.test(text) ? text : text.trim();
export const serialLines = text => (text || '').split(/\r\n?|\n/).map(trimSerial).filter(Boolean);

export function serialProblem(serials, units) {
  if (!Number.isSafeInteger(units) || units < 1 || units > 100 || serials.length > 100) {
    return 'Serial numbers support 1 to 100 units per line.';
  }
  const seen = new Set();
  for (const [index, value] of serials.entries()) {
    if (!validSerial(value)) return 'Serial ' + (index + 1) + ' needs 1 to 64 printable ASCII characters.';
    const key = value.toUpperCase();
    if (seen.has(key)) return 'Serial ' + (index + 1) + ' repeats a number on this line.';
    seen.add(key);
  }
  if (units !== serials.length) return 'Enter one serial per unit. You have ' + serials.length + ' for ' + units + '.';
}

export function repeatsAcrossLines(lines) {
  const seen = new Set();
  for (const { receiptTrace } of lines) {
    for (const value of receiptTrace?.serialNumbers ?? []) {
      const key = value.toUpperCase();
      if (seen.has(key)) return true;
      seen.add(key);
    }
  }
  return false;
}

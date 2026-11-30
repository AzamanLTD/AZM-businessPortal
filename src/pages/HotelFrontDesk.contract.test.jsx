import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Contract guard for the public customer identity boundary.
//
// The portal knows a guest by their public AZM-ID. The walk-in route books for
// a user id (it reads `customerId`, and refuses a body without one), so the
// page finds the guest from the AZM-ID first (the check-in search) and sends
// that id with the AZM-ID. It goes through the shared request helper, which
// carries the access token and the API's address; a bare fetch to a relative
// address carried neither.
describe('HotelFrontDesk walk-in customer identity contract', () => {
  it('books for the guest id found from the public Azaman customer identifier', async () => {
    const source = await readFile(join(process.cwd(), 'src/pages/HotelFrontDesk.jsx'), 'utf8');
    expect(source).toContain('checkInApi.searchByAzamanId(azamanId.trim())');
    expect(source).toContain('customerId: guest.id, customerAzamanId: guest.azamanId');
    expect(source).toContain('hotelOpsApi.walkIn(');
    expect(source).toContain('hotelOpsApi.moveRoom(');
    expect(source).not.toMatch(/\bfetch\(/);
    expect(source).not.toContain('guestName: walkInForm.guestName');
  });
});

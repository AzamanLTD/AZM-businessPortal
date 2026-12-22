// Run explicitly with VITE_API_URL=http://127.0.0.1:53118, STAY_LAB=1 and
// STAY_STEP=assign, fail or pass. See test-support/stay-loopback.md in the backend.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { employeeApi, hotelOpsApi } from '../lib/marketplaceApi';
import { assignable, readBoard, readEmployees, readRooms } from '../lib/hotelModel';
import { isSentBack, sentBackReason } from '../lib/housekeepingState';

const ORIGIN = 'http://127.0.0.1:53118';
const SUPERVISOR = 2;
const HOUSEKEEPER = 3;
const REASON = 'Hair in the shower drain';
const step = process.env.STAY_LAB === '1' ? process.env.STAY_STEP : null;

describe('a clean handed between the portal and the app', () => {
  let user;
  beforeEach(() => {
    user = SUPERVISOR;
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options) => {
      if (new URL(url).origin !== ORIGIN) throw new Error('Local stay server only');
      const headers = new Headers(options.headers);
      headers.set('x-lab-user', String(user));
      return send(url, { ...options, headers, redirect: 'error' });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const clean = async () => {
    const tasks = readBoard(await hotelOpsApi.getHousekeepingTasks()).filter((t) => t.room?.roomNumber === '204');
    expect(tasks).toHaveLength(1);
    return tasks[0];
  };

  it.runIf(step === 'assign')('creates the clean and gives it to a housekeeper', async () => {
    const room = readRooms(await hotelOpsApi.getRooms()).find((r) => r.roomNumber === '204');
    expect(room.status).toBe('CLEANING');
    await hotelOpsApi.createTask({
      roomId: room.id, taskType: 'CHECKOUT_CLEAN', priority: 2, notes: 'Guest left early',
      checklistItems: [{ task: 'Remake beds', done: false }, { task: 'Clean bathroom', done: false }],
    });
    expect((await clean()).status).toBe('PENDING');
    const team = assignable(readEmployees(await employeeApi.list()));
    const keeper = team.find((e) => e.userId === HOUSEKEEPER);
    await hotelOpsApi.assignTask((await clean()).id, keeper.id);
    expect(await clean()).toMatchObject({ status: 'IN_PROGRESS', employeeId: keeper.id, employee: { id: keeper.id } });
  });

  it.runIf(step === 'fail')('reads what the app sent, and sends the clean back', async () => {
    const task = await clean();
    expect(task).toMatchObject({
      status: 'COMPLETED',
      description: 'Guest left early · Beds and bathroom done',
      afterPhotoUrl: `${ORIGIN}/uploads/first.jpg`,
      room: { status: 'AVAILABLE' },
    });
    user = HOUSEKEEPER;
    await expect(hotelOpsApi.inspectTask(task.id, { passed: true })).rejects.toMatchObject({
      statusCode: 403, requiredPermission: 'hotel.housekeeping.inspect',
    });
    user = SUPERVISOR;
    expect((await clean()).status).toBe('COMPLETED');
    await hotelOpsApi.inspectTask(task.id, { passed: false, notes: REASON });
    const back = await clean();
    expect(isSentBack(back)).toBe(true);
    expect(sentBackReason(back)).toBe(REASON);
    expect(back.employeeId).toBe(task.employeeId);
    expect(back.room.status).toBe('CLEANING');
  });

  it.runIf(step === 'pass')('reads the second clean, and passes it', async () => {
    const task = await clean();
    expect(task).toMatchObject({ status: 'COMPLETED', afterPhotoUrl: `${ORIGIN}/uploads/second.jpg` });
    expect(task.description).toContain('Drain cleared');
    await hotelOpsApi.inspectTask(task.id, { passed: true, notes: 'Good' });
    const passed = await clean();
    expect(passed).toMatchObject({ status: 'INSPECTED', inspectionPassed: true, room: { status: 'AVAILABLE' } });
    expect(isSentBack(passed)).toBe(false);
  });
});

// Run explicitly with VITE_API_URL=http://127.0.0.1:53118, STAY_LAB=1 and
// STAY_STEP=assign, fail, pass or switch. See test-support/stay-loopback.md in the backend.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from '../lib/apiCore';
import { employeeApi, hotelOpsApi, hotelOpsApiFor } from '../lib/marketplaceApi';
import { myShiftApi } from '../lib/myShiftApi';
import { assignable, readBoard, readEmployees, readRooms } from '../lib/hotelModel';
import { isSentBack, sentBackReason } from '../lib/housekeepingState';

const ORIGIN = 'http://127.0.0.1:53118';
const SUPERVISOR = 2;
const HOUSEKEEPER = 3;
const SWITCHER = 5;
const FIRST = 'switch-first';
const SECOND = 'switch-second';
const JOBS = [FIRST, SECOND];
const REASON = 'Hair in the shower drain';
const step = process.env.STAY_LAB === '1' ? process.env.STAY_STEP : null;

describe('a clean handed between the portal and the app', () => {
  let user;
  // Assert the actual client header. Only the test identity is injected.
  let workplace;
  beforeEach(() => {
    user = SUPERVISOR;
    workplace = null;
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', (url, options) => {
      if (new URL(url).origin !== ORIGIN) throw new Error('Local stay server only');
      const headers = new Headers(options.headers);
      headers.set('x-lab-user', String(user));
      const named = headers.get('x-azaman-business');
      if (workplace && named !== workplace) throw new Error('The client named another workplace');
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
    await hotelOpsApi.inspectTask(task.id, { passed: false, notes: REASON, expectedCompletedAt: task.completedAt });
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
    await hotelOpsApi.inspectTask(task.id, { passed: true, notes: 'Good', expectedCompletedAt: task.completedAt });
    const passed = await clean();
    expect(passed).toMatchObject({ status: 'INSPECTED', inspectionPassed: true, room: { status: 'AVAILABLE' } });
    expect(isSentBack(passed)).toBe(false);
  });

  it.runIf(step === 'switch')('keeps the rooms of one person’s two jobs apart', async () => {
    user = SWITCHER;
    const at = async (place, work) => {
      workplace = place;
      try { return await work(); } finally { workplace = null; }
    };
    const room = (place) => `${place}-301`;
    const rooms = async () => readRooms(await hotelOpsApiFor(workplace).getRooms()).map((r) => [r.id, r.roomNumber, r.status]);
    // Everything a room update could touch, at both hotels.
    const books = async () => {
      const all = {};
      for (const place of JOBS) {
        all[place] = await at(place, async () => ({
          rooms: readRooms(await hotelOpsApiFor(workplace).getRooms()),
          tasks: readBoard(await hotelOpsApiFor(workplace).getHousekeepingTasks()),
        }));
      }
      return all;
    };

    // Two jobs; the shift client names each one itself.
    const { workplaces } = await request('/api/business-os/employees/my-workplaces');
    expect(workplaces.map((w) => [w.id, w.vertical, w.roleLabel])).toEqual([[FIRST, 'Stay', 'Supervisor'], [SECOND, 'Stay', 'Housekeeper']]);
    for (const businessId of JOBS) expect(await myShiftApi.worksHere({ businessId, userId: SWITCHER })).toBe(true);
    expect(await myShiftApi.worksHere({ businessId: 'stay-lab', userId: SWITCHER })).toBe(false);

    // Each job shows its own room 301, there and back. Unnamed means the first job.
    for (const place of [FIRST, SECOND, FIRST]) expect(await at(place, rooms)).toEqual([[room(place), '301', 'CLEANING']]);
    expect(await rooms()).toEqual([[room(FIRST), '301', 'CLEANING']]);

    // A clean under way at each hotel, by the same person in that hotel's job.
    const open = {};
    for (const place of JOBS) {
      open[place] = await at(place, async () => {
        const { employee } = await employeeApi.me(workplace);
        expect(employee).toMatchObject({ businessProfileId: place, userId: SWITCHER });
        await hotelOpsApiFor(workplace).createTask({
          roomId: room(place), taskType: 'CHECKOUT_CLEAN', notes: place, checklistItems: [{ task: 'Remake beds', done: false }],
        });
        const [task] = readBoard(await hotelOpsApiFor(workplace).getHousekeepingTasks());
        await hotelOpsApiFor(workplace).assignTask(task.id, employee.id);
        return { job: employee.id, task: task.id };
      });
    }
    expect(open[FIRST].job).not.toBe(open[SECOND].job);

    const before = await books();
    const taskMissing = { statusCode: 404, code: 'TASK_NOT_FOUND', message: 'Task not found.' };
    const employeeMissing = { statusCode: 404, code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' };
    for (const [here, there] of [[FIRST, SECOND], [SECOND, FIRST]]) {
      const theirs = open[there];
      const attempts = [
        ['set the room status', { statusCode: 400, message: 'Room not found.' }, () => hotelOpsApiFor(workplace).updateRoomStatus(room(there), 'MAINTENANCE')],
        ['edit the room', { statusCode: 404, message: 'Room not found.' }, () => hotelOpsApiFor(workplace).updateRoom(room(there), { roomNumber: '999' })],
        ['open a clean', { statusCode: 404, message: 'Room not found' }, () => hotelOpsApiFor(workplace).createTask({ roomId: room(there), taskType: 'CHECKOUT_CLEAN' })],
        ['assign the clean', taskMissing, () => hotelOpsApiFor(workplace).assignTask(theirs.task, open[here].job)],
        ['give an own clean to the other job', employeeMissing, () => hotelOpsApiFor(workplace).assignTask(open[here].task, theirs.job)],
        ['tick the checklist', taskMissing, () => hotelOpsApiFor(workplace).setChecklistItem(theirs.task, 0, true)],
        ['finish the clean', taskMissing, () => hotelOpsApiFor(workplace).completeTask(theirs.task, { notes: 'Done' })],
      ];
      for (const [what, refusal, attempt] of attempts) {
        await expect(at(here, attempt), `${what} of ${there} from ${here}`).rejects.toMatchObject(refusal);
      }
      expect(await books(), `No cross-hotel changes from ${here}`).toEqual(before);
    }
    // The first job's right to inspect reaches neither the other hotel's
    // clean nor the second job.
    await expect(at(FIRST, () => hotelOpsApiFor(workplace).inspectTask(open[SECOND].task, { passed: true }))).rejects.toMatchObject(taskMissing);
    const noRight = { statusCode: 403, requiredPermission: 'hotel.housekeeping.inspect' };
    for (const place of JOBS) {
      await expect(at(SECOND, () => hotelOpsApiFor(workplace).inspectTask(open[place].task, { passed: true }))).rejects.toMatchObject(noRight);
    }
    // A hotel where the person has no job gives nothing, not the first job.
    const notAllowed = { statusCode: 403, code: 'BUSINESS_NOT_ALLOWED' };
    await expect(at('stay-lab', () => hotelOpsApiFor(workplace).getRooms())).rejects.toMatchObject(notAllowed);
    await expect(at('stay-lab', () => hotelOpsApiFor(workplace).updateRoomStatus(room(FIRST), 'MAINTENANCE'))).rejects.toMatchObject(notAllowed);
    expect(await books()).toEqual(before);

    // The same work, at the hotel that owns it, changes that hotel only.
    await at(SECOND, () => hotelOpsApiFor(workplace).completeTask(open[SECOND].task, { notes: 'Done' }));
    const middle = await books();
    expect(middle[FIRST]).toEqual(before[FIRST]);
    expect(middle[SECOND].rooms[0].status).toBe('AVAILABLE');
    expect(middle[SECOND].tasks).toMatchObject([{ id: open[SECOND].task, status: 'COMPLETED' }]);
    await at(FIRST, () => hotelOpsApiFor(workplace).updateRoomStatus(room(FIRST), 'MAINTENANCE'));
    const after = await books();
    expect(after[SECOND]).toEqual(middle[SECOND]);
    expect(after[FIRST].rooms[0].status).toBe('MAINTENANCE');
  }, 60_000);
});

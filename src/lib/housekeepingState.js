/**
 * Whether an inspector sent this clean back to be done again.
 *
 * The server does not leave such a task FAILED: a failed inspection stores
 * inspectionPassed false and the inspector's inspectionNote, then reopens the
 * task as IN_PROGRESS, so the board's `failed` list is normally empty. A task
 * still FAILED counts too. Once it is done again it is COMPLETED and waits for
 * an inspector like any other, though inspectionPassed stays false until then.
 */
export const isSentBack = (task) => task?.status === 'FAILED'
  || (task?.status === 'IN_PROGRESS' && task.inspectionPassed === false);

/** The inspector's written reason, or null when none was written. */
export const sentBackReason = (task) => (isSentBack(task) && String(task.inspectionNote ?? '').trim()) || null;

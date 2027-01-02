import { Context, Telegraf } from 'telegraf';
import { db } from '../db';
import { logError, logInfo, logWarn } from '../logging';
import { refreshCatalog } from './catalogStore';
import { platformRequest } from './client';
import { receiveEnrollCommand, restoreEnrollment, revokeEnrollment, type EnrollNotice, type ReceiveResult } from './enrollments';
import { forgetPerson } from './forget';

import { validateCommand, type LeasedCommand } from './commandRules';

type Ack = { id: string; outcome: 'applied' | 'duplicate' | 'rejected' | 'retry'; reason?: string };

/** `rejected` keeps its reason, in case the answer was lost and the command comes again. */
async function remember(id: string, outcome: string): Promise<void> {
  await db.query('INSERT INTO processed_commands (id, outcome) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, outcome]);
}

async function reject(id: string, reason: string): Promise<Ack> {
  await remember(id, `rejected:${reason}`);
  return { id, outcome: 'rejected', reason };
}

export async function applyCommand(bot: Telegraf<Context>, cmd: LeasedCommand): Promise<Ack> {
  const seen = await db.query<{ outcome: string }>('SELECT outcome FROM processed_commands WHERE id = $1', [cmd.id]);
  const before = seen.rows[0]?.outcome;
  if (before?.startsWith('rejected')) {
    return { id: cmd.id, outcome: 'rejected', reason: before.slice('rejected:'.length) || 'rejected' };
  }
  if (before) return { id: cmd.id, outcome: 'duplicate' };

  const valid = validateCommand(cmd);
  if (!valid.ok) return reject(cmd.id, valid.reason);

  if (cmd.kind === 'enroll') {
    const receive = () =>
      receiveEnrollCommand(bot, {
        enrollmentId: cmd.enrollmentId!,
        telegramId: Number(cmd.recipientRef),
        intensiveSlug: String(cmd.payload.intensiveSlug),
        startsOn: cmd.payload.startsOn ? String(cmd.payload.startsOn) : null,
        notice: cmd.payload.notice as EnrollNotice,
      });
    let result = await receive();
    if (isUnknownIntensive(result)) {
      // Bought right after it was published: the catalog here is up to 5 minutes old.
      await refreshCatalog();
      result = await receive();
    }
    // Not remembered: the platform gives it again later, for up to 48 hours.
    if (isUnknownIntensive(result)) return { id: cmd.id, outcome: 'retry', reason: 'unknown_intensive' };
    // The same one is already running: her progress is not touched.
    if (typeof result === 'object') return reject(cmd.id, result.rejected);
  } else if (cmd.kind === 'catalog_changed') {
    if (!(await refreshCatalog())) return { id: cmd.id, outcome: 'retry', reason: 'catalog_unavailable' };
  } else if (cmd.kind === 'revoke') {
    await revokeEnrollment(cmd.enrollmentId!, cmd.recipientRef && /^\d+$/.test(cmd.recipientRef) ? Number(cmd.recipientRef) : null);
  } else if (cmd.kind === 'restore') {
    await restoreEnrollment(bot, cmd.enrollmentId!);
  } else if (cmd.kind === 'forget') {
    await forgetPerson(cmd.recipientRef!);
  }
  await remember(cmd.id, 'applied');
  return { id: cmd.id, outcome: 'applied' };
}

function isUnknownIntensive(result: ReceiveResult): boolean {
  return typeof result === 'object' && result.rejected === 'unknown_intensive';
}

export async function pullCommands(bot: Telegraf<Context>): Promise<void> {
  const leased = await platformRequest<{ commands: LeasedCommand[] }>('POST', '/commands/lease', { limit: 20 });
  if (!leased.ok) {
    logError('platform:commands', { name: 'Error', message: leased.error });
    return;
  }
  const commands = leased.data?.commands ?? [];
  if (commands.length === 0) return;
  const acks: Ack[] = [];
  for (const cmd of commands) {
    try {
      acks.push(await applyCommand(bot, cmd));
    } catch (error) {
      // Not acked: the lease expires and the platform hands it out again.
      logError(`platform:command:${cmd.kind}`, error);
    }
  }
  const final = acks.filter((a) => a.outcome !== 'retry');
  const later = acks.filter((a) => a.outcome === 'retry');
  const count = (outcome: Ack['outcome']) => acks.filter((a) => a.outcome === outcome).length;
  if (final.length) {
    const acked = await platformRequest('POST', '/commands/ack', { results: final });
    if (!acked.ok) logError('platform:ack', { name: 'Error', message: acked.error });
    else logInfo('platform:commands', `applied ${count('applied')}, duplicate ${count('duplicate')}, rejected ${count('rejected')}`);
  }
  if (later.length) {
    // Apart: a platform that does not know `retry` refuses the whole request. It repeats unanswered commands anyway.
    logWarn('platform:commands', `later: ${later.map((a) => a.reason).join(', ')}`);
    const told = await platformRequest('POST', '/commands/ack', { results: later });
    if (!told.ok) logWarn('platform:ack', `retry not taken: ${told.error}`);
  }
}

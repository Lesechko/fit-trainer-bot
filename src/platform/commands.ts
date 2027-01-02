import { Context, Telegraf } from 'telegraf';
import { db } from '../db';
import { logError, logInfo } from '../logging';
import { platformRequest } from './client';
import { receiveEnrollCommand, restoreEnrollment, revokeEnrollment, type EnrollNotice } from './enrollments';
import { forgetPerson } from './forget';

import { validateCommand, type LeasedCommand } from './commandRules';

type Ack = { id: string; outcome: 'applied' | 'duplicate' | 'rejected'; reason?: string };

export async function applyCommand(bot: Telegraf<Context>, cmd: LeasedCommand): Promise<Ack> {
  const seen = await db.query('SELECT 1 FROM processed_commands WHERE id = $1', [cmd.id]);
  if ((seen.rowCount ?? 0) > 0) return { id: cmd.id, outcome: 'duplicate' };

  const valid = validateCommand(cmd);
  if (!valid.ok) {
    await db.query('INSERT INTO processed_commands (id, outcome) VALUES ($1, $2) ON CONFLICT DO NOTHING', [cmd.id, 'rejected']);
    return { id: cmd.id, outcome: 'rejected', reason: valid.reason };
  }

  if (cmd.kind === 'enroll') {
    const result = await receiveEnrollCommand(bot, {
      enrollmentId: cmd.enrollmentId!,
      telegramId: Number(cmd.recipientRef),
      intensiveSlug: String(cmd.payload.intensiveSlug),
      startsOn: cmd.payload.startsOn ? String(cmd.payload.startsOn) : null,
      notice: cmd.payload.notice as EnrollNotice,
    });
    if (typeof result === 'object') {
      // Unknown intensive or the same one already running: never acked as applied.
      await db.query('INSERT INTO processed_commands (id, outcome) VALUES ($1, $2) ON CONFLICT DO NOTHING', [cmd.id, 'rejected']);
      return { id: cmd.id, outcome: 'rejected', reason: result.rejected };
    }
  } else if (cmd.kind === 'revoke') {
    await revokeEnrollment(cmd.enrollmentId!, cmd.recipientRef && /^\d+$/.test(cmd.recipientRef) ? Number(cmd.recipientRef) : null);
  } else if (cmd.kind === 'restore') {
    await restoreEnrollment(bot, cmd.enrollmentId!);
  } else if (cmd.kind === 'forget') {
    await forgetPerson(cmd.recipientRef!);
  }
  await db.query('INSERT INTO processed_commands (id, outcome) VALUES ($1, $2) ON CONFLICT DO NOTHING', [cmd.id, 'applied']);
  return { id: cmd.id, outcome: 'applied' };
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
  if (acks.length) {
    const acked = await platformRequest('POST', '/commands/ack', { results: acks });
    if (!acked.ok) logError('platform:ack', { name: 'Error', message: acked.error });
    else logInfo('platform:commands', `applied ${acks.filter((a) => a.outcome === 'applied').length}, duplicate ${acks.filter((a) => a.outcome === 'duplicate').length}, rejected ${acks.filter((a) => a.outcome === 'rejected').length}`);
  }
}

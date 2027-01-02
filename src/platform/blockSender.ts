import type { InlineKeyboardButton } from '@telegraf/types/markup';
import type { TelegramSender } from '../delivery/paidContent';
import { PAID_CONTENT } from '../delivery/paidContent';
import { safeSend, type SafeSendDeps, defaultSafeSendDeps, type SendOutcome } from '../delivery/safeSend';
import { logWarn } from '../logging';
import { withLateLabel } from '../messages';
import { encodeBlockCallback } from './blockPath';
import type { CatalogBlock, CatalogButton } from './catalogTypes';

function keyboard(
  lessonId: string,
  basePath: readonly string[],
  blockIndex: number,
  buttons: readonly CatalogButton[]
): InlineKeyboardButton[][] {
  const rows: InlineKeyboardButton[][] = [];
  buttons.forEach((button, index) => {
    if (button.action.type === 'url') {
      rows.push([{ text: button.label, url: button.action.url }]);
      return;
    }
    if (button.action.type !== 'blocks') {
      logWarn('platform:blocks', 'unknown button action, skipped');
      return;
    }
    const data = encodeBlockCallback(lessonId, [...basePath, `b${blockIndex}.${index}`]);
    if (data) rows.push([{ text: button.label, callback_data: data }]);
    else logWarn('platform:blocks', 'button path too long, skipped');
  });
  return rows;
}

/** The catalog comes from the platform, which may be newer than this bot. */
function isKnownBlock(block: CatalogBlock): boolean {
  switch (block?.type) {
    case 'media':
      return true;
    case 'text':
      return typeof block.text === 'string';
    case 'choice':
      return typeof block.prompt === 'string' && Array.isArray(block.options);
    default:
      return false;
  }
}

/** `part` is where the block is, counted from 1 (after the button path, if any). */
export type BlockProblem = { kind: 'refused'; part: string; answer: string } | { kind: 'unknown_block'; part: string };

/**
 * `unsent`: every block was tried or skipped and none went out — `refused`
 * when Telegram refused at least one, so there is no point in a retry.
 */
export type BlocksOutcome = { ok: true } | { ok: false; reason: 'blocked' | 'failed'; unsent?: 'empty' | 'refused' };

export type SendBlocksOptions = {
  basePath?: readonly string[];
  /** Labels the first message «⏪ Вчорашній урок». */
  late?: boolean;
  scope?: string;
  /** Blocks already dealt with by an earlier attempt. */
  startAt?: number;
  /** After a block is sent or refused for good: how many are dealt with. */
  onProgress?: (done: number) => Promise<void>;
  onProblem?: (problem: BlockProblem) => Promise<void>;
};

/**
 * Sends catalog blocks in order (paid material: protect_content). Stops at a
 * blocked person or a failure worth a retry. A block that Telegram refuses
 * (400) or that this bot does not know is reported and left out: the rest of
 * the lesson still goes.
 */
export async function sendCatalogBlocks(
  telegram: TelegramSender,
  telegramId: number,
  lessonId: string,
  blocks: readonly CatalogBlock[],
  options: SendBlocksOptions = {},
  deps: SafeSendDeps = defaultSafeSendDeps
): Promise<BlocksOutcome> {
  const basePath = options.basePath ?? [];
  const scope = options.scope ?? 'platform:lesson';
  const startAt = options.startAt ?? 0;
  let labelPending = options.late === true;
  const label = (text: string) => (labelPending ? withLateLabel(text) : text);
  let sentAny = startAt > 0;
  let refusedAny = false;

  for (const [index, block] of blocks.entries()) {
    if (index < startAt) continue;
    const part = [...basePath, String(index + 1)].join('/');
    if (!isKnownBlock(block)) {
      logWarn(scope, 'unknown block type, skipped');
      await options.onProblem?.({ kind: 'unknown_block', part });
      continue;
    }

    let outcome: SendOutcome;
    if (block.type === 'media') {
      if (!block.telegramFileId) {
        logWarn(scope, 'media without a Telegram file id, skipped');
        continue;
      }
      const fileId = block.telegramFileId;
      const caption = label(block.caption ?? '');
      outcome = await safeSend(
        telegramId,
        `${scope}:media`,
        () => telegram.sendVideo(telegramId, fileId, { ...(caption ? { caption, parse_mode: 'HTML' as const } : {}), ...PAID_CONTENT }),
        deps
      );
    } else if (block.type === 'text') {
      const rows = keyboard(lessonId, basePath, index, block.buttons ?? []);
      const text = label(block.text);
      outcome = await safeSend(
        telegramId,
        `${scope}:text`,
        () =>
          telegram.sendMessage(telegramId, text, {
            parse_mode: 'HTML',
            ...PAID_CONTENT,
            ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}),
          }),
        deps
      );
    } else {
      const rows: InlineKeyboardButton[][] = [];
      block.options.forEach((option, optionIndex) => {
        const data = encodeBlockCallback(lessonId, [...basePath, `c${index}.${optionIndex}`]);
        if (data) rows.push([{ text: option.label, callback_data: data }]);
      });
      const prompt = label(block.prompt);
      outcome = await safeSend(
        telegramId,
        `${scope}:choice`,
        () =>
          telegram.sendMessage(telegramId, prompt, {
            parse_mode: 'HTML',
            ...PAID_CONTENT,
            reply_markup: { inline_keyboard: [rows.flat()] },
          }),
        deps
      );
    }
    if (outcome.ok) {
      sentAny = true;
      labelPending = false;
    } else if (outcome.refused !== undefined) {
      refusedAny = true;
      await options.onProblem?.({ kind: 'refused', part, answer: outcome.refused });
    } else {
      return { ok: false, reason: outcome.reason };
    }
    await options.onProgress?.(index + 1);
  }
  return sentAny ? { ok: true } : { ok: false, reason: 'failed', unsent: refusedAny ? 'refused' : 'empty' };
}

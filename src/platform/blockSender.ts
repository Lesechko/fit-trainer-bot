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
    const data = encodeBlockCallback(lessonId, [...basePath, `b${blockIndex}.${index}`]);
    if (data) rows.push([{ text: button.label, callback_data: data }]);
    else logWarn('platform:blocks', 'button path too long, skipped');
  });
  return rows;
}

/**
 * Sends catalog blocks in order (paid material: protect_content). Stops at
 * the first blocked/failed send. `late` labels the first message
 * «⏪ Вчорашній урок».
 */
export async function sendCatalogBlocks(
  telegram: TelegramSender,
  telegramId: number,
  lessonId: string,
  blocks: readonly CatalogBlock[],
  options: { basePath?: readonly string[]; late?: boolean; scope?: string } = {},
  deps: SafeSendDeps = defaultSafeSendDeps
): Promise<SendOutcome> {
  const basePath = options.basePath ?? [];
  const scope = options.scope ?? 'platform:lesson';
  let labelPending = options.late === true;
  const label = (text: string) => {
    if (!labelPending) return text;
    labelPending = false;
    return withLateLabel(text);
  };
  let sentAny = false;

  for (const [index, block] of blocks.entries()) {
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
    if (!outcome.ok) return outcome;
    sentAny = true;
  }
  return sentAny ? { ok: true } : { ok: false, reason: 'failed' };
}

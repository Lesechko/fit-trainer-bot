import type { CatalogBlock } from './catalogTypes';

/**
 * Buttons that open nested blocks (a difficulty option, a «bonus» button)
 * carry where those blocks are: `ib:<lessonId>:<path>`, path segments
 * `b<block>.<button>` or `c<block>.<option>`, joined with `/`.
 * Telegram allows 64 bytes of callback_data.
 */
export const BLOCK_CALLBACK_PREFIX = 'ib:';

export function encodeBlockCallback(lessonId: string, path: readonly string[]): string | null {
  const data = `${BLOCK_CALLBACK_PREFIX}${lessonId}:${path.join('/')}`;
  return Buffer.byteLength(data, 'utf8') <= 64 ? data : null;
}

export function decodeBlockCallback(data: string): { lessonId: string; path: string[] } | null {
  if (!data.startsWith(BLOCK_CALLBACK_PREFIX)) return null;
  const rest = data.slice(BLOCK_CALLBACK_PREFIX.length);
  const sep = rest.lastIndexOf(':');
  if (sep <= 0) return null;
  const path = rest.slice(sep + 1).split('/').filter(Boolean);
  if (path.length === 0 || !path.every((p) => /^[bc]\d+\.\d+$/.test(p))) return null;
  return { lessonId: rest.slice(0, sep), path };
}

/** The blocks a path points to, or null when the lesson changed under the button. */
export function resolveBlockPath(blocks: readonly CatalogBlock[], path: readonly string[]): CatalogBlock[] | null {
  let current: readonly CatalogBlock[] = blocks;
  for (const segment of path) {
    const kind = segment[0];
    const [blockIndex, innerIndex] = segment.slice(1).split('.').map(Number);
    const block = current[blockIndex];
    if (kind === 'b' && block?.type === 'text') {
      const action = block.buttons?.[innerIndex]?.action;
      if (action?.type !== 'blocks') return null;
      current = action.blocks;
    } else if (kind === 'c' && block?.type === 'choice') {
      const option = block.options[innerIndex];
      if (!option) return null;
      current = option.blocks;
    } else {
      return null;
    }
  }
  return [...current];
}

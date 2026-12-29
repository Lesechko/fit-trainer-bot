import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import {
  FIRST_PING_AFTER_MS,
  LOOP_STALE_AFTER_MS,
  PING_EVERY_MS,
  recordLoopTick,
  registerLoop,
  resetLoopsForTests,
  runHealthcheck,
  startHealthcheck,
} from './healthcheck';

const URL_ = 'https://hc-ping.test/11111111-2222-3333-4444-555555555555';
const t0 = new Date('2026-12-30T10:00:00Z');
const later = (ms: number) => new Date(t0.getTime() + ms);

function fakeFetch(answer: () => Promise<Response> = async () => new Response('OK')) {
  const urls: string[] = [];
  const impl = (async (url: string) => {
    urls.push(url);
    return answer();
  }) as unknown as typeof fetch;
  return { impl, urls };
}

describe('healthcheck', () => {
  let lines: string[] = [];
  beforeEach(() => {
    resetLoopsForTests();
    lines = [];
    for (const method of ['log', 'warn', 'error'] as const) {
      mock.method(console, method, (line: unknown) => void lines.push(String(line)));
    }
  });
  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
  });

  it('pings when the database answers and both loops tick', async () => {
    registerLoop('scheduler');
    registerLoop('platform-sync');
    recordLoopTick('scheduler', t0);
    recordLoopTick('platform-sync', t0);
    const { impl, urls } = fakeFetch();
    const outcome = await runHealthcheck({ url: URL_, checkDatabase: async () => 1, fetchImpl: impl, now: () => later(30_000) });
    assert.equal(outcome, 'pinged');
    assert.deepEqual(urls, [URL_]);
    assert.deepEqual(lines, []);
  });

  it('no ping while a loop hangs or has not finished its first tick', async () => {
    registerLoop('scheduler');
    registerLoop('platform-sync');
    recordLoopTick('platform-sync', t0);
    const { impl, urls } = fakeFetch();
    const check = (now: Date) => runHealthcheck({ url: URL_, checkDatabase: async () => 1, fetchImpl: impl, now: () => now });
    assert.equal(await check(t0), 'loop_stale');
    recordLoopTick('scheduler', t0);
    assert.equal(await check(later(LOOP_STALE_AFTER_MS)), 'pinged');
    recordLoopTick('platform-sync', later(LOOP_STALE_AFTER_MS));
    assert.equal(await check(later(LOOP_STALE_AFTER_MS + 1)), 'loop_stale');
    assert.match(lines[lines.length - 1], /scheduler has not/);
    assert.equal(urls.length, 1);
  });

  it('a loop that is switched off is not waited for', async () => {
    recordLoopTick('platform-sync', t0);
    registerLoop('scheduler');
    recordLoopTick('scheduler', t0);
    const { impl } = fakeFetch();
    assert.equal(
      await runHealthcheck({ url: URL_, checkDatabase: async () => 1, fetchImpl: impl, now: () => t0 }),
      'pinged'
    );
  });

  it('no ping when the database fails or does not answer', async () => {
    const { impl, urls } = fakeFetch();
    const down = async () => {
      throw new Error('ECONNREFUSED');
    };
    assert.equal(await runHealthcheck({ url: URL_, checkDatabase: down, fetchImpl: impl }), 'database_down');
    const hanging = () => new Promise<never>(() => undefined);
    assert.equal(
      await runHealthcheck({ url: URL_, checkDatabase: hanging, fetchImpl: impl, dbTimeoutMs: 20 }),
      'database_down'
    );
    assert.deepEqual(urls, []);
  });

  it('a failed, refused or hanging ping never throws, and the address is not logged', async () => {
    const checkDatabase = async () => 1;
    const refused = fakeFetch(async () => new Response('', { status: 404 }));
    assert.equal(await runHealthcheck({ url: URL_, checkDatabase, fetchImpl: refused.impl }), 'ping_failed');
    const offline = fakeFetch(async () => {
      throw new TypeError('fetch failed');
    });
    assert.equal(await runHealthcheck({ url: URL_, checkDatabase, fetchImpl: offline.impl }), 'ping_failed');
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        // Keeps the process alive: AbortSignal.timeout alone does not.
        const guard = setTimeout(() => reject(new Error('never aborted')), 5_000);
        init.signal!.addEventListener('abort', () => {
          clearTimeout(guard);
          reject(init.signal!.reason);
        });
      })) as unknown as typeof fetch;
    assert.equal(
      await runHealthcheck({ url: URL_, checkDatabase, fetchImpl: hanging, pingTimeoutMs: 20 }),
      'ping_failed'
    );
    assert.equal(lines.length, 3);
    assert.doesNotMatch(lines.join(), /hc-ping|1111/);
  });

  it('starts after a minute, repeats every 5 minutes, stops', () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    let checks = 0;
    const handle = startHealthcheck(async () => {
      checks += 1;
      throw new Error('stop before the network');
    }, URL_);
    assert.ok(handle);
    mock.timers.tick(FIRST_PING_AFTER_MS - 1);
    assert.equal(checks, 0);
    mock.timers.tick(1);
    assert.equal(checks, 1);
    mock.timers.tick(PING_EVERY_MS);
    assert.equal(checks, 2);
    handle.stop();
    mock.timers.tick(PING_EVERY_MS * 3);
    assert.equal(checks, 2);
  });

  it('is off without an address or with a broken one', () => {
    assert.equal(startHealthcheck(async () => 1, ''), null);
    assert.equal(startHealthcheck(async () => 1, 'hc-ping'), null);
    assert.match(lines.join('\n'), /not set[\s\S]*not a http/);
  });
});

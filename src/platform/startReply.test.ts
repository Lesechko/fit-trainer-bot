import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { holdsGenericStartReply, sendHeldReplyAfter } from './startReply';

describe('/start with a paid intensive waiting', () => {
  it('holds «Бот підключено» and «Надішли код» back: the course welcome is the only message', () => {
    assert.equal(holdsGenericStartReply('member', true), true);
    assert.equal(holdsGenericStartReply('ask_code', true), true);
  });

  it('answers as before without a waiting enrollment, and for course links always', () => {
    assert.equal(holdsGenericStartReply('member', false), false);
    for (const kind of ['site', 'paid', 'instagram', 'access_code'] as const) {
      assert.equal(holdsGenericStartReply(kind, true), false, kind);
    }
  });

  it('sends the held reply after all when nothing could be applied', () => {
    assert.equal(sendHeldReplyAfter(true, 0), true);
    assert.equal(sendHeldReplyAfter(true, 1), false);
    assert.equal(sendHeldReplyAfter(false, 0), false);
  });
});

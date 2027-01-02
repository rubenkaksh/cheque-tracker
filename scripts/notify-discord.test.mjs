import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPayload, notify } from './notify-discord.mjs';

const id = '1494379814616961267';
test('mentions only the intended user and includes the live link', () => {
  const payload = buildPayload(id, 'Fix payments\n@everyone');
  assert.match(payload.content, /https:\/\/rubenkaksh.github.io\/cheque-tracker\//);
  assert.deepEqual(payload.allowed_mentions, { parse: [], users: [id] });
  assert.ok(!payload.content.includes('@everyone'));
  assert.throws(() => buildPayload('@everyone'));
});
test('skips when unconfigured and rejects non-Discord endpoints', async () => {
  assert.equal(await notify({}), 'unconfigured');
  await assert.rejects(notify({ DISCORD_WEBHOOK_URL: 'https://example.com/api/webhooks/x', DISCORD_USER_ID: id }));
});
test('posts and reports HTTP failures without exposing the webhook', async () => {
  const env = { DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/test/token', DISCORD_USER_ID: id };
  assert.equal(await notify(env, async (_, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(JSON.parse(options.body).allowed_mentions.users[0], id);
    return { ok: true };
  }), 'sent');
  await assert.rejects(notify(env, async () => ({ ok: false, status: 403 })), /HTTP 403/);
  await assert.rejects(notify(env, async () => { throw new Error(env.DISCORD_WEBHOOK_URL); }), /^Error: Discord request failed$/);
});

import { pathToFileURL } from 'node:url';

export function buildPayload(userId, commitMessage = '') {
  if (!/^\d{17,20}$/.test(userId)) throw new Error('Invalid Discord user ID');
  const title = commitMessage.split(/\r?\n/, 1)[0].replace(/\[skip notify\]/g, '').trim().slice(0, 300);
  return {
    content: `<@${userId}> Cheque Tracker is live.${title ? `\n${title}` : ''}\nhttps://rubenkaksh.github.io/cheque-tracker/`,
    allowed_mentions: { parse: [], users: [userId] },
  };
}

export async function notify(env, fetchImpl = fetch) {
  if (!env.DISCORD_WEBHOOK_URL) return 'unconfigured';
  let url;
  try { url = new URL(env.DISCORD_WEBHOOK_URL); } catch { throw new Error('Invalid Discord webhook URL'); }
  if (url.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(url.hostname) || !url.pathname.startsWith('/api/webhooks/')) {
    throw new Error('Invalid Discord webhook URL');
  }
  const payload = buildPayload(env.DISCORD_USER_ID || '', env.COMMIT_MSG || '');
  let response;
  try {
    response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  } catch { throw new Error('Discord request failed'); }
  if (!response.ok) throw new Error(`Discord returned HTTP ${response.status}`);
  return 'sent';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await notify(process.env);
    if (result === 'unconfigured') {
      console.log('::warning::Discord notification skipped. Configure DISCORD_DEPLOY_WEBHOOK_URL to enable it.');
      if (process.env.GITHUB_STEP_SUMMARY) {
        const { appendFileSync } = await import('node:fs');
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, 'Discord notification skipped. Configure DISCORD_DEPLOY_WEBHOOK_URL to enable it.\n');
      }
    } else console.log('Discord notification sent.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

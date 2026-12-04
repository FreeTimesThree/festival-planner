// Sends one plain test mail through the configured router: `pnpm mail:test <address>`.
// Prints provider and status, never the text. Run through tsx with eslint.tsconfig.json (see package.json).
import { createPool } from '../server/database/client';
import { createDb } from '../server/database';
import { MAIL_PRIORITY, MAIL_SENDER, createMailRouterFromConfig, readMailConfig } from '#modules/messaging';

try {
  process.loadEnvFile('.env');
}
catch {
  // no .env file, rely on the process environment
}

const address = process.argv[2]?.trim();
if (!address || address.startsWith('-') || !address.includes('@')) {
  console.error('Usage: pnpm mail:test <address>');
  process.exit(2);
}

const pool = createPool(process.env);
try {
  const router = createMailRouterFromConfig(readMailConfig(process.env), createDb(pool));
  const result = await router.send(
    { to: address, subject: 'Mail test', text: 'This is a test mail from the helper planning app.' },
    { priority: MAIL_PRIORITY.IMMEDIATE, sender: MAIL_SENDER.CODES },
  );
  console.info(`provider=${result.provider ?? '-'} status=${result.status}${result.reason ? ` reason=${result.reason}` : ''}`);
  process.exitCode = result.status === 'sent' ? 0 : 1;
}
finally {
  await pool.end();
}

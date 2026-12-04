import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type StoredMail = { to: string, subject: string, text: string, priority: string, at: string };

/** Mails written by the file adapter, oldest first (test helper only). */
export async function readMails(dir: string): Promise<StoredMail[]> {
  const names = (await readdir(dir)).filter(n => n.endsWith('.json')).sort();
  return Promise.all(names.map(async n => JSON.parse(await readFile(join(dir, n), 'utf8')) as StoredMail));
}

export async function latestMailTo(dir: string, address: string): Promise<StoredMail | undefined> {
  return (await readMails(dir)).filter(m => m.to === address).at(-1);
}

/**
 * Incremental reader for big simulations: every call reads only the files that appeared since the last one
 * (`latestMailTo` re-reads the whole directory, which is quadratic for hundreds of mails).
 */
export function createMailbox(dir: string) {
  const seen = new Set<string>();
  const byAddress = new Map<string, StoredMail[]>();
  let chain: Promise<void> = Promise.resolve();

  async function load(): Promise<void> {
    const names = (await readdir(dir)).filter(n => n.endsWith('.json') && !seen.has(n)).sort();
    for (const n of names) {
      seen.add(n);
    }
    const mails = await Promise.all(names.map(async n => JSON.parse(await readFile(join(dir, n), 'utf8')) as StoredMail));
    for (const m of mails) {
      byAddress.set(m.to, [...(byAddress.get(m.to) ?? []), m]);
    }
  }
  const refresh = () => (chain = chain.then(load));

  return {
    async latestTo(address: string): Promise<StoredMail | undefined> {
      await refresh();
      return byAddress.get(address)?.at(-1);
    },
    async countTo(address: string): Promise<number> {
      await refresh();
      return byAddress.get(address)?.length ?? 0;
    },
  };
}

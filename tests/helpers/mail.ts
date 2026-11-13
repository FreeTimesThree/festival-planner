import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export type StoredMail = { to: string, subject: string, text: string, priority: string, at: string }

/** Mails written by the file adapter, oldest first (test helper only). */
export async function readMails(dir: string): Promise<StoredMail[]> {
  const names = (await readdir(dir)).filter(n => n.endsWith('.json')).sort()
  return Promise.all(names.map(async n => JSON.parse(await readFile(join(dir, n), 'utf8')) as StoredMail))
}

export async function latestMailTo(dir: string, address: string): Promise<StoredMail | undefined> {
  return (await readMails(dir)).filter(m => m.to === address).at(-1)
}

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAIL_STATUS, type Mailer } from '../entities'

/** Dev/test: one JSON file per mail; names sort by time (ms timestamp, counter, random suffix). */
export function createFileMailer(dir: string): Mailer {
  let counter = 0
  return {
    async send(message, { priority }) {
      try {
        await mkdir(dir, { recursive: true })
        const now = Date.now()
        const name = `${String(now).padStart(15, '0')}-${String(counter++).padStart(6, '0')}-${Math.random().toString(36).slice(2, 8)}.json`
        const body = { to: message.to, subject: message.subject, text: message.text, priority, at: new Date(now).toISOString() }
        await writeFile(join(dir, name), JSON.stringify(body, null, 2), { flag: 'wx' })
        return { status: MAIL_STATUS.SENT }
      }
      catch {
        return { status: MAIL_STATUS.FAILED, reason: 'transport_error' }
      }
    },
  }
}

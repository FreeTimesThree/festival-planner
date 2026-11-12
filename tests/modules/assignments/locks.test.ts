import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestDb } from '../../helpers/db'
import { createEvent, createPerson } from '../../helpers/factories'
import { lockPerson } from '../../../server/modules/assignments/outbound'

let db1: ReturnType<typeof createTestDb>
let db2: ReturnType<typeof createTestDb>

beforeAll(() => {
  db1 = createTestDb()
  db2 = createTestDb()
})
afterAll(async () => {
  await db1.$client.end()
  await db2.$client.end()
})

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('lockPerson', () => {
  it('second transaction on the same person waits for the first commit, another person does not', async () => {
    await createEvent(db1)
    const p1 = await createPerson(db1)
    const p2 = await createPerson(db1)
    const HOLD = 400
    let committedAt = 0
    let secondAcquiredAt = 0
    let otherAcquiredAt = 0

    const first = db1.transaction(async (tx) => {
      await lockPerson(tx, p1.id)
      await sleep(HOLD)
      committedAt = Date.now()
    })
    await sleep(100)
    const second = db2.transaction(async (tx) => {
      await lockPerson(tx, p1.id)
      secondAcquiredAt = Date.now()
    })
    const other = db2.transaction(async (tx) => {
      await lockPerson(tx, p2.id)
      otherAcquiredAt = Date.now()
    })
    await Promise.all([first, second, other])

    expect(secondAcquiredAt).toBeGreaterThanOrEqual(committedAt)
    expect(otherAcquiredAt).toBeLessThan(committedAt)
  })
})

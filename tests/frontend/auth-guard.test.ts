import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { guardRoute } from '~/utils/auth-guard'

function pageFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? pageFiles(join(dir, entry.name)) : entry.name.endsWith('.vue') ? [join(dir, entry.name)] : [])
}

describe('page default-deny', () => {
  it('marks only the login page as public', () => {
    const pagesDir = join(__dirname, '../../app/pages')
    const publicPages = pageFiles(pagesDir)
      .filter(file => /public:\s*true/.test(readFileSync(file, 'utf8')))
      .map(file => file.slice(pagesDir.length))
    expect(publicPages).toEqual(['/login.vue'])
  })

  it('sends every non-public path without a session to /login', () => {
    for (const path of ['/', '/manager', '/manager/events/e1/stations', '/helper', '/owner', '/anything']) {
      expect(guardRoute({ path, isPublic: false }, false)).toBe('/login')
    }
    expect(guardRoute({ path: '/login', isPublic: true }, false)).toBeNull()
  })

  it('lets signed-in visitors through and moves them from /login and / to /manager', () => {
    expect(guardRoute({ path: '/login', isPublic: true }, true)).toBe('/manager')
    expect(guardRoute({ path: '/', isPublic: false }, true)).toBe('/manager')
    expect(guardRoute({ path: '/manager/events/e1/stations', isPublic: false }, true)).toBeNull()
  })
})

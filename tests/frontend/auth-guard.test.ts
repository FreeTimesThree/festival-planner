import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guardRoute } from '~/utils/auth-guard';
import { landingTarget, resolveLanding } from '~/utils/landing';

function pageFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? pageFiles(join(dir, entry.name)) : entry.name.endsWith('.vue') ? [join(dir, entry.name)] : []);
}

describe('page default-deny', () => {
  it('marks only the login page as public', () => {
    const pagesDir = join(__dirname, '../../app/pages');
    const publicPages = pageFiles(pagesDir)
      .filter(file => /public:\s*true/.test(readFileSync(file, 'utf8')))
      .map(file => file.slice(pagesDir.length));
    expect(publicPages).toEqual(['/login.vue']);
  });

  it('sends every non-public path without a session to /login', () => {
    for (const path of ['/', '/manager', '/manager/events/e1/stations', '/helper', '/owner', '/anything']) {
      expect(guardRoute({ path, isPublic: false }, false)).toBe('/login');
    }
    expect(guardRoute({ path: '/login', isPublic: true }, false)).toBeNull();
  });

  it('lets signed-in visitors through and moves them from /login and / to /manager', () => {
    expect(guardRoute({ path: '/login', isPublic: true }, true)).toBe('/manager');
    expect(guardRoute({ path: '/', isPublic: false }, true)).toBe('/manager');
    expect(guardRoute({ path: '/manager/events/e1/stations', isPublic: false }, true)).toBeNull();
  });
});

const event = (id: string, isManager = false, isOwner = false) => ({ id, isManager, isOwner });

describe('landingTarget', () => {
  it('sends a manager of an event to /manager, even with helper-only events besides', () => {
    expect(landingTarget([event('a', true), event('b')])).toBe('/manager');
    expect(landingTarget([event('a'), event('b', true)])).toBe('/manager');
  });

  it('sends an owner to /manager', () => {
    expect(landingTarget([event('a', false, true)])).toBe('/manager');
  });

  it('sends a helper with exactly one event to that event', () => {
    expect(landingTarget([event('e1')])).toBe('/helper/events/e1');
  });

  it('sends a helper with several or no events to /helper', () => {
    expect(landingTarget([event('a'), event('b')])).toBe('/helper');
    expect(landingTarget([])).toBe('/helper');
  });
});

describe('resolveLanding', () => {
  it('uses the loaded events', async () => {
    expect(await resolveLanding(async () => [event('e1')])).toBe('/helper/events/e1');
  });

  it('falls back to /manager when loading fails', async () => {
    expect(await resolveLanding(async () => {
      throw new Error('boom');
    })).toBe('/manager');
  });
});

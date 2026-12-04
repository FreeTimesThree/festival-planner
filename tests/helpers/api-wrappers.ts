import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Wrapper that is allowed for the first folder under `server/api`. */
export const WRAPPER_BY_FOLDER: Record<string, string> = {
  auth: 'definePublicHandler',
  me: 'defineSessionHandler',
  helper: 'defineHelperHandler',
  manager: 'defineManagerHandler',
  owner: 'defineOwnerHandler',
  platform: 'definePlatformHandler',
};

const ALL_WRAPPERS = Object.values(WRAPPER_BY_FOLDER);

function listTsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listTsFiles(path);
    }
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/** Returns one message per route file under `apiDir` that does not default-export a call of the wrapper of its folder. */
export function checkApiWrappers(apiDir: string): string[] {
  const problems: string[] = [];
  for (const file of listTsFiles(apiDir)) {
    const rel = relative(apiDir, file).split(sep);
    const folder = rel[0] ?? '';
    const name = rel.join('/');
    const source = readFileSync(file, 'utf8');
    const called = /^export default\s+(\w+)\s*\(/m.exec(source)?.[1];
    if (!called || !ALL_WRAPPERS.includes(called)) {
      problems.push(`${name}: default export is not a call of one of the six wrappers`);
      continue;
    }
    if (rel.length < 2 || !(folder in WRAPPER_BY_FOLDER)) {
      problems.push(`${name}: file is not inside one of the role folders`);
      continue;
    }
    if (called !== WRAPPER_BY_FOLDER[folder]) {
      problems.push(`${name}: uses ${called}, folder ${folder}/ requires ${WRAPPER_BY_FOLDER[folder]}`);
    }
    if (called === 'definePublicHandler' && folder !== 'auth') {
      problems.push(`${name}: definePublicHandler outside auth/`);
    }
  }
  return problems;
}

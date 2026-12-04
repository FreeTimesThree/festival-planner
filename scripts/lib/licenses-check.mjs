import { isSpdxAllowed } from './spdx.mjs';

function collect(pnpmJson, allowlist) {
  const violations = [];
  let total = 0;
  for (const [license, entries] of Object.entries(pnpmJson ?? {})) {
    for (const entry of entries) {
      for (const version of entry.versions?.length ? entry.versions : ['?']) {
        total++;
        if (!isSpdxAllowed(license, allowlist)) {
          violations.push({ name: entry.name, version, license });
        }
      }
    }
  }
  return { total, violations };
}

/**
 * @param {{ prod: object, dev: object, allowlist: string[] }} input parsed `pnpm licenses list --json` output
 * @returns {{ ok: boolean, failures: object[], report: { dev: object[] } }}
 */
export function checkLicenses({ prod, dev, allowlist }) {
  const prodResult = collect(prod, allowlist);
  const devResult = collect(dev, allowlist);
  return {
    ok: prodResult.violations.length === 0,
    failures: prodResult.violations,
    report: { dev: devResult.violations },
  };
}

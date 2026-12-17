import { readdirSync, readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

const ALLOWED = [
  'libs/database/src/database.module.ts',
  'libs/media/src/infrastructure/drizzle-media.repository.ts',
  'libs/tenant/src/infrastructure/drizzle-tenant.repository.ts',
];

/** `SYSTEM_DATABASE` as a whole identifier — not SYSTEM_DATABASE_URL and the like. */
export function usesSystemDatabase(source: string): boolean {
  return /\bSYSTEM_DATABASE\b(?!_)/.test(source);
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

describe('SYSTEM_DATABASE usage', () => {
  it('matches the bare identifier only', () => {
    expect(usesSystemDatabase('const x = SYSTEM_DATABASE_CLIENT;')).toBe(false);
    expect(usesSystemDatabase('const x = SYSTEM_DATABASE_URL;')).toBe(false);
    expect(usesSystemDatabase('@Inject(SYSTEM_DATABASE) private readonly db')).toBe(true);
  });

  it('appears only in the allow-listed files', () => {
    const offenders = ['libs', 'apps']
      .flatMap((d) => sourceFiles(path.join(ROOT, d)))
      .map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
      .filter((rel) => usesSystemDatabase(readFileSync(path.join(ROOT, rel), 'utf8')))
      .filter((rel) => !ALLOWED.includes(rel));

    expect(
      offenders,
      `${offenders.join(', ')}: SYSTEM_DATABASE bypasses Row-Level Security. Adding a use is a design decision: update this allow-list only with a reason in docs/tenant-isolation.md.`,
    ).toEqual([]);
  });
});

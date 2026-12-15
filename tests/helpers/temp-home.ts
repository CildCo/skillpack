import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

export function makeTempHome(): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  const home = mkdtempSync(join(process.cwd(), 'tmp', 'home-'));
  for (const dir of ['.claude', '.codex']) {
    mkdirSync(join(home, dir, 'skills'), { recursive: true });
  }
  return home;
}

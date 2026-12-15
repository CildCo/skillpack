import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { safeChildPath } from '../../../src/core/path-safety';

const root = join(process.cwd(), 'tmp', 'root');

describe('safeChildPath', () => {
  it('resolves a relative child inside the root', () => {
    expect(safeChildPath(root, 'SKILL.md')).toBe(join(root, 'SKILL.md'));
    expect(safeChildPath(root, 'scripts/run.sh')).toBe(
      join(root, 'scripts', 'run.sh'),
    );
  });

  it('rejects traversal, absolute paths, and NUL', () => {
    for (const value of [
      '',
      '..',
      '../x',
      '..\\x',
      'a/../../x',
      'a\\..\\..\\x',
      'a\0b',
    ]) {
      expect(safeChildPath(root, value)).toBeNull();
    }
  });

  it('rejects absolute and drive-letter paths', () => {
    expect(safeChildPath(root, '/etc/passwd')).toBeNull();
    if (process.platform === 'win32') {
      expect(safeChildPath(root, 'C:/Windows/win.ini')).toBeNull();
      expect(safeChildPath(root, 'C:\\Windows\\win.ini')).toBeNull();
      expect(safeChildPath(root, '\\\\server\\share\\x')).toBeNull();
    }
  });
});

import { describe, expect, it } from 'vitest';
import { scoreText } from '../../../src/shared/fuzzy';

describe('scoreText', () => {
  it('ranks exact, prefix, word-start, substring, and subsequence', () => {
    expect(scoreText('add', 'Add')).toBeGreaterThan(
      scoreText('add', 'Add skill'),
    );
    expect(scoreText('add', 'Add skill')).toBeGreaterThan(
      scoreText('add', 'Quick add'),
    );
    expect(scoreText('add', 'Quick add')).toBeGreaterThan(
      scoreText('add', 'readdress'),
    );
    expect(scoreText('bsk', 'brainstorming skill')).toBeGreaterThan(0);
    expect(scoreText('zzz', 'brainstorming')).toBe(0);
  });

  it('returns a neutral score for an empty query', () => {
    expect(scoreText('', 'anything')).toBe(1);
  });
});

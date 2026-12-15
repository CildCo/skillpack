import { describe, expect, it } from 'vitest';
import { en } from '../../../src/renderer/src/i18n/messages.en';
import { zh } from '../../../src/renderer/src/i18n/messages.zh';

const BANNED_ZH = [
  '高危',
  '中危',
  '低危',
  '危险',
  '恶意',
  '漏洞',
  '攻击',
  '安全评分',
  '风险分',
  '审计',
  '已验证',
];

const BANNED_EN = [
  'malicious',
  'vulnerab',
  'dangerous',
  'attack',
  'high risk',
  'security score',
  'audit',
  'verified',
];

describe('content wording', () => {
  it('keeps Chinese copy free of alarmist terms', () => {
    for (const [key, value] of Object.entries(zh)) {
      for (const term of BANNED_ZH) {
        expect(value, `${key}: ${value}`).not.toContain(term);
      }
    }
  });

  it('keeps English copy free of alarmist terms', () => {
    for (const [key, value] of Object.entries(en)) {
      for (const term of BANNED_EN) {
        expect(value.toLowerCase(), `${key}: ${value}`).not.toContain(term);
      }
    }
  });

  it('states the limits of the check', () => {
    expect(zh['content.disclaimer']).toContain('不能保证技能完全安全');
    expect(en['content.disclaimer']).toContain('cannot guarantee');
  });
});

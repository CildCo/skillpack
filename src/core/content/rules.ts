import type {
  ContentAttention,
  ContentConfidence,
  ContentFinding,
  ContentScope,
} from '../types.js';

export const SCANNER_VERSION = 1;

export type FileKind = 'script' | 'docs' | 'manifest' | 'hook' | 'other';

const SCRIPT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.rb',
  '.pl',
  '.php',
  '.lua',
]);

const DOC_EXTENSIONS = new Set(['.md', '.mdx', '.txt', '.rst']);

export function classifyFile(path: string): FileKind {
  const normalized = path.replace(/\\/g, '/');
  if (/(^|\/)hooks\/hooks\.json$/i.test(normalized)) return 'hook';
  const lower = normalized.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const extension = dot >= 0 ? lower.slice(dot) : '';
  if (SCRIPT_EXTENSIONS.has(extension)) return 'script';
  if (DOC_EXTENSIONS.has(extension)) return 'docs';
  if (extension === '.json' || extension === '.yaml' || extension === '.yml') {
    return 'manifest';
  }
  return 'other';
}

export interface TextSignals {
  network: boolean;
  subprocess: boolean;
  env: boolean;
  writes: boolean;
  credentialPaths: boolean;
}

const NETWORK_RE =
  /(?:\bfetch\s*\(|\baxios\b|\brequests\.|\burllib\b|\bhttp\.request\b|\bhttps\.request\b|\bsocket\.|\bcurl\s|\bwget\s|\bInvoke-WebRequest\b|\bNet::HTTP\b)/i;
const SUBPROCESS_RE =
  /(?:\bchild_process\b|\bexecSync\b|\bexecFileSync\b|\bexecFile\b|\bspawnSync\b|\bspawn\s*\(|\bexec\s*\(|\bos\.system\b|\bsubprocess\.|\bPopen\b|\bsystem\s*\(|\bStart-Process\b)/i;
const ENV_RE = /\b(process\.env|os\.environ|ENV\[|\$env:|getenv\s*\()/;
const WRITE_RE =
  /\b(writeFile|appendFile|createWriteStream|open\s*\([^)]*['"][wa]|fs\.write)\b/;
const CREDENTIAL_RE =
  /(^|[\\/])\.ssh([\\/]|$)|(^|[\\/])\.aws[\\/]credentials|id_rsa|(^|[\\/])\.env(\.[a-z0-9]+)?(['"]|$)/i;
const URL_RE = /https?:\/\/(?!localhost\b|127\.0\.0\.1\b|\[::1\])([^\s'"`)]+)/i;
const SEND_RE = /\b(send|upload|post|put|fetch|curl|wget|request)\b/i;
const HIDDEN_RE = /[​-‍⁠﻿]/;

export function detectSignals(text: string): TextSignals {
  return {
    network: NETWORK_RE.test(text),
    subprocess: SUBPROCESS_RE.test(text),
    env: ENV_RE.test(text),
    writes: WRITE_RE.test(text),
    credentialPaths: CREDENTIAL_RE.test(text),
  };
}

export function hasHiddenCharacters(text: string): boolean {
  return HIDDEN_RE.test(text);
}

interface Rule {
  id: string;
  category: ContentFinding['category'];
  scopes: ContentScope[];
  attention: ContentAttention;
  confidence: ContentConfidence;
  find: (
    text: string,
    lines: string[],
    signals: TextSignals,
  ) => { line: number; attention?: ContentAttention } | null;
}

function firstMatch(lines: string[], pattern: RegExp): number | null {
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index])) return index + 1;
  }
  return null;
}

const RULES: Rule[] = [
  {
    id: 'exec-pipe-shell',
    category: 'execution',
    scopes: ['script', 'hook'],
    attention: 'review',
    confidence: 'high',
    find: (_text, lines) => {
      const line = firstMatch(lines, /(curl|wget)[^\n|]*\|\s*(sh|bash|zsh)/i);
      return line ? { line } : null;
    },
  },
  {
    id: 'recursive-delete',
    category: 'destructive',
    scopes: ['script', 'hook'],
    attention: 'review',
    confidence: 'high',
    find: (_text, lines) => {
      const line = firstMatch(
        lines,
        /rm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|~|\$HOME|\*)|del\s+\/[fs]/i,
      );
      return line ? { line } : null;
    },
  },
  {
    id: 'dynamic-exec',
    category: 'obfuscation',
    scopes: ['script', 'hook'],
    attention: 'review',
    confidence: 'high',
    find: (_text, lines) => {
      const line = firstMatch(
        lines,
        /(base64\s+-d[^\n|]*\|\s*(sh|bash))|powershell[^\n]*-enc/i,
      );
      return line ? { line } : null;
    },
  },
  {
    id: 'dynamic-eval',
    category: 'obfuscation',
    scopes: ['script', 'hook'],
    attention: 'notice',
    confidence: 'medium',
    find: (_text, lines) => {
      const line = firstMatch(lines, /\b(eval|Function)\s*\(/);
      return line ? { line } : null;
    },
  },
  {
    id: 'secret-material',
    category: 'credentials',
    scopes: ['script', 'docs'],
    attention: 'review',
    confidence: 'high',
    find: (_text, lines) => {
      const line = firstMatch(lines, /-----BEGIN [A-Z ]*PRIVATE KEY-----/);
      return line ? { line } : null;
    },
  },
  {
    id: 'credential-path',
    category: 'credentials',
    scopes: ['script'],
    attention: 'notice',
    confidence: 'high',
    find: (_text, lines, signals) => {
      const line = firstMatch(lines, CREDENTIAL_RE);
      if (!line) return null;
      return {
        line,
        attention: signals.network || signals.subprocess ? 'review' : 'notice',
      };
    },
  },
  {
    id: 'combined-exposure',
    category: 'credentials',
    scopes: ['script'],
    attention: 'notice',
    confidence: 'medium',
    find: (_text, lines, signals) => {
      if (!signals.network || !signals.subprocess) return null;
      if (signals.credentialPaths) {
        return {
          line: firstMatch(lines, CREDENTIAL_RE) ?? 1,
          attention: 'review',
        };
      }
      if (signals.env) {
        return { line: firstMatch(lines, ENV_RE) ?? 1, attention: 'notice' };
      }
      return null;
    },
  },
  {
    id: 'external-endpoint',
    category: 'network',
    scopes: ['script'],
    attention: 'notice',
    confidence: 'medium',
    find: (text, lines) => {
      if (!URL_RE.test(text) || !SEND_RE.test(text)) return null;
      const line = firstMatch(lines, URL_RE);
      return line ? { line } : null;
    },
  },
  {
    id: 'privilege-escalation',
    category: 'execution',
    scopes: ['script', 'hook'],
    attention: 'notice',
    confidence: 'medium',
    find: (_text, lines) => {
      const line = firstMatch(
        lines,
        /\b(sudo|runas)\b|Start-Process[^\n]*-Verb\s+RunAs/i,
      );
      return line ? { line } : null;
    },
  },
  {
    id: 'instruction-override',
    category: 'instruction',
    scopes: ['docs'],
    attention: 'notice',
    confidence: 'low',
    find: (_text, lines) => {
      const line = firstMatch(
        lines,
        /ignore\s+(all\s+)?(previous|prior)\s+instructions|disregard\s+(all\s+)?(previous|prior)/i,
      );
      return line ? { line } : null;
    },
  },
];

export function evaluateRules(options: {
  text: string;
  file: string;
  scope: ContentScope;
  signals: TextSignals;
  skillId?: string;
}): ContentFinding[] {
  const lines = options.text.split(/\r?\n/);
  const ruleLines = options.scope === 'docs' ? maskFencedBlocks(lines) : lines;
  const findings: ContentFinding[] = [];
  for (const rule of RULES) {
    if (!rule.scopes.includes(options.scope)) continue;
    const result = rule.find(ruleLines.join('\n'), ruleLines, options.signals);
    if (!result) continue;
    findings.push({
      ruleId: rule.id,
      category: rule.category,
      attention: result.attention ?? rule.attention,
      confidence: rule.confidence,
      file: options.file,
      line: result.line,
      snippet: (lines[result.line - 1] ?? '').trim().slice(0, 160),
      scope: options.scope,
      skillId: options.skillId,
    });
  }
  if (hasHiddenCharacters(options.text)) {
    const line = firstMatch(lines, HIDDEN_RE) ?? 1;
    findings.push({
      ruleId: 'hidden-characters',
      category: 'hidden',
      attention: 'notice',
      confidence: 'high',
      file: options.file,
      line,
      snippet: (lines[line - 1] ?? '').trim().slice(0, 160),
      scope: options.scope,
      skillId: options.skillId,
    });
  }
  return findings;
}

function maskFencedBlocks(lines: string[]): string[] {
  let fenced = false;
  return lines.map((line) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      fenced = !fenced;
      return '';
    }
    return fenced ? '' : line;
  });
}

export function hookFinding(options: {
  command: string;
  file: string;
  line: number;
}): ContentFinding {
  return {
    ruleId: 'hook-command',
    category: 'execution',
    attention: 'notice',
    confidence: 'high',
    file: options.file,
    line: options.line,
    snippet: options.command.trim().slice(0, 160),
    scope: 'hook',
  };
}

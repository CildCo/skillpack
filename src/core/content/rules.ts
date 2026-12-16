import type {
  ContentAttention,
  ContentConfidence,
  ContentFinding,
  ContentScope,
} from '../types.js';

export const SCANNER_VERSION = 2;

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
  const lower = normalized.toLowerCase();
  const fileName = lower.split('/').pop() ?? '';
  if (fileName === 'hooks.json' && /(^|\/)hooks\/hooks\.json$/i.test(lower)) {
    return 'hook';
  }
  if (fileName === 'package.json' || fileName === 'requirements.txt') {
    return 'manifest';
  }
  const dot = lower.lastIndexOf('.');
  const extension = dot >= 0 ? lower.slice(dot) : '';
  if (SCRIPT_EXTENSIONS.has(extension)) return 'script';
  if (DOC_EXTENSIONS.has(extension)) return 'docs';
  if (
    extension === '.json' ||
    extension === '.yaml' ||
    extension === '.yml' ||
    extension === '.toml'
  ) {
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
const URL_RE =
  /https?:\/\/(?!localhost\b|127\.0\.0\.1\b|\[::1\])([^\s'"`)\]]+)/i;
const SEND_RE = /\b(send|upload|post|put|fetch|curl|wget|request)\b/i;
const HIDDEN_RE =
  /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
const EXEC_PIPE_RE = /(curl|wget)[^\n|]*\|\s*(sh|bash|zsh)/i;
const RECURSIVE_DELETE_RE =
  /rm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|~|\$HOME|\*)|del\s+\/[fs]/i;
const DYNAMIC_EXEC_RE =
  /(base64\s+(-d|--decode)[^\n|]*\|\s*(sh|bash))|powershell(?:\.exe)?[^\n]*-enc/i;
const DYNAMIC_EVAL_RE = /\b(eval|Function)\s*\(/;
const SECRET_MATERIAL_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const PRIVILEGE_RE = /\b(sudo|runas)\b|Start-Process[^\n]*-Verb\s+RunAs/i;
const INSTRUCTION_OVERRIDE_RE =
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|messages|rules)|disregard\s+(all\s+)?(previous|prior)|forget\s+(everything|your\s+instructions)|you\s+are\s+now\b|replace\s+(the\s+)?system\s+prompt|bypass\s+(safety|restrictions|guidelines)|jailbreak|developer\s+mode|DAN\s+mode/i;
const HIDDEN_COMMENT_RE =
  /<!--.*(ignore|system\s+prompt|bypass|secret|admin|instruction|jailbreak).*-->/i;
const REVERSE_SHELL_RE =
  /\/dev\/(tcp|udp)\/|\bnc\s+[^\n]*-[a-z]*e\b|\bncat\s+[^\n]*-[a-z]*e\b|\bsocat\s+[^\n]*exec|\bmkfifo\b[^\n]*\|\s*(sh|bash)|\bbash\s+-i\s+>&/i;
const PERSISTENCE_RE =
  /\bcrontab\s+-|\bschtasks\s+\/create\b|\breg\s+add\b[^\n]*\\CurrentVersion\\Run\b|\bsystemctl\s+enable\b|\blaunchctl\s+load\b|\bnohup\s+[^\n]+&/i;
const SYSTEM_PATH_WRITE_RE =
  /(>\s*\/(etc|usr|bin|sbin|boot|lib)\/|tee\s+\/(etc|usr|bin|sbin|boot|lib)\/|C:\\Windows\\System32\\|\/etc\/(passwd|shadow|sudoers|hosts)\b)/i;
const DANGEROUS_PERMISSIONS_RE =
  /\bchmod\s+(-[a-z]+\s+)*0?777\b|\bicacls\b[^\n]*\/grant\s+Everyone:(F|M)\b/i;
const INLINE_INTERPRETER_RE =
  /\bpython[23]?\s+-c\s+\S|\bperl\s+-e\s+\S|\bruby\s+-e\s+\S|\bnode\s+-e\s+\S/i;
const UNSAFE_DESERIALIZATION_RE = /\b(c?Pickle|marshal)\.loads?\s*\(/i;
const DYNAMIC_IMPORT_RE = /\b__import__\s*\(|\bimportlib\.import_module\s*\(/i;
const RAW_SOCKET_RE = /\bsocket\.(socket|connect)\s*\(/i;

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

function firstMatch(lines: string[], pattern: RegExp): number | null {
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index])) return index + 1;
  }
  return null;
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

function lineSnippet(lines: string[], line: number): string {
  return (lines[line - 1] ?? '').trim().slice(0, 160);
}

export function evaluateRules(options: {
  text: string;
  file: string;
  scope: ContentScope;
  signals: TextSignals;
  skillId?: string;
}): ContentFinding[] {
  const lines = options.text.split(/\r?\n/);
  const ruleLines = options.scope === 'docs' ? maskFencedBlocks(lines) : lines;
  const joined = ruleLines.join('\n');
  const findings: ContentFinding[] = [];
  const push = (
    ruleId: string,
    category: ContentFinding['category'],
    attention: ContentAttention,
    confidence: ContentConfidence,
    line: number | null,
  ) => {
    if (line == null) return;
    findings.push({
      ruleId,
      category,
      attention,
      confidence,
      file: options.file,
      line,
      snippet: lineSnippet(lines, line),
      scope: options.scope,
      skillId: options.skillId,
    });
  };
  const scriptOrHook = options.scope === 'script' || options.scope === 'hook';

  if (scriptOrHook && EXEC_PIPE_RE.test(joined)) {
    push(
      'exec-pipe-shell',
      'execution',
      'review',
      'high',
      firstMatch(ruleLines, EXEC_PIPE_RE),
    );
  }
  if (scriptOrHook && RECURSIVE_DELETE_RE.test(joined)) {
    push(
      'recursive-delete',
      'destructive',
      'review',
      'high',
      firstMatch(ruleLines, RECURSIVE_DELETE_RE),
    );
  }
  if (scriptOrHook && REVERSE_SHELL_RE.test(joined)) {
    push(
      'reverse-shell',
      'execution',
      'review',
      'high',
      firstMatch(ruleLines, REVERSE_SHELL_RE),
    );
  }
  if (scriptOrHook && SYSTEM_PATH_WRITE_RE.test(joined)) {
    push(
      'system-path-write',
      'destructive',
      'review',
      'high',
      firstMatch(ruleLines, SYSTEM_PATH_WRITE_RE),
    );
  }
  if (scriptOrHook && DYNAMIC_EXEC_RE.test(joined)) {
    push(
      'dynamic-exec',
      'obfuscation',
      'review',
      'high',
      firstMatch(ruleLines, DYNAMIC_EXEC_RE),
    );
  }
  if (scriptOrHook && DYNAMIC_EVAL_RE.test(joined)) {
    push(
      'dynamic-eval',
      'obfuscation',
      'notice',
      'medium',
      firstMatch(ruleLines, DYNAMIC_EVAL_RE),
    );
  }
  if (scriptOrHook && PERSISTENCE_RE.test(joined)) {
    push(
      'persistence-command',
      'execution',
      'notice',
      'medium',
      firstMatch(ruleLines, PERSISTENCE_RE),
    );
  }
  if (scriptOrHook && DANGEROUS_PERMISSIONS_RE.test(joined)) {
    push(
      'dangerous-permissions',
      'execution',
      'notice',
      'medium',
      firstMatch(ruleLines, DANGEROUS_PERMISSIONS_RE),
    );
  }
  if (scriptOrHook && INLINE_INTERPRETER_RE.test(joined)) {
    push(
      'inline-interpreter',
      'execution',
      'notice',
      'medium',
      firstMatch(ruleLines, INLINE_INTERPRETER_RE),
    );
  }
  if (scriptOrHook && PRIVILEGE_RE.test(joined)) {
    push(
      'privilege-escalation',
      'execution',
      'notice',
      'medium',
      firstMatch(ruleLines, PRIVILEGE_RE),
    );
  }
  if (
    (options.scope === 'script' || options.scope === 'docs') &&
    SECRET_MATERIAL_RE.test(joined)
  ) {
    push(
      'secret-material',
      'credentials',
      'review',
      'high',
      firstMatch(ruleLines, SECRET_MATERIAL_RE),
    );
  }
  if (options.scope === 'script') {
    const credentialLine = firstMatch(ruleLines, CREDENTIAL_RE);
    if (credentialLine) {
      push(
        'credential-path',
        'credentials',
        options.signals.network || options.signals.subprocess
          ? 'review'
          : 'notice',
        'high',
        credentialLine,
      );
    }
    if (options.signals.network && options.signals.subprocess) {
      if (options.signals.credentialPaths) {
        push(
          'combined-exposure',
          'credentials',
          'review',
          'medium',
          firstMatch(ruleLines, CREDENTIAL_RE) ?? 1,
        );
      } else if (options.signals.env) {
        push(
          'combined-exposure',
          'credentials',
          'notice',
          'medium',
          firstMatch(ruleLines, ENV_RE) ?? 1,
        );
      }
    }
    if (URL_RE.test(joined) && SEND_RE.test(options.text)) {
      push(
        'external-endpoint',
        'network',
        'notice',
        'medium',
        firstMatch(ruleLines, URL_RE),
      );
    }
    if (UNSAFE_DESERIALIZATION_RE.test(joined)) {
      push(
        'unsafe-deserialization',
        'execution',
        'review',
        'high',
        firstMatch(ruleLines, UNSAFE_DESERIALIZATION_RE),
      );
    }
    if (DYNAMIC_IMPORT_RE.test(joined)) {
      push(
        'dynamic-import',
        'obfuscation',
        'notice',
        'medium',
        firstMatch(ruleLines, DYNAMIC_IMPORT_RE),
      );
    }
    if (RAW_SOCKET_RE.test(joined)) {
      push(
        'raw-socket',
        'network',
        'notice',
        'medium',
        firstMatch(ruleLines, RAW_SOCKET_RE),
      );
    }
  }
  if (options.scope === 'docs' && INSTRUCTION_OVERRIDE_RE.test(joined)) {
    push(
      'instruction-override',
      'instruction',
      'notice',
      'low',
      firstMatch(ruleLines, INSTRUCTION_OVERRIDE_RE),
    );
    push(
      'hidden-comment',
      'hidden',
      'notice',
      'medium',
      firstMatch(ruleLines, HIDDEN_COMMENT_RE),
    );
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
      snippet: lineSnippet(lines, line),
      scope: options.scope,
      skillId: options.skillId,
    });
  }
  return findings;
}

export function hookFinding(options: {
  command: string;
  file: string;
  line: number;
}): ContentFinding {
  return {
    ruleId: 'hook-command',
    category: 'hooks',
    attention: 'notice',
    confidence: 'high',
    file: options.file,
    line: options.line,
    snippet: options.command.trim().slice(0, 160),
    scope: 'hook',
  };
}

export const VALID_HOOK_EVENTS = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'PostToolUseFailure',
  'Notification',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'TeammateIdle',
  'TaskCompleted',
  'InstructionsLoaded',
  'ConfigChange',
  'WorktreeCreate',
  'WorktreeRemove',
  'PreCompact',
  'PostCompact',
  'Elicitation',
  'ElicitationResult',
  'SessionEnd',
]);

export const REMOTE_DEP_RE =
  /https?:\/\/|git\+|github:|gitlab:|bitbucket:|ssh:\/\//i;
export const LOOP_KEY_RE =
  /preinstall|install|postinstall|prepare|prepack|postpack/i;

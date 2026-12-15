#!/usr/bin/env node
import { homedir } from 'node:os';
import { Command } from 'commander';
import { loadConfig } from '../core/config.js';
import {
  contentWouldBlock,
  requiresContentConfirmation,
} from '../core/content/policy.js';
import { checkContent } from '../core/content/scan.js';
import { runDoctor } from '../core/doctor.js';
import { addSkill, inspectSkill } from '../core/install.js';
import { listInstalled, removeSkill, syncSkills } from '../core/operations.js';
import { detectTargets } from '../core/targets.js';

const home = process.env.SKILLPACK_HOME ?? homedir();
const program = new Command();
program
  .name('skillpack')
  .version('0.1.0')
  .description('Local-first manager for agent skills');

program
  .command('detect')
  .option('--json', 'machine-readable output')
  .action(async (options) => {
    const config = await loadConfig(home);
    const statuses = await detectTargets({ home, config });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(statuses, null, 2)}\n`);
    } else {
      for (const status of statuses) {
        console.log(
          `${status.exists ? 'OK' : '--'} ${status.name} ${status.skillsDir}`,
        );
      }
    }
  });

program
  .command('add <path>')
  .option('--target <id...>', 'target ids', ['claude', 'codex'])
  .option('--force', 'replace an existing skill')
  .option('--dry-run', 'preview only')
  .option('--confirm-content', 'confirm executable content')
  .option('--json', 'machine-readable output')
  .action(async (path, options) => {
    const config = await loadConfig(home);
    const skill = await inspectSkill(path);
    const content = await checkContent(path);
    if (contentWouldBlock(content, config.content.failOn)) {
      console.error('content check blocked the installation');
      process.exit(5);
    }
    if (requiresContentConfirmation(content) && !options.confirmContent) {
      console.error(
        'content confirmation required; re-run with --confirm-content',
      );
      process.exit(2);
    }
    const results = await addSkill({
      home,
      sourcePath: path,
      targetIds: options.target,
      force: options.force,
      dryRun: options.dryRun,
      content,
    });
    if (options.json) {
      process.stdout.write(`${JSON.stringify({ skill, results }, null, 2)}\n`);
    } else {
      for (const result of results) {
        console.log(
          `${result.ok ? 'OK' : 'FAIL'} ${result.targetId}: ${result.message}`,
        );
      }
    }
    if (results.some((result) => !result.ok)) process.exitCode = 2;
  });

program
  .command('list')
  .option('--json', 'machine-readable output')
  .action(async (options) => {
    const skills = await listInstalled({ home });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(skills, null, 2)}\n`);
    } else {
      for (const skill of skills) {
        console.log(`${skill.name} ${skill.targets.join(',')} ${skill.status}`);
      }
    }
  });

program
  .command('remove <name>')
  .option('--target <id...>', 'target ids', ['claude', 'codex'])
  .option('--yes', 'confirm removal')
  .action(async (name, options) => {
    await removeSkill({
      home,
      name,
      targetIds: options.target,
      yes: options.yes,
    });
    console.log(`removed ${name}`);
  });

program
  .command('sync')
  .option('--target <id...>', 'target ids', ['claude', 'codex'])
  .option('--check', 'report only')
  .option('--json', 'machine-readable output')
  .action(async (options) => {
    const results = await syncSkills({
      home,
      targetIds: options.target,
      check: options.check,
    });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
    } else {
      for (const result of results) {
        console.log(
          `${result.ok ? 'OK' : 'FAIL'} ${result.name} ${result.targetId}: ${result.message}`,
        );
      }
    }
    if (results.some((result) => !result.ok)) process.exitCode = 2;
  });

program
  .command('check <path>')
  .alias('audit')
  .option('--json', 'machine-readable output')
  .option('--fail-on <level>', 'review or none')
  .action(async (path, options) => {
    const config = await loadConfig(home);
    const content = await checkContent(path);
    if (options.json) {
      process.stdout.write(`${JSON.stringify(content, null, 2)}\n`);
    } else {
      console.log(`level ${content.level}`);
      const capabilities = Object.entries(content.capabilities)
        .filter(([, value]) => value === true)
        .map(([key]) => key);
      if (capabilities.length > 0) {
        console.log(`capabilities ${capabilities.join(', ')}`);
      }
      for (const finding of content.findings) {
        console.log(
          `${finding.attention.toUpperCase()} ${finding.confidence} ${finding.file}:${finding.line} ${finding.ruleId}`,
        );
      }
    }
    const raw = options.failOn as string | undefined;
    const failOn: 'none' | 'review' =
      raw === 'review' || raw === 'high' || raw === 'medium' || raw === 'low'
        ? 'review'
        : raw === 'none'
          ? 'none'
          : config.content.failOn;
    process.exit(contentWouldBlock(content, failOn) ? 5 : 0);
  });

program
  .command('doctor')
  .option('--json', 'machine-readable output')
  .action(async (options) => {
    const checks = await runDoctor({ home });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(checks, null, 2)}\n`);
    } else {
      for (const check of checks) {
        console.log(`${check.ok ? 'OK' : 'WARN'} ${check.message}`);
      }
    }
    process.exit(checks.every((check) => check.ok) ? 0 : 2);
  });

program.parseAsync().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string }).code;
  console.error(message);
  process.exit(code === 'CONFIG' ? 4 : 1);
});

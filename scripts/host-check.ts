import { homedir } from 'node:os';
import { loadConfig } from '../src/core/config.js';
import { detectTargets } from '../src/core/targets.js';
import { verifyHostSkill } from '../src/main/host-verify.js';

async function main(): Promise<void> {
  const home = process.env.SKILLPACK_HOME ?? homedir();
  const config = await loadConfig(home);
  const targets = await detectTargets({ home, config });
  for (const target of targets) {
    const result = await verifyHostSkill(target.id, '__skillpack_probe__');
    console.log(
      `${target.id}: ${
        result.status === 'unverified'
          ? 'unverified'
          : `${result.visibleCount ?? 0} visible`
      }`,
    );
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

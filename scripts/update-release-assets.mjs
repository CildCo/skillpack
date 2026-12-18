import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const tag = `v${version}`;
const envTag = process.env.GITHUB_REF_NAME;
if (envTag && envTag !== tag) {
  throw new Error(
    `GITHUB_REF_NAME=${envTag} does not match package version ${tag}`,
  );
}

const nsisDir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
const installerName = `skillpack_${version}_x64-setup.exe`;
const installerPath = join(nsisDir, installerName);

let entries;
try {
  entries = await readdir(nsisDir);
} catch {
  throw new Error(`bundle directory not found: ${nsisDir}`);
}
if (!entries.includes(installerName)) {
  throw new Error(`installer not found: ${installerPath}`);
}
const sigName = entries.find(
  (name) =>
    name === `${installerName}.sig` || name.endsWith(`${installerName}.sig`),
);
if (!sigName) {
  throw new Error(`updater signature not found for ${installerName}`);
}
const signature = (await readFile(join(nsisDir, sigName), 'utf8')).trim();
if (!signature) throw new Error(`updater signature is empty: ${sigName}`);
const trustedComment = Buffer.from(signature, 'base64')
  .toString('utf8')
  .split(/\r?\n/)
  .find((line) => line.startsWith('trusted comment:'));
const signedVersion = trustedComment
  ?.split('\t')
  .find((field) => field.startsWith('version:'))
  ?.slice('version:'.length);
if (signedVersion !== version) {
  throw new Error(
    `updater signature is for version ${signedVersion ?? 'unknown'}, expected ${version}`,
  );
}

const bytes = await readFile(installerPath);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const shaName = `${installerName}.sha256`;
const shaText = `${sha256} *${installerName}\n`;

const latest = {
  version,
  notes: `skillpack ${tag}`,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature,
      url: `https://github.com/CildCo/skillpack/releases/download/${tag}/${installerName}`,
    },
  },
};

const outDir = join(root, 'tmp', 'release-assets');
await mkdir(outDir, { recursive: true });
await copyFile(installerPath, join(outDir, installerName));
await copyFile(join(nsisDir, sigName), join(outDir, sigName));
await writeFile(join(outDir, shaName), shaText, 'utf8');
await writeFile(
  join(outDir, 'latest.json'),
  `${JSON.stringify(latest, null, 2)}\n`,
  'utf8',
);

console.log(`prepared release assets for ${tag} in ${outDir}`);
console.log(`installer: ${installerName} (${bytes.length} bytes)`);
console.log(`sha256: ${sha256}`);

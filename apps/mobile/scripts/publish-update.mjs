#!/usr/bin/env node
// Publish an OTA update to the production channel, safely:
//   npm run update:prod -- "Message de la mise à jour"
//   npm run update:prod -- --dry-run      (build and check only, publish nothing)
//
// For each platform it bundles with the EAS "production" environment, checks
// that the JS bundle calls the prod API (and no local address), and only then
// uploads that exact bundle. A bad bundle stops the script before anything
// reaches users. Web is skipped: it does not bundle (expo-sqlite) and is not
// served by OTA.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const PROD_API_URL = 'https://api.molyscan.fr/api';
// A local *API* address (".../api"). Libraries legitimately ship other
// localhost URLs, such as the Metro dev server on :8081.
const LOCAL_ADDRESS = /https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.0\.0\.\d+)(:\d+)?\/api/;
const PLATFORMS = ['android', 'ios'];
const OUT = 'dist';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const message = args.filter((arg) => arg !== '--dry-run').join(' ').trim();
if (!message && !dryRun) fail('Usage: npm run update:prod -- "Message de la mise à jour"');

function fail(text) {
  console.error(`\n✖ ${text}`);
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) fail(`Command failed: ${command} ${args.join(' ')}`);
}

function checkBundle(platform) {
  const dir = join(OUT, '_expo', 'static', 'js', platform);
  const bundles = readdirSync(dir).filter((name) => !name.endsWith('.map'));
  if (bundles.length === 0) fail(`No ${platform} bundle found in ${dir}`);
  for (const name of bundles) {
    const content = readFileSync(join(dir, name)).toString('latin1');
    if (!content.includes(PROD_API_URL)) fail(`${platform}: the bundle does not call ${PROD_API_URL}. Nothing was published.`);
    const local = content.match(LOCAL_ADDRESS);
    if (local) fail(`${platform}: the bundle contains a local address (${local[0]}). Nothing was published.`);
  }
  console.log(`✔ ${platform}: the bundle calls ${PROD_API_URL}`);
}

for (const platform of PLATFORMS) {
  console.log(`\n=== ${platform} ===`);
  rmSync(OUT, { recursive: true, force: true });
  run('npx', [
    'eas-cli', 'env:exec', 'production', '--non-interactive',
    `npx expo export --output-dir ${OUT} --experimental-bundle --non-interactive --dump-sourcemap --dump-assetmap --clear --platform ${platform}`,
  ]);
  checkBundle(platform);
  if (dryRun) continue;
  run('npx', [
    'eas-cli', 'update', '--branch', 'production', '--environment', 'production',
    '--platform', platform, '--skip-bundler', '--input-dir', OUT,
    '--message', message, '--non-interactive',
  ]);
}

console.log(dryRun ? '\n✔ Dry run: both bundles are correct, nothing was published.' : '\n✔ Published to production on Android and iOS.');

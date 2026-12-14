#!/usr/bin/env node
// Publish an OTA update to the production channel, safely:
//   node scripts/publish-update.mjs "Message de la mise à jour"
//   node scripts/publish-update.mjs --dry-run   (build and check only, publish nothing)
//   --new-runtime   allow a runtime version production never received (after a new store build)
//
// Deliberately not an npm script: the runtime version is an Expo fingerprint
// that includes package.json scripts, so adding one moves every update to a
// runtime no store build has, and phones silently stop receiving updates.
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
const newRuntime = args.includes('--new-runtime');
const message = args.filter((arg) => !['--dry-run', '--new-runtime'].includes(arg)).join(' ').trim();
if (!message && !dryRun) fail('Usage: node scripts/publish-update.mjs "Message de la mise à jour"');

function fail(text) {
  console.error(`\n✖ ${text}`);
  process.exit(1);
}

function capture(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) fail(`Command failed: ${command} ${args.join(' ')}\n${result.stderr}`);
  return result.stdout;
}

// A runtime version that production never received means no installed app
// has it (often a package.json or native change): the update would reach nobody.
function checkRuntime(platform, knownRuntimes) {
  const fingerprint = JSON.parse(capture('npx', ['expo-updates', 'fingerprint:generate', '--platform', platform])).hash;
  if (knownRuntimes.has(fingerprint)) {
    console.log(`✔ ${platform}: runtime ${fingerprint.slice(0, 8)} matches the installed apps`);
  } else if (newRuntime) {
    console.log(`⚠ ${platform}: new runtime ${fingerprint.slice(0, 8)}, published on purpose (--new-runtime)`);
  } else {
    fail(`${platform}: runtime ${fingerprint.slice(0, 8)} never received a production update, so no installed app would get this one. Check package.json and native changes, or pass --new-runtime after a new store build. Nothing was published.`);
  }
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

const history = JSON.parse(capture('npx', ['eas-cli', 'update:list', '--branch', 'production', '--limit', '50', '--json', '--non-interactive']));
const knownRuntimes = new Set((history.currentPage ?? []).map((update) => update.runtimeVersion));

for (const platform of PLATFORMS) {
  console.log(`\n=== ${platform} ===`);
  checkRuntime(platform, knownRuntimes);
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

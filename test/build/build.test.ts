// Checks that the app compiles and bundles for every platform it runs on.
// Slow (about 30 s), so it runs separately: `npm run test:build`.

import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..');
const SLOW = 5 * 60 * 1000;

function run(cmd: string) {
  try {
    return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
  } catch (e: any) {
    throw new Error(`"${cmd}" failed:\n${e.stdout ?? ''}${e.stderr ?? ''}`);
  }
}

let outDir: string;
beforeAll(() => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'robot-controller-build-'));
});
afterAll(() => fs.rmSync(outDir, { recursive: true, force: true }));

it('has no TypeScript errors (app and tests)', () => {
  run('npm run typecheck');
}, SLOW);

it('passes Expo’s project health checks (SDK and dependency versions match Expo Go)', () => {
  run('npx expo-doctor');
}, SLOW);

it.each(['web', 'ios', 'android'])('bundles for %s', (platform) => {
  const dir = path.join(outDir, platform);
  run(`npx expo export --platform ${platform} --output-dir "${dir}"`);
  const files = fs.readdirSync(dir, { recursive: true }) as string[];
  const bundle = platform === 'web' ? /\.js$/ : /\.(hbc|js)$/;
  expect(files.some((f) => bundle.test(f))).toBe(true);
}, SLOW);

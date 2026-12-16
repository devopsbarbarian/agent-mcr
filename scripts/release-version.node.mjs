import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./release-version.mjs', import.meta.url));
const root = dirname(dirname(script));

test('public date, package versions and native build number stay in sync', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mcr-calver-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src-tauri'));
  for (const f of ['VERSION', 'package.json', 'package-lock.json', 'src-tauri/tauri.conf.json',
    'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'src-tauri/Info.plist']) {
    cpSync(join(root, f), join(dir, f));
  }
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
  const read = f => readFileSync(join(dir, f), 'utf8');

  for (const version of ['202802.29.2', '202701.03.1']) {
    assert.equal(run(version).status, 0);
    assert.equal(run('--check', version).status, 0);
  }
  assert.equal(read('VERSION'), '202701.03.1\n');
  assert.equal(JSON.parse(read('package.json')).version, '202701.3.1');
  assert.match(read('src-tauri/Info.plist'), /<string>325\.3\.1<\/string>/);

  for (const invalid of ['202702.29.1', '202701.3.1', '202613.01.1', '202701.03.0', '202701.03.01', '202701.03.100']) {
    assert.notEqual(run(invalid).status, 0, invalid);
  }
  assert.equal(run('--check', '202701.03.1').status, 0);
  writeFileSync(join(dir, 'package.json'), read('package.json').replace('202701.3.1', '202701.3.2'));
  assert.notEqual(run('--check', '202701.03.1').status, 0);
});

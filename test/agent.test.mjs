import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { infoHash } from '../src/torrent.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const movies = [
  {
    title: 'Example',
    year: 2001,
    torrents: [
      { quality: '720p', hash: 'e'.repeat(40), seeds: 9, size_bytes: 100 },
      { quality: '1080p', hash: 'a'.repeat(40), seeds: 15, size_bytes: 300 },
    ],
  },
];
function run(...args) {
  const catalog = { status: 'ok', data: { movie_count: 1, movies } };
  const setup = 'globalThis.fetch = async () => Response.json(' + JSON.stringify(catalog) + ');';
  const result = spawnSync(
    process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(setup), cli, ...args, '--json'],
    { encoding: 'utf8', timeout: 5000 },
  );
  assert.ifError(result.error);
  return result;
}

test('ranked, top, numbered and stable-ID selections agree', () => {
  const rows = JSON.parse(run('search', 'Example').stdout);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].quality, '1080p');
  assert.equal(JSON.parse(run('download', 'Example', '--top', '--dry-run').stdout).hash, rows[0].hash);
  const pick = JSON.parse(run('download', 'Example', '--pick', '2', '--dry-run').stdout);
  assert.equal(pick.hash, rows[1].hash);
  assert.equal(JSON.parse(run('download', pick.hash, '--dry-run').stdout).hash, pick.hash);
});
test('out-of-range and conflicting picks never start a transfer', () => {
  for (const flags of [
    ['--pick', '0'],
    ['--pick', '3'],
    ['--top', '--pick', '2'],
  ]) {
    const result = run('download', 'Example', ...flags);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(JSON.parse(result.stderr).error);
  }
});
test('magnet inputs only carry their validated info hash to the engine', () => {
  assert.equal(infoHash('magnet:?xt=urn:btih:' + 'C'.repeat(40) + '&dn=test'), 'c'.repeat(40));
  assert.throws(() => infoHash('magnet:?xt=urn:btih:bad'));
});
test('dry run never prints signed URL query parameters', () => {
  const out = run('download', 'https://example.org/test.mp4?token=example', '--dry-run');
  assert.equal(out.status, 0);
  assert.equal(out.stdout.includes('token'), false);
  assert.equal(JSON.parse(out.stdout).title, 'test.mp4');
});

test('implicit downloads reject fuzzy titles and validate input before creating a job', () => {
  for (const args of [
    ['download', 'Exam'],
    ['download', 'https://example.org/a', 'https://example.org/b'],
    ['download', 'https://example.org/a', '--name', '../file', '--dry-run'],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.ok(JSON.parse(result.stderr).error);
  }
  assert.equal(JSON.parse(run('download', 'Exam', '--top', '--dry-run').stdout).exact, false);
});

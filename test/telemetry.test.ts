import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as telemetry from '../src/telemetry.js';
import type { Payload } from '../src/telemetry.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const MODULE = fileURLToPath(new URL('../src/telemetry.js', import.meta.url));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMMON = ['app_version', 'release_channel', 'platform', 'os_major', 'session_id', 'engagement_time_msec'];

function temporary(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'krafta telemetry '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Patch only a temporary compiled copy: enabled-path tests still work with an empty source secret.
function installedCopy(t: TestContext, secret = 'test-only-secret', cli = false): string {
  const pkg = temporary(t);
  mkdirSync(path.join(pkg, 'dist', 'src'), { recursive: true });
  cpSync(path.join(REPO, 'package.json'), path.join(pkg, 'package.json'));
  if (cli) {
    for (const name of ['dist/src', 'dist/bin', 'skills']) {
      cpSync(path.join(REPO, name), path.join(pkg, name), { recursive: true });
    }
    symlinkSync(path.join(REPO, 'node_modules'), path.join(pkg, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  }
  const source = readFileSync(MODULE, 'utf8');
  const secretLine = /^export const GA4_API_SECRET = .*;$/m;
  assert.match(source, secretLine);
  writeFileSync(path.join(pkg, 'dist', 'src', 'telemetry.js'), source.replace(secretLine, `export const GA4_API_SECRET = ${JSON.stringify(secret)};`));
  // NODE_OPTIONS is inherited by detached senders too. Even a broken OUT path cannot use the network.
  writeFileSync(path.join(pkg, 'no-network.mjs'), "globalThis.fetch = () => { throw new Error('Network disabled in telemetry tests'); };\n");
  return pkg;
}

function userEnv(pkg: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ['CI', 'NODE_ENV', 'NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'DO_NOT_TRACK', 'KRAFTA_TELEMETRY', 'KRAFTA_TELEMETRY_DEBUG', 'KRAFTA_TELEMETRY_OUT', 'KRAFTA_STATE_DIR']) delete env[key];
  return {
    ...env,
    NODE_OPTIONS: `--import=${pathToFileURL(path.join(pkg, 'no-network.mjs')).href}`,
    KRAFTA_STATE_DIR: path.join(pkg, 'state'),
    KRAFTA_TELEMETRY_OUT: path.join(pkg, 'events.jsonl'),
    ...extra,
  };
}

function runNode(pkg: string, args: string[], extra: NodeJS.ProcessEnv = {}, cwd = pkg) {
  const result = spawnSync(process.execPath, args, { cwd, env: userEnv(pkg, extra), encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function runTrack(pkg: string, extra: NodeJS.ProcessEnv = {}) {
  const url = pathToFileURL(path.join(pkg, 'dist', 'src', 'telemetry.js')).href;
  const result = runNode(pkg, ['--input-type=module', '-e', `
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    let spawns = 0;
    for (const name of ['spawn', 'spawnSync']) {
      const original = cp[name];
      cp[name] = (...args) => { spawns++; return original(...args); };
    }
    syncBuiltinESMExports();
    const telemetry = await import(${JSON.stringify(url)});
    const sent = telemetry.track('command_used', { cmd: 'scan', result: 'pass' });
    const notice = telemetry.consumeNotice();
    console.log(JSON.stringify({ sent, notice, spawns }));
  `], extra);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as { sent: boolean; notice: string | null; spawns: number };
}

function readEvents(file: string): Payload[] {
  if (!existsSync(file)) return [];
  const raw = readFileSync(file, 'utf8').trim();
  return raw ? raw.split('\n').map(line => JSON.parse(line) as Payload) : [];
}

async function waitForCount(file: string, count: number): Promise<Payload[]> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const events = readEvents(file);
    if (events.length >= count) return events;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  return readEvents(file);
}

test('telemetry payload shape, common fields and GA4 name/value limits', () => {
  assert.equal(telemetry.GA4_MEASUREMENT_ID, 'G-T4XDWQQQJ3');
  for (const debug of [false, true]) {
    const url = new URL(telemetry.endpoint(debug));
    assert.equal(url.origin, 'https://www.google-analytics.com');
    assert.equal(url.pathname, debug ? '/debug/mp/collect' : '/mp/collect');
    assert.equal(url.searchParams.get('measurement_id'), telemetry.GA4_MEASUREMENT_ID);
    assert.equal(url.searchParams.get('api_secret'), telemetry.GA4_API_SECRET);
  }
  for (const name of ['', 'has.dot', 'Upper', '1event', 'a'.repeat(41)]) {
    assert.equal(telemetry.buildPayload(name, {}, { clientId: 'c1' }), null);
  }
  assert.equal(telemetry.buildPayload('command_used'), null);
  assert.equal(telemetry.buildPayload('command_used', {}, { clientId: '' }), null);

  const params: Record<string, unknown> = {
    'bad-key': 'x', 'bad.key': 'x', UpperKey: 'x',
    long_val: 'z'.repeat(150), ok_num: 42, bad_nan: NaN, bad_inf: Infinity,
    bad_bool: true, bad_obj: { a: 1 }, bad_array: [], bad_null: null,
    app_version: 'spoofed', engagement_time_msec: 999,
  };
  for (let i = 0; i < 30; i++) params[`extra_${i}`] = `v${i}`;
  const payload = telemetry.buildPayload('command_used', params, {
    clientId: '11111111-1111-4111-8111-111111111111', version: '0.2.0-beta.1',
    platform: 'darwin', osMajor: '24', sessionId: '1700000000',
  });
  assert.ok(payload);
  assert.equal(payload.client_id, '11111111-1111-4111-8111-111111111111');
  assert.deepEqual(payload.user_properties, {
    app_version: { value: '0.2.0-beta.1' }, release_channel: { value: 'beta' },
    platform: { value: 'darwin' }, os_major: { value: '24' },
  });
  assert.equal(payload.events.length, 1);
  assert.equal(payload.events[0].name, 'command_used');
  const p = payload.events[0].params;
  assert.deepEqual(Object.fromEntries(COMMON.map(key => [key, p[key]])), {
    app_version: '0.2.0-beta.1', release_channel: 'beta', platform: 'darwin',
    os_major: '24', session_id: '1700000000', engagement_time_msec: 1,
  });
  assert.equal(p.long_val, 'z'.repeat(100));
  assert.equal(p.ok_num, 42);
  for (const key of ['bad-key', 'bad.key', 'UpperKey', 'bad_nan', 'bad_inf', 'bad_bool', 'bad_obj', 'bad_array', 'bad_null']) assert.equal(key in p, false);
  assert.equal(Object.keys(p).length, 25);
  for (const [key, value] of Object.entries(p)) {
    assert.match(key, /^[a-z][a-z0-9_]{0,39}$/);
    assert.ok((typeof value === 'string' && value.length <= 100) || (typeof value === 'number' && Number.isFinite(value)));
  }
  assert.equal(telemetry.releaseChannel('0.2.0'), 'stable');
  assert.equal(telemetry.releaseChannel('0.2.0-rc.1'), 'beta');
});

test('telemetry reads package version and recognizes git files and directories', t => {
  const root = temporary(t);
  assert.equal(telemetry.readVersion(root), '0.0.0');
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: ' 1.2.3-beta.1 ' }));
  assert.equal(telemetry.readVersion(root), '1.2.3-beta.1');
  assert.equal(telemetry.isEnabled({}, root), true);
  writeFileSync(path.join(root, '.git'), 'gitdir: /unused\n');
  assert.equal(telemetry.isNotAUser({}, root), true);
  assert.equal(telemetry.isEnabled({}, root), false);
  assert.equal(telemetry.isEnabled({ KRAFTA_TELEMETRY_DEBUG: '1' }, root), true);
  rmSync(path.join(root, '.git'));
  mkdirSync(path.join(root, '.git'));
  assert.equal(telemetry.isNotAUser({}, root), true);
  writeFileSync(path.join(root, 'package.json'), '{');
  assert.equal(telemetry.readVersion(root), '0.0.0');
});

test('empty secret is a no-op even with debug and OUT enabled', t => {
  const pkg = installedCopy(t, '');
  for (const debug of ['', '1']) {
    assert.deepEqual(runTrack(pkg, { KRAFTA_TELEMETRY_DEBUG: debug }), { sent: false, notice: null, spawns: 0 });
    assert.equal(existsSync(path.join(pkg, 'state')), false);
    assert.equal(existsSync(path.join(pkg, 'events.jsonl')), false);
  }
});

test('opt-out variables beat debug and cause no state, spawn or notice', t => {
  const pkg = installedCopy(t);
  const cases: NodeJS.ProcessEnv[] = [
    { KRAFTA_TELEMETRY: '0' }, { KRAFTA_TELEMETRY: 'false' }, { KRAFTA_TELEMETRY: ' OFF ' },
    { DO_NOT_TRACK: '1' }, { DO_NOT_TRACK: ' True ' },
  ];
  for (const extra of cases) {
    assert.equal(telemetry.isOptedOut(extra), true);
    for (const debug of ['', '1']) {
      assert.deepEqual(runTrack(pkg, { ...extra, KRAFTA_TELEMETRY_DEBUG: debug }), { sent: false, notice: null, spawns: 0 });
      assert.equal(existsSync(path.join(pkg, 'state')), false);
      assert.equal(existsSync(path.join(pkg, 'events.jsonl')), false);
    }
  }
  assert.equal(telemetry.isOptedOut({ KRAFTA_TELEMETRY: '1', DO_NOT_TRACK: '0' }), false);
});

test('CI, test runners and local checkouts are gated; debug lifts only those gates', t => {
  const pkg = installedCopy(t);
  for (const extra of [{ CI: '1' }, { CI: '0' }, { NODE_ENV: 'test' }, { NODE_TEST_CONTEXT: 'child-v8' }]) {
    assert.deepEqual(runTrack(pkg, extra), { sent: false, notice: null, spawns: 0 });
    assert.equal(existsSync(path.join(pkg, 'state')), false);
    assert.equal(existsSync(path.join(pkg, 'events.jsonl')), false);
  }
  writeFileSync(path.join(pkg, '.git'), 'gitdir: /unused\n');
  assert.deepEqual(runTrack(pkg), { sent: false, notice: null, spawns: 0 });
  assert.equal(existsSync(path.join(pkg, 'state')), false);
  assert.equal(existsSync(path.join(pkg, 'events.jsonl')), false);
  const debug = runTrack(pkg, { CI: '1', NODE_ENV: 'test', NODE_TEST_CONTEXT: 'child-v8', KRAFTA_TELEMETRY_DEBUG: '1' });
  assert.deepEqual(debug, { sent: true, notice: telemetry.NOTICE, spawns: 1 });
  assert.equal(readEvents(path.join(pkg, 'events.jsonl')).length, 1);
});

test('detached sender uses OUT, persists a random ID, preserves state and consumes notice once', async t => {
  const pkg = installedCopy(t);
  const state = path.join(pkg, 'state');
  mkdirSync(state);
  writeFileSync(path.join(state, 'state.json'), JSON.stringify({ kept: 'value', telemetry: { kept: true } }));
  assert.deepEqual(runTrack(pkg), { sent: true, notice: telemetry.NOTICE, spawns: 1 });
  assert.deepEqual(runTrack(pkg), { sent: true, notice: null, spawns: 1 });
  const file = path.join(pkg, 'events.jsonl');
  const events = await waitForCount(file, 2);
  assert.equal(events.length, 2);
  assert.match(events[0].client_id, UUID_RE);
  assert.equal(events[0].client_id, events[1].client_id);
  const raw = JSON.parse(readFileSync(path.join(state, 'state.json'), 'utf8')) as { kept: string; telemetry: { kept: boolean; clientId: string; noticeShown: boolean } };
  assert.deepEqual(raw, { kept: 'value', telemetry: { kept: true, clientId: events[0].client_id, noticeShown: true } });
  for (const event of events) {
    assert.deepEqual(Object.keys(event).sort(), ['client_id', 'events', 'user_properties']);
    assert.equal(event.events.length, 1);
    assert.equal(event.events[0].name, 'command_used');
    assert.equal(event.events[0].params.app_version, telemetry.readVersion(REPO));
    assert.deepEqual(Object.keys(event.events[0].params).sort(), [...COMMON, 'cmd', 'result'].sort());
    assert.equal(event.events[0].params.cmd, 'scan');
    assert.equal(event.events[0].params.result, 'pass');
  }
  assert.equal(JSON.stringify(events).includes(pkg), false);
});

test('ESM sender runs only directly, appends to OUT and swallows malformed payload and sink errors', t => {
  const pkg = installedCopy(t);
  const module = path.join(pkg, 'dist', 'src', 'telemetry.js');
  const payload = telemetry.buildPayload('command_used', { cmd: 'check', result: 'findings' }, { clientId: 'c1' });
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64');
  writeFileSync(path.join(pkg, 'import-only.mjs'), "import './dist/src/telemetry.js';\n");
  assert.equal(runNode(pkg, [path.join(pkg, 'import-only.mjs'), 'send', encoded]).status, 0);
  assert.equal(existsSync(path.join(pkg, 'events.jsonl')), false);
  for (const flags of [[], ['--debug']]) {
    const result = runNode(pkg, [module, 'send', encoded, ...flags]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  }
  assert.deepEqual(readEvents(path.join(pkg, 'events.jsonl')), [payload, payload]);
  const malformed = runNode(pkg, [module, 'send', 'not-json']);
  assert.equal(malformed.status, 0);
  assert.equal(malformed.stderr, '');
  const failed = runNode(pkg, [module, 'send', encoded, '--debug'], { KRAFTA_TELEMETRY_OUT: path.join(pkg, 'missing', 'events.jsonl') });
  assert.equal(failed.status, 0);
  assert.match(failed.stderr, /telemetry debug error:/);
  assert.equal(readEvents(path.join(pkg, 'events.jsonl')).length, 2);
});

test('CLI sends one command/result event at exit and keeps help, unknown commands and JSON clean', async t => {
  const pkg = installedCopy(t, 'test-only-secret', true);
  const cwd = path.join(pkg, 'project');
  mkdirSync(cwd);
  writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ name: 'private-project' }));
  const bin = path.join(pkg, 'dist', 'bin', 'krafta.js');
  const out = path.join(pkg, 'events.jsonl');
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}) => runNode(pkg, [bin, ...args], extra, cwd);
  for (const args of [[], ['--help'], ['-h'], ['--version'], ['-v'], ['scan', '--help'], ['unknown'], ['constructor'], ['__proto__']]) {
    const result = run(args);
    assert.equal(result.status, !args.length || ['unknown', 'constructor', '__proto__'].includes(args[0]) ? 2 : 0, result.stderr);
    assert.equal(result.stderr.includes(telemetry.NOTICE), false);
  }
  assert.equal(existsSync(out), false);
  assert.equal(existsSync(path.join(pkg, 'state')), false);

  const fixtures = path.join(REPO, 'test', 'fixtures', 'scan');
  const cases = [
    { args: ['scan', fixtures, '--fail-on', 'never', '--json'], code: 0, result: 'pass' },
    { args: ['scan', fixtures, '--json'], code: 1, result: 'findings' },
    { args: ['init', '--skill'], code: 0, result: 'pass' },
    { args: ['skill'], code: 0, result: 'pass' },
    { args: ['check', 'https://private.example/project', '--ready', '[data-private]', '--invalid'], code: 2, result: 'error' },
    { args: ['audit', 'secret.html', '--out'], code: 2, result: 'error' },
    { args: ['tile', 'secret.txt'], code: 2, result: 'error' },
    { args: ['scan', '--scanners', 'invalid'], code: 2, result: 'error' },
  ];
  for (const [i, entry] of cases.entries()) {
    const result = run(entry.args);
    assert.equal(result.status, entry.code, result.stderr);
    assert.equal(result.stderr.split(telemetry.NOTICE).length - 1, i === 0 ? 1 : 0);
    assert.equal(result.stdout.includes(telemetry.NOTICE), false);
    if (entry.args.includes('--json')) assert.ok(JSON.parse(result.stdout));
    assert.equal((await waitForCount(out, i + 1)).length, i + 1);
  }
  await new Promise(resolve => setTimeout(resolve, 150));
  const events = readEvents(out);
  assert.equal(events.length, cases.length);
  assert.equal(new Set(events.map(event => event.client_id)).size, 1);
  assert.deepEqual(events.map(event => {
    assert.equal(event.events.length, 1);
    assert.deepEqual(Object.keys(event.events[0].params).sort(), [...COMMON, 'cmd', 'result'].sort());
    return { name: event.events[0].name, cmd: event.events[0].params.cmd, result: event.events[0].params.result };
  }), cases.map(entry => ({ name: 'command_used', cmd: entry.args[0], result: entry.result })));
  const raw = JSON.stringify(events);
  for (const value of [cwd, fixtures, 'private-project', 'private.example', '[data-private]', 'secret.html', 'secret.txt', 'theme/mix']) assert.equal(raw.includes(value), false);

  const disabledState = path.join(pkg, 'opt-out-state');
  const disabledOut = path.join(pkg, 'opt-out.jsonl');
  const disabled = run(['scan', fixtures, '--json'], {
    KRAFTA_TELEMETRY: '0', KRAFTA_TELEMETRY_DEBUG: '1', KRAFTA_STATE_DIR: disabledState, KRAFTA_TELEMETRY_OUT: disabledOut,
  });
  assert.equal(disabled.status, 1);
  assert.ok(JSON.parse(disabled.stdout));
  assert.equal(disabled.stderr.includes(telemetry.NOTICE), false);
  assert.equal(existsSync(disabledState), false);
  assert.equal(existsSync(disabledOut), false);
});

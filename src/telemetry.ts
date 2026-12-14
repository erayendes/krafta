// Anonymous GA4 Measurement Protocol telemetry, adapted from madenci.
// track() starts a detached child that performs one POST and exits.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, release } from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const GA4_MEASUREMENT_ID = 'G-T4XDWQQQJ3';
export const GA4_API_SECRET = 'ZefEFCBfQUGhxh4kvYltBQ';

export const NOTICE =
  'krafta collects anonymous usage data: version, command name and result. It never sends URLs, paths or page contents. ' +
  'Turn it off with KRAFTA_TELEMETRY=0. Details: https://github.com/erayendes/krafta#telemetry';

// Compiled modules live in dist/src; package.json and .git are at the package root.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FILE = fileURLToPath(import.meta.url);
const IDENT = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_PARAMS = 25;
const MAX_STR = 100;
const OPT_OUT_FALSE = new Set(['0', 'false', 'off']);
const OPT_OUT_TRUE = new Set(['1', 'true']);

export interface Payload {
  client_id: string;
  user_properties: Record<string, { value: string }>;
  events: { name: string; params: Record<string, string | number> }[];
}

interface PayloadOptions {
  clientId?: string;
  version?: string;
  root?: string;
  platform?: string;
  osMajor?: string;
  sessionId?: string;
}

export function isOptedOut(env: NodeJS.ProcessEnv = process.env): boolean {
  const setting = String(env.KRAFTA_TELEMETRY || '').trim().toLowerCase();
  const dnt = String(env.DO_NOT_TRACK || '').trim().toLowerCase();
  return OPT_OUT_FALSE.has(setting) || OPT_OUT_TRUE.has(dnt);
}

export function isDebug(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.KRAFTA_TELEMETRY_DEBUG || '').trim() === '1';
}

export function isNotAUser(env: NodeJS.ProcessEnv = process.env, root = ROOT): boolean {
  if (env.CI || env.NODE_ENV === 'test' || env.NODE_TEST_CONTEXT) return true;
  try { return existsSync(path.join(root, '.git')); }
  catch { return false; }
}

export function isEnabled(env: NodeJS.ProcessEnv = process.env, root = ROOT): boolean {
  if (isOptedOut(env)) return false;
  if (isDebug(env)) return true;
  return !isNotAUser(env, root);
}

function stateFilePath(env: NodeJS.ProcessEnv): string {
  const dir = env.KRAFTA_STATE_DIR ||
    (process.platform === 'win32'
      ? path.join(env.APPDATA || path.join(homedir(), 'AppData', 'Roaming'), 'krafta')
      : path.join(env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'krafta'));
  return path.join(dir, 'state.json');
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readRawState(file: string): Record<string, unknown> {
  try { return record(JSON.parse(readFileSync(file, 'utf8'))); }
  catch { return {}; }
}

function writeRawState(file: string, state: Record<string, unknown>): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state) + '\n');
}

function getClientId(env: NodeJS.ProcessEnv = process.env): string {
  const file = stateFilePath(env);
  const raw = readRawState(file);
  const tel = record(raw.telemetry);
  if (typeof tel.clientId === 'string' && tel.clientId) return tel.clientId;
  const clientId = randomUUID();
  try {
    writeRawState(file, { ...raw, telemetry: { ...tel, clientId, noticeShown: Boolean(tel.noticeShown) } });
  } catch { /* Telemetry must not fail the command. */ }
  return clientId;
}

export function consumeNotice(env: NodeJS.ProcessEnv = process.env, root = ROOT): string | null {
  if (!GA4_API_SECRET || !isEnabled(env, root)) return null;
  const file = stateFilePath(env);
  const raw = readRawState(file);
  const tel = record(raw.telemetry);
  if (tel.noticeShown) return null;
  const clientId = (typeof tel.clientId === 'string' && tel.clientId) || randomUUID();
  try {
    writeRawState(file, { ...raw, telemetry: { ...tel, clientId, noticeShown: true } });
  } catch { /* Telemetry must not fail the command. */ }
  return NOTICE;
}

export function readVersion(root = ROOT): string {
  try {
    const pkg = record(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')));
    if (typeof pkg.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch { /* Use the fallback for an unreadable package. */ }
  return '0.0.0';
}

export function releaseChannel(version: string): string {
  return version.includes('-') ? 'beta' : 'stable';
}

export function endpoint(debug = false): string {
  const base = debug
    ? 'https://www.google-analytics.com/debug/mp/collect'
    : 'https://www.google-analytics.com/mp/collect';
  return `${base}?measurement_id=${encodeURIComponent(GA4_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(GA4_API_SECRET)}`;
}

export function buildPayload(name: string, params: Record<string, unknown> = {}, opts: PayloadOptions = {}): Payload | null {
  if (typeof name !== 'string' || !IDENT.test(name)) return null;
  const clientId = opts.clientId;
  if (typeof clientId !== 'string' || !clientId) return null;

  const version = String(opts.version || readVersion(opts.root)).slice(0, MAX_STR);
  const channel = releaseChannel(version);
  const platform = String(opts.platform || process.platform).slice(0, MAX_STR);
  const osMajor = String(opts.osMajor || release().split('.')[0] || '0').slice(0, MAX_STR);
  const sessionId = String(opts.sessionId || Math.floor(Date.now() / 1000)).slice(0, MAX_STR);
  const merged: Record<string, string | number> = {
    app_version: version,
    release_channel: channel,
    platform,
    os_major: osMajor,
    session_id: sessionId,
    engagement_time_msec: 1,
  };

  if (params && typeof params === 'object') {
    for (const [key, value] of Object.entries(params)) {
      if (Object.keys(merged).length >= MAX_PARAMS) break;
      if (!IDENT.test(key) || Object.hasOwn(merged, key)) continue;
      if (typeof value === 'string') merged[key] = value.slice(0, MAX_STR);
      else if (typeof value === 'number' && Number.isFinite(value)) merged[key] = value;
    }
  }

  return {
    client_id: clientId,
    user_properties: {
      app_version: { value: version },
      release_channel: { value: channel },
      platform: { value: platform },
      os_major: { value: osMajor },
    },
    events: [{ name, params: merged }],
  };
}

export function track(name: string, params: Record<string, unknown> = {}): boolean {
  try {
    if (!GA4_API_SECRET || !isEnabled()) return false;
    const payload = buildPayload(name, params, { clientId: getClientId() });
    if (!payload) return false;
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    if (isDebug()) {
      const child = spawnSync(process.execPath, [FILE, 'send', encoded, '--debug'], {
        stdio: ['ignore', 'ignore', 'inherit'],
        timeout: 3000,
        windowsHide: true,
      });
      if (child.error) return false;
    } else {
      const child = spawn(process.execPath, [FILE, 'send', encoded], {
        stdio: 'ignore',
        detached: true,
        windowsHide: true,
      });
      child.on('error', () => { /* Never turn a delivery failure into a CLI error. */ });
      child.unref();
    }
    return true;
  } catch { return false; }
}

async function send(encoded: string, debug = false): Promise<void> {
  try {
    const payload: unknown = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    if (process.env.KRAFTA_TELEMETRY_OUT) {
      appendFileSync(process.env.KRAFTA_TELEMETRY_OUT, JSON.stringify(payload) + '\n');
      return;
    }
    const res = await fetch(endpoint(debug), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1500),
    });
    if (debug) {
      const data = record(await res.json());
      process.stderr.write(JSON.stringify(data.validationMessages || []) + '\n');
    }
  } catch (error) {
    if (debug) process.stderr.write(`telemetry debug error: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

function isDirectRun(): boolean {
  try {
    return !!process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
  } catch { return false; }
}

if (process.argv[2] === 'send' && process.argv[3] && isDirectRun()) {
  await send(process.argv[3], process.argv.includes('--debug'));
  process.exit(0);
}

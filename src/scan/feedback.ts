import type { ScanHit, SourceFile } from './types.js';
import { isComment } from './files.js';

// UNUserNotificationCenter only; HealthKit's requestAuthorization takes toShare:.
const SW_NOTIFY_ASK = /\brequestAuthorization\(\s*options:/;
const SW_APP_ENTRY = /@main\b|didFinishLaunchingWithOptions/;
const SW_LAUNCH = /\binit\(\)|didFinishLaunching|\.onAppear|\.task\b/;
const SW_PLAYBACK = /setCategory\(\s*(?:AVAudioSession\.Category)?\.playback\b/;
const KT_NOTIFY_ASK = /POST_NOTIFICATIONS/;
const KT_ASK_CALL = /\.launch\(|requestPermissions\(/;
const KT_LAUNCH = /\bonCreate\(|LaunchedEffect\(\s*(?:Unit|true)\s*\)/;
const KT_LONG_PRESS = /HapticFeedbackType\.LongPress/;
const KT_CLICK = /\bclickable\b|\bonClick\b/;
const KT_LONG_CLICK = /onLongClick|onLongPress/;
const WEB_NOTIFY_ASK = /Notification\.requestPermission\(/;
const WEB_LAUNCH = /useEffect\(|onMount\(|DOMContentLoaded|window\.onload|addEventListener\(\s*['"]load/;
const WEB_HANDLER = /\bon[A-Z]\w*=|\bon:click|@click/;
const WEB_VIBRATE = /navigator\.vibrate\(/;

const before = (lines: string[], i: number, n: number) => lines.slice(Math.max(0, i - n), i + 1).join('\n');

// Static leads for haptics, sound and notifications. Confirm each one on a device:
// the silent switch, system haptics off, and a fresh install that has not been asked yet.
export function scanFeedback(files: SourceFile[]): ScanHit[] {
  const hits: ScanHit[] = [];
  for (const file of files) {
    const { lines, ext } = file;
    const swift = ext === '.swift', kotlin = ext === '.kt' || ext === '.kts';
    const web = ['.tsx', '.jsx', '.html', '.vue', '.svelte', '.astro'].includes(ext);
    if (!swift && !kotlin && !web) continue;
    const appEntry = swift && lines.some(l => SW_APP_ENTRY.test(l));
    lines.forEach((line, i) => {
      if (isComment(line)) return;
      const hit = (severity: ScanHit['severity'], rule: string, message: string) => hits.push({ severity, rule, file: file.rel, line: i + 1, snippet: line.trim().slice(0, 140), message });
      const atLaunch = 'Notification permission is asked at launch, before the user knows why. Ask when they turn on something that needs it, such as a reminder.';
      if (swift && appEntry && SW_NOTIFY_ASK.test(line) && SW_LAUNCH.test(before(lines, i, 3))) hit('warn', 'feedback/notification-at-launch', atLaunch);
      if (kotlin && KT_NOTIFY_ASK.test(line) && KT_ASK_CALL.test(line) && KT_LAUNCH.test(before(lines, i, 6))) hit('warn', 'feedback/notification-at-launch', atLaunch);
      if (web && WEB_NOTIFY_ASK.test(line) && !WEB_HANDLER.test(line) && WEB_LAUNCH.test(before(lines, i, 2))) hit('warn', 'feedback/notification-at-launch', atLaunch);
      if (swift && SW_PLAYBACK.test(line))
        hit('info', 'feedback/sound-ignores-silent', 'The .playback category plays through the silent switch and stops other audio. Interface sounds belong in .ambient; keep .playback for media the user started.');
      if (kotlin && KT_LONG_PRESS.test(line)) {
        const around = before(lines, i, 3);
        if (KT_CLICK.test(around) && !KT_LONG_CLICK.test(around))
          hits.push({ severity: 'info', rule: 'feedback/haptic-type', file: file.rel, line: i + 1, snippet: line.trim().slice(0, 140), message: 'LongPress haptic on a plain click. Use the type that names the event (Compose 1.8+: Confirm, Reject, ContextClick, SegmentTick) or none.' });
      }
      if (web && WEB_VIBRATE.test(line))
        hit('info', 'feedback/vibrate-only', 'navigator.vibrate does nothing in Safari on iPhone. Make sure the change is also visible on screen.');
    });
  }
  return hits;
}

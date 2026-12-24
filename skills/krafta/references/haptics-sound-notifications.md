# Haptics, sound and notifications

Feedback the user feels or hears, and messages that arrive when the app is closed. None of it shows in a screenshot, so the gate cannot measure it: use `npx krafta scan --scanners feedback` for leads, then check on a real device. The simulator plays no haptics.

## Which event gets what
Feedback follows a visible change at the same moment. It is never the only signal: iPads, Macs, many Android phones and users who turned haptics or sound off get nothing.

| Event | iOS (SwiftUI `.sensoryFeedback` / UIKit generator) | Android (`HapticFeedbackConstants` / Compose `HapticFeedbackType`) | Sound |
| --- | --- | --- | --- |
| A real result is confirmed (saved, sent, paid) | `.success` / `UINotificationFeedbackGenerator` `.success` | `CONFIRM` / `Confirm` | Only if the product has a sound identity |
| The action failed or input was rejected | `.error` | `REJECT` / `Reject` | Optional, never without the visible error |
| A step that needs care before it runs | `.warning` | none, or `REJECT` | No |
| A value moves one notch (picker, stepper, slider detent) | `.selection`, `.increase` / `.decrease` | `SEGMENT_TICK` / `SegmentTick` | No |
| A dragged item snaps into place | `.alignment` or `.impact(weight: .light)` | `GESTURE_END` / `GestureEnd` | No |
| A long press opens a menu | the system already does it | `LONG_PRESS` / `LongPress` | No |
| A toggle | `.impact(weight: .light)` if the control is custom | `TOGGLE_ON` / `TOGGLE_OFF` (API 34) | No |

- Many system controls already give their own haptic (pickers, pull to refresh, a full swipe action). Test before adding a second one.
- Fire `.success` only after the result is confirmed, never on tap. A success haptic before the request ends is a false claim, like a premature success message.
- No haptics on scrolling, on every keystroke, on screen changes or on app launch. Repeated feedback turns into noise and drains the battery.
- On Android, use `view.performHapticFeedback` or Compose `LocalHapticFeedback`, which follow the user's touch feedback setting. Direct `Vibrator` calls do not. The newer Compose types need Compose 1.8 or later; check the project's version.
- iOS feedback generators and `.sensoryFeedback` follow the System Haptics setting. Custom Core Haptics patterns need a check of `CHHapticEngine.capabilitiesForHardware().supportsHaptics` and a way to turn them off.

## Sound
- Interface sounds respect the silent switch: AVAudioSession category `.ambient` (also lets the user's music keep playing). `.playback` plays through the silent switch and stops other audio; keep it for media the user started.
- Sounds start off, or the app offers a clear setting to turn them off. No sound on launch, on every tap, or in a loop.
- Web: browsers block audio until the user interacts with the page; play interface sounds only in response to an action, and offer a mute control.

## Notifications
- **When to ask.** Ask when the user turns on something that needs it (a reminder, an order update), after a one-line reason in the app's own UI. Do not ask at launch or in onboarding before the user has seen value. Do not draw a fake system dialog.
- **iOS quiet start.** `.provisional` authorization delivers quietly to Notification Center without a prompt; the user keeps or turns them off from the first one.
- **Android 13+.** `POST_NOTIFICATIONS` is a runtime permission. Give each kind of notification its own channel with an honest importance, so users can turn one kind off without losing the rest.
- **Web.** Call `Notification.requestPermission()` only from a click. On iPhone, web push works only for a web app added to the Home Screen.
- **Denied is a state.** When permission is off, the feature that needs it says so and links to the system settings (iOS: `UIApplication.openNotificationSettingsURLString`). Do not ask again on every launch.
- **Each notification earns its place.** Would the user miss it if it did not arrive? Put the news in the first words, group related ones (`threadIdentifier`, Android groups), add actions only when they finish the task without opening the app, and clear badges the user has already seen.
- **Interruption level.** iOS `.timeSensitive` only for things that lose value within the hour, and it needs the entitlement. Marketing is never time-sensitive.
- Notification text follows the [microcopy](microcopy.md) rules, including the Turkish formality rules.

## Verify
- On a device: silent switch on and off, System Haptics off (iOS) or touch feedback off (Android), VoiceOver or TalkBack on, and an iPad or a phone without haptics.
- Fresh install: walk the path to the first permission request, then deny it and check the denied state.
- Notifications: lock screen, Notification Center, a Focus mode, grouping with three or more, and each action button.
- State what could not be checked, such as haptics in the simulator.

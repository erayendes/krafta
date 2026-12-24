import SwiftUI
import UserNotifications

@main
struct DemoApp: App {
    init() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        try? AVAudioSession.sharedInstance().setCategory(.playback)
    }
    var body: some Scene { WindowGroup { Text("Hi") } }
}

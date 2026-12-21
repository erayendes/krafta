import SwiftUI
import UserNotifications

struct RemindersToggle: View {
    var body: some View {
        Button("Turn on reminders") {
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) { _, _ in }
        }
        .onAppear { try? AVAudioSession.sharedInstance().setCategory(.ambient) }
    }
}

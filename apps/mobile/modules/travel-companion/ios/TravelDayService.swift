import ActivityKit
import ExpoModulesCore
import Foundation
import UserNotifications
import WidgetKit

enum TravelDayService {
  private static let identifiers = (0..<12).map { "travelbudget.journey.\($0)" }
  private static let center = UNUserNotificationCenter.current()
  private typealias Live = Activity<TravelMomentAttributes>

  static func capabilities() async -> [String: Any] {
    let status = await center.notificationSettings().authorizationStatus
    let pending = await center.pendingNotificationRequests()
    let available = JourneyPlan.cache != nil
    return [
      "widget": available,
      "live": available && ActivityAuthorizationInfo().areActivitiesEnabled,
      "running": Live.activities.contains { $0.activityState == .active && $0.content.state.start > Date() },
      "alerts": status == .authorized || status == .provisional || status == .ephemeral,
      "scheduled": pending.filter { identifiers.contains($0.identifier) }.count
    ]
  }

  static func requestAlerts() async throws -> Bool {
    try await center.requestAuthorization(options: [.alert, .sound])
  }

  private static func share(_ plan: JourneyPlan?) throws {
    guard let file = JourneyPlan.cache else {
      if plan?.widget == true { throw TravelDayError() }
      return
    }
    if let plan, plan.widget {
      try JSONEncoder().encode(plan.widgetPlan).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    } else if FileManager.default.fileExists(atPath: file.path) {
      try FileManager.default.removeItem(at: file)
    }
    WidgetCenter.shared.reloadTimelines(ofKind: JourneyPlan.kind)
  }

  static func clear() async throws {
    center.removePendingNotificationRequests(withIdentifiers: identifiers)
    center.removeDeliveredNotifications(withIdentifiers: identifiers)
    for activity in Live.activities {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
    try share(nil)
  }

  private static func syncLive(_ plan: JourneyPlan, startLive: Bool) async throws {
    let now = Date()
    let next = plan.entries.first { $0.date > now }
    var content: ActivityContent<TravelMomentAttributes.ContentState>?
    if let next, next.start == plan.liveUntil, next.date.timeIntervalSince(now) <= 8 * 3600 {
      let state = TravelMomentAttributes.ContentState(locale: plan.locale, start: next.date, departure: next.leave)
      content = ActivityContent(state: state, staleDate: next.date)
    }
    var kept = false
    for activity in Live.activities {
      if !kept, let content, activity.activityState == .active,
         activity.content.state.start == content.state.start {
        if activity.content.state != content.state { await activity.update(content) }
        kept = true
      } else {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
    // Never restart a dismissed activity from a background refresh.
    if !kept, startLive, plan.liveUntil != nil {
      guard let content, ActivityAuthorizationInfo().areActivitiesEnabled else { throw TravelDayError() }
      _ = try Live.request(attributes: TravelMomentAttributes(), content: content, pushType: nil)
    }
  }

  static func sync(_ json: String, startLive: Bool) async throws {
    let plan = try JSONDecoder().decode(JourneyPlan.self, from: Data(json.utf8))
    guard plan.valid else { throw TravelDayError() }
    let words = JourneyWords.select(plan.locale)
    do {
      try await syncLive(plan, startLive: startLive)
      try share(plan)
      center.removePendingNotificationRequests(withIdentifiers: identifiers)
      if startLive { center.removeDeliveredNotifications(withIdentifiers: identifiers) }
      for (index, item) in plan.entries.enumerated() {
        guard let fire = item.fire, fire > Date() else { continue }
        let content = UNMutableNotificationContent()
        content.title = words.next
        content.body = (item.leave == nil ? words.starts : words.leave) + " " + JourneyWords.clock(item.target)
        content.sound = .default
        // Floating wall time follows the device, as does the trip calendar.
        let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: fire)
        let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
        guard trigger.nextTriggerDate() != nil else { continue }
        try await center.add(UNNotificationRequest(identifier: identifiers[index], content: content, trigger: trigger))
      }
    } catch {
      try? await clear()
      throw error
    }
  }
}

private final class TravelDayError: Exception, @unchecked Sendable {
  override var reason: String { "Unable to update the selected day." }
}

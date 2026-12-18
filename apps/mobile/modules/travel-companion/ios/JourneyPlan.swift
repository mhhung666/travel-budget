import Foundation
import ActivityKit

/// Both targets compile this file. No trips, account IDs, routes, free text or credentials
/// are serialized into WidgetKit or ActivityKit. All instants are Unix milliseconds.
struct JourneyMoment: Codable, Hashable {
  let start: Double
  let departure: Double?
  let alert: Double?

  var date: Date { Date(timeIntervalSince1970: start / 1000) }
  var leave: Date? { departure.map { Date(timeIntervalSince1970: $0 / 1000) } }
  var fire: Date? { alert.map { Date(timeIntervalSince1970: $0 / 1000) } }
  var target: Date { leave ?? date }
}

struct JourneyPlan: Codable {
  let locale: String
  let widget: Bool
  let liveUntil: Double?
  let entries: [JourneyMoment]

  static let kind = "TravelDay"
  static var group: URL? {
    guard let id = Bundle.main.object(forInfoDictionaryKey: "TravelDayGroup") as? String else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id)
  }
  static var cache: URL? { group?.appendingPathComponent("day.json") }

  var valid: Bool {
    guard ["zh", "zh-CN", "jp", "en"].contains(locale),
          !entries.isEmpty, entries.count <= 12 else { return false }
    let calendar = Calendar.current
    return entries.allSatisfy { item in
      calendar.isDateInToday(item.date)
      && (item.leave.map { $0 < item.date && calendar.isDateInToday($0) } ?? true)
      && (item.fire.map { $0 <= item.target && calendar.isDateInToday($0) } ?? true)
    }
  }

  // Do not share notification times or Live Activity state with the home screen.
  var widgetPlan: JourneyPlan {
    JourneyPlan(locale: locale, widget: true, liveUntil: nil, entries: entries.map {
      JourneyMoment(start: $0.start, departure: $0.departure, alert: nil)
    })
  }
}

struct TravelMomentAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let locale: String
    let start: Date
    let departure: Date?
  }
}

struct JourneyWords {
  let next: String
  let leave: String
  let starts: String
  let open: String
  let description: String

  static var system: String {
    let tag = Locale.preferredLanguages.first ?? ""
    if tag.hasPrefix("ja") { return "jp" }
    if tag.hasPrefix("zh") { return tag.contains("Hans") || tag.contains("CN") ? "zh-CN" : "zh" }
    return "en"
  }

  static func select(_ locale: String) -> JourneyWords {
    switch locale {
    case "zh": return .init(next: "下一站", leave: "出發", starts: "開始", open: "開啟今日行程", description: "查看今天的下一站與出發時間。")
    case "zh-CN": return .init(next: "下一站", leave: "出发", starts: "开始", open: "打开今日行程", description: "查看今天的下一站和出发时间。")
    case "jp": return .init(next: "次の予定", leave: "出発", starts: "開始", open: "今日の行程を開く", description: "今日の次の予定と出発時刻を確認できます。")
    default: return .init(next: "Next stop", leave: "Leave", starts: "Start", open: "Open today’s itinerary", description: "See today’s next stop and departure time.")
    }
  }

  static func clock(_ date: Date) -> String {
    let time = Calendar.current.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", time.hour ?? 0, time.minute ?? 0)
  }
}

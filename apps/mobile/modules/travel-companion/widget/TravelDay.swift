import ActivityKit
import SwiftUI
import WidgetKit

private let home = URL(string: "travelbudget:///today")
private let ink = Color(red: 0.025, green: 0.28, blue: 0.25)
private let gold = Color(red: 1, green: 0.82, blue: 0.53)

private struct StopEntry: TimelineEntry {
  let date: Date
  let locale: String
  let stop: JourneyMoment?
}

private struct Stops: TimelineProvider {
  func placeholder(in context: Context) -> StopEntry {
    StopEntry(date: Date(), locale: JourneyWords.system, stop: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (StopEntry) -> Void) {
    completion(entries()[0])
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<StopEntry>) -> Void) {
    // The last entry deliberately contains no time. The app supplies a new day only after consent.
    completion(Timeline(entries: entries(), policy: .never))
  }

  private func entries() -> [StopEntry] {
    let now = Date()
    guard let file = JourneyPlan.cache, let data = try? Data(contentsOf: file),
          let plan = try? JSONDecoder().decode(JourneyPlan.self, from: data),
          plan.valid, plan.widget else {
      return [StopEntry(date: now, locale: JourneyWords.system, stop: nil)]
    }
    let changes = plan.entries.flatMap { [$0.leave, $0.date].compactMap { $0 } }.filter { $0 > now }
    return ([now] + Set(changes).sorted()).map { instant in
      StopEntry(date: instant, locale: plan.locale, stop: plan.entries.first { $0.date > instant })
    }
  }
}

private struct DayTile: View {
  let entry: StopEntry

  var body: some View {
    let words = JourneyWords.select(entry.locale)
    VStack(alignment: .leading, spacing: 6) {
      Label(words.next, systemImage: "ticket.fill")
        .font(.headline).foregroundColor(gold)
      Spacer(minLength: 0)
      if let stop = entry.stop {
        Text(JourneyWords.clock(stop.date))
          .font(.system(size: 36, weight: .semibold, design: .rounded)).monospacedDigit()
          .lineLimit(1).minimumScaleFactor(0.58).privacySensitive()
        if let leave = stop.leave, leave > entry.date {
          Label(words.leave + " " + JourneyWords.clock(leave), systemImage: "arrow.up.right")
            .privacySensitive()
        } else {
          Text(words.starts)
        }
      } else {
        Text(words.open).font(.headline)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .foregroundColor(.white).font(.subheadline)
    .minimumScaleFactor(0.72).lineLimit(2)
    .widgetURL(home)
  }
}

private struct DayWidget: Widget {
  var body: some WidgetConfiguration {
    let words = JourneyWords.select(JourneyWords.system)
    return StaticConfiguration(kind: JourneyPlan.kind, provider: Stops()) { entry in
      if #available(iOSApplicationExtension 17.0, *) {
        DayTile(entry: entry).containerBackground(for: .widget) { ink }
      } else {
        DayTile(entry: entry).padding().background(ink)
      }
    }
    .configurationDisplayName(words.next)
    .description(words.description)
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

private struct TimeLeft: View {
  let state: TravelMomentAttributes.ContentState
  let stale: Bool
  var body: some View {
    let now = Date()
    if stale || state.start <= now {
      Image(systemName: "checkmark")
    } else {
      Text(timerInterval: now...state.start, countsDown: true)
        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.65).privacySensitive()
    }
  }
}

private struct StopActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: TravelMomentAttributes.self) { context in
      let state = context.state
      let words = JourneyWords.select(state.locale)
      HStack(spacing: 12) {
        Image(systemName: "ticket.fill").foregroundColor(gold).font(.title2)
        if context.isStale {
          Text(words.open)
        } else {
          VStack(alignment: .leading, spacing: 4) {
            Text(words.next + " · " + JourneyWords.clock(state.start)).font(.headline)
            if let leave = state.departure {
              Text(words.leave + " " + JourneyWords.clock(leave)).font(.subheadline)
            }
          }.privacySensitive()
          Spacer(minLength: 2)
          TimeLeft(state: state, stale: context.isStale)
            .font(.title2.bold()).frame(maxWidth: 115).multilineTextAlignment(.trailing)
        }
      }
      .padding().foregroundColor(.white).activityBackgroundTint(ink)
      .activitySystemActionForegroundColor(.white).widgetURL(home)
    } dynamicIsland: { context in
      let state = context.state
      let words = JourneyWords.select(state.locale)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Label(words.next, systemImage: "ticket.fill").foregroundColor(gold)
        }
        DynamicIslandExpandedRegion(.trailing) {
          TimeLeft(state: state, stale: context.isStale).frame(maxWidth: 100)
        }
        DynamicIslandExpandedRegion(.bottom) {
          if context.isStale { Text(words.open) }
          else {
            HStack {
              if let leave = state.departure {
                Text(words.leave + " " + JourneyWords.clock(leave))
              }
              Spacer()
              Text(words.starts + " " + JourneyWords.clock(state.start))
            }.privacySensitive()
          }
        }
      } compactLeading: {
        Image(systemName: "ticket.fill").foregroundColor(gold)
      } compactTrailing: {
        TimeLeft(state: state, stale: context.isStale).frame(maxWidth: 58).multilineTextAlignment(.trailing)
      } minimal: {
        Image(systemName: context.isStale ? "checkmark" : "ticket.fill").foregroundColor(gold)
      }
      .keylineTint(gold).widgetURL(home)
    }
  }
}

@main
struct TravelWidgets: WidgetBundle {
  var body: some Widget {
    DayWidget()
    StopActivity()
  }
}

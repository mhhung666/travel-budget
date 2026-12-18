import ExpoModulesCore
import PDFKit
import UIKit

public class TravelCompanionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TravelCompanion")
    AsyncFunction("journeyCapabilities") { () async -> [String: Any] in
      await TravelDayService.capabilities()
    }
    AsyncFunction("requestJourneyAlerts") { () async throws -> Bool in
      try await TravelDayService.requestAlerts()
    }
    AsyncFunction("syncJourney") { (json: String, manual: Bool) async throws in
      try await TravelDayService.sync(json, startLive: manual)
    }
    AsyncFunction("clearJourney") { () async throws in
      try await TravelDayService.clear()
    }

    // Render just one bounded, inert page. No filesystem, WebView or external viewer.
    AsyncFunction("page") { (source: String, index: Int) throws -> [String: Any] in
      guard let bytes = Data(base64Encoded: source), bytes.count <= 8 * 1024 * 1024,
            let doc = PDFDocument(data: bytes), !doc.isLocked,
            index >= 0, index < doc.pageCount,
            let page = doc.page(at: index) else { throw InvalidTicket() }
      let rect = page.bounds(for: .cropBox)
      let edge = max(rect.width, rect.height)
      guard edge.isFinite, edge > 0 else { throw InvalidTicket() }
      let size = CGSize(width: max(1, 2048 * rect.width / edge), height: max(1, 2048 * rect.height / edge))
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      let image = UIGraphicsImageRenderer(size: size, format: format).image { output in
        let context = output.cgContext
        context.setFillColor(UIColor.white.cgColor)
        context.fill(CGRect(origin: .zero, size: size))
        context.translateBy(x: 0, y: size.height)
        context.scaleBy(x: 2048 / edge, y: -2048 / edge)
        context.translateBy(x: -rect.minX, y: -rect.minY)
        page.draw(with: .cropBox, to: context)
      }
      guard let png = image.pngData() else { throw InvalidTicket() }
      return ["png": png.base64EncodedString(), "count": doc.pageCount]
    }
  }
}

private final class InvalidTicket: Exception, @unchecked Sendable {
  override var reason: String { "Unable to read the selected page." }
}

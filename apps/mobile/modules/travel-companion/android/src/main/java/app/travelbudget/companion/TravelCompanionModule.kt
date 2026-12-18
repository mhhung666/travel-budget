package app.travelbudget.companion

import android.Manifest
import android.graphics.Bitmap
import android.os.Build
import expo.modules.kotlin.Promise
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import kotlin.math.max

class TravelCompanionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TravelCompanion")
    AsyncFunction("journeyCapabilities") {
      TravelDay.capabilities(requireNotNull(appContext.reactContext))
    }
    AsyncFunction("requestJourneyAlerts") { promise: Promise ->
      val context = requireNotNull(appContext.reactContext)
      if (Build.VERSION.SDK_INT < 33 || TravelDay.alerts(context)) {
        promise.resolve(TravelDay.alerts(context))
      } else {
        requireNotNull(appContext.permissions).askForPermissions(
          { promise.resolve(TravelDay.alerts(context)) }, Manifest.permission.POST_NOTIFICATIONS
        )
      }
    }
    AsyncFunction("syncJourney") { json: String, manual: Boolean ->
      TravelDay.sync(requireNotNull(appContext.reactContext), json, manual)
    }
    AsyncFunction("clearJourney") {
      TravelDay.clear(requireNotNull(appContext.reactContext))
    }
    AsyncFunction("page") { source: String, index: Int ->
      val bytes = Base64.decode(source, Base64.DEFAULT)
      require(bytes.size <= 8 * 1024 * 1024)
      val cache = requireNotNull(appContext.reactContext).cacheDir
      // PdfRenderer requires a seekable descriptor on all supported API levels.
      // Unlink the private temporary file BEFORE writing. No readable named
      // copy survives, even if the process exits while rendering a page.
      val temp = File.createTempFile("tb-ticket-", null, cache)
      RandomAccessFile(temp, "rw").use { raw ->
        check(temp.delete())
        raw.write(bytes)
        raw.seek(0)
        val descriptor = ParcelFileDescriptor.dup(raw.fd)
        val renderer = try {
          PdfRenderer(descriptor)
        } catch (failure: Exception) {
          descriptor.close()
          throw failure
        }
        renderer.use { pdf ->
          require(index in 0 until pdf.pageCount)
          pdf.openPage(index).use { page ->
            val edge = max(page.width, page.height)
            require(edge > 0)
            val scale = 2048.0 / edge
            val bitmap = Bitmap.createBitmap(
              max(1, (page.width * scale).toInt()),
              max(1, (page.height * scale).toInt()),
              Bitmap.Config.ARGB_8888
            )
            try {
              bitmap.eraseColor(Color.WHITE)
              page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
              val png = ByteArrayOutputStream()
              check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, png))
              mapOf("png" to Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP), "count" to pdf.pageCount)
            } finally {
              bitmap.recycle()
            }
          }
        }
      }
    }
  }
}

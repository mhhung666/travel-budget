package app.travelbudget.companion

import android.Manifest
import android.app.*
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.*
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.util.AtomicFile
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class DayWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    TravelDay.refresh(context)
  }
}

class DayAlarm : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // A time-zone change invalidates wall times. Only a fresh app read may rebuild them.
    if (intent.action == Intent.ACTION_TIMEZONE_CHANGED) TravelDay.clear(context)
    else TravelDay.refresh(context)
  }
}

private data class Moment(val start: Long, val departure: Long?, val alert: Long?) {
  val target get() = departure ?: start
}

private data class Plan(val locale: String, val widget: Boolean, val entries: List<Moment>) {
  fun strings(context: Context): Context {
    val locale = when (locale) {
      "zh" -> Locale.TAIWAN
      "zh-CN" -> Locale.CHINA
      "jp" -> Locale.JAPAN
      else -> Locale.US
    }
    return context.createConfigurationContext(Configuration(context.resources.configuration).apply {
      setLocale(locale)
    })
  }

  // Serialize only the allowlisted values, never the caller's original JSON.
  fun data(): ByteArray {
    val moments = JSONArray()
    for (item in entries) {
      moments.put(JSONObject().put("start", item.start).put("departure", item.departure).put("alert", item.alert))
    }
    return JSONObject().put("locale", locale).put("widget", widget)
      .put("zone", TimeZone.getDefault().id).put("entries", moments).toString().toByteArray()
  }

  companion object {
    fun parse(json: String): Plan {
      val input = JSONObject(json)
      val list = input.getJSONArray("entries")
      val locale = input.getString("locale")
      require(locale in setOf("zh", "zh-CN", "jp", "en") && list.length() in 1..12)
      require(!input.has("zone") || input.getString("zone") == TimeZone.getDefault().id)
      val day = SimpleDateFormat("yyyyMMdd", Locale.US)
      val today = day.format(Date())
      val entries = List(list.length()) { index ->
        val item = list.getJSONObject(index)
        val start = item.getLong("start")
        val leave = item.optLong("departure").takeIf { it > 0 }
        val alert = item.optLong("alert").takeIf { it > 0 }
        require(day.format(Date(start)) == today)
        require(leave == null || (leave < start && day.format(Date(leave)) == today))
        require(alert == null || (alert <= (leave ?: start) && day.format(Date(alert)) == today))
        Moment(start, leave, alert)
      }
      return Plan(locale, input.getBoolean("widget"), entries.sortedBy { it.start })
    }
  }
}

internal object TravelDay {
  private const val CHANNEL = "travelbudget.journey"
  private const val REQUEST = 30291
  private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "travel-day.json"))
  private fun read(context: Context): Plan? = runCatching {
    Plan.parse(String(file(context).readFully()))
  }.getOrNull()
  private fun write(context: Context, plan: Plan) {
    val destination = file(context)
    val output = destination.startWrite()
    try {
      output.write(plan.data())
      destination.finishWrite(output)
    } catch (error: Exception) {
      destination.failWrite(output)
      throw error
    }
  }

  private fun clock(ms: Long) = SimpleDateFormat("HH:mm", Locale.US).format(Date(ms))
  private fun alarm(context: Context, slot: Int) = PendingIntent.getBroadcast(
    context, REQUEST + slot, Intent(context, DayAlarm::class.java), FLAGS
  )
  private fun home(context: Context): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("travelbudget:///today"))
      .setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    return PendingIntent.getActivity(context, REQUEST, intent, FLAGS)
  }

  fun alerts(context: Context): Boolean {
    val service = context.getSystemService(NotificationManager::class.java)
    return service.areNotificationsEnabled() &&
      (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
      (Build.VERSION.SDK_INT < 26 || service.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
  }

  @Synchronized fun capabilities(context: Context): Map<String, Any> {
    val now = System.currentTimeMillis()
    return mapOf("alerts" to alerts(context), "live" to false, "running" to false, "widget" to true,
      "scheduled" to (read(context)?.entries?.count { (it.alert ?: 0L) > now } ?: 0))
  }

  @Synchronized fun clear(context: Context) {
    val manager = context.getSystemService(AlarmManager::class.java)
    for (slot in 0..24) manager.cancel(alarm(context, slot))
    context.getSystemService(NotificationManager::class.java).cancel(CHANNEL, REQUEST)
    file(context).delete()
    render(context, null)
  }

  @Synchronized fun sync(context: Context, json: String, manual: Boolean) {
    val next = Plan.parse(json)
    val now = System.currentTimeMillis()
    val old = if (manual) null else read(context)
    // On a cold start a due alarm may still be inside Android's delivery window.
    // Carry it into refresh only for the same unchanged stop. Never reissue a consumed alert.
    val plan = next.copy(entries = next.entries.map { item ->
      val outstanding = old?.entries?.firstOrNull {
        it.start == item.start && it.departure == item.departure && it.alert != null && it.alert <= now
      }
      if (item.alert == null && outstanding != null) outstanding else item
    })
    if (manual) context.getSystemService(NotificationManager::class.java).cancel(CHANNEL, REQUEST)
    write(context, plan)
    refresh(context)
  }

  @Synchronized fun refresh(context: Context) {
    val now = System.currentTimeMillis()
    val original = read(context)
    if (original == null) {
      clear(context)
      return
    }
    // Consume each due alert once. A deferred alarm must not tell someone to leave after the stop.
    val due = original.entries.filter {
      it.alert != null && it.alert <= now && now < it.start && now < it.target + 60_000
    }.minByOrNull { it.target }
    val plan = original.copy(entries = original.entries.filter { it.start > now }.map { item ->
      item.copy(alert = item.alert?.takeIf { it > now })
    })
    if (plan.entries.isEmpty()) {
      clear(context)
      return
    }
    if (plan != original) write(context, plan)
    render(context, plan)
    if (due != null && alerts(context)) notify(context, plan.strings(context), due)
    // Never wait for an inexact widget refresh before registering a subsequent alert.
    // Slot zero only advances the tile and must not wake a sleeping device.
    val manager = context.getSystemService(AlarmManager::class.java)
    val next = plan.entries.first()
    // Even a notification-only plan expires locally when the final stop starts.
    val change = if (plan.widget) next.departure?.takeIf { it > now } ?: next.start
      else plan.entries.last().start
    manager.setWindow(AlarmManager.RTC, change, 600_000L, alarm(context, 0))
    val times = plan.entries.mapNotNull { it.alert }.distinct().sorted()
    for (slot in 1..12) {
      val at = times.getOrNull(slot - 1)
      if (at == null) manager.cancel(alarm(context, slot))
      else manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(context, slot))
      // Allow-while-idle can have a one-hour window for a distant stop. Also
      // request a ten-minute window under normal power conditions. Both
      // receivers consume the same persisted alert and cancel the other alarm.
      val windowed = alarm(context, slot + 12)
      if (at != null && at - now > 600_000L) {
        manager.setWindow(AlarmManager.RTC_WAKEUP, at, 600_000L, windowed)
      } else manager.cancel(windowed)
    }
  }

  private fun render(context: Context, plan: Plan?) {
    val manager = AppWidgetManager.getInstance(context)
    val ids = manager.getAppWidgetIds(ComponentName(context, DayWidget::class.java))
    if (ids.isEmpty()) return
    val strings = plan?.takeIf { it.widget }?.strings(context) ?: context
    val item = plan?.takeIf { it.widget }?.entries?.firstOrNull()
    val views = RemoteViews(context.packageName, R.layout.travel_day)
    views.setOnClickPendingIntent(R.id.travel_day_surface, home(context))
    views.setTextViewText(R.id.travel_day_title, strings.getString(R.string.travel_day_next))
    views.setViewVisibility(R.id.travel_day_time, if (item == null) View.GONE else View.VISIBLE)
    views.setTextViewText(R.id.travel_day_time, if (item == null) "" else clock(item.start))
    views.setTextViewText(R.id.travel_day_action, when {
      item == null -> strings.getString(R.string.travel_day_open)
      item.departure != null && item.departure > System.currentTimeMillis() -> strings.getString(R.string.travel_day_leave) + " " + clock(item.departure)
      else -> strings.getString(R.string.travel_day_start)
    })
    manager.updateAppWidget(ids, views)
  }

  @Suppress("DEPRECATION")
  private fun notify(context: Context, strings: Context, item: Moment) {
    val manager = context.getSystemService(NotificationManager::class.java)
    val title = if (item.departure == null) R.string.travel_day_start else R.string.travel_day_leave
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, strings.getString(R.string.travel_day_channel), NotificationManager.IMPORTANCE_HIGH))
      Notification.Builder(context, CHANNEL).setTimeoutAfter((item.start - System.currentTimeMillis()).coerceAtLeast(1L))
    } else {
      Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH)
    }
    manager.notify(CHANNEL, REQUEST, builder
      .setSmallIcon(R.drawable.travel_day_ticket)
      .setContentTitle(strings.getString(R.string.travel_day_next))
      .setContentText(strings.getString(title) + " " + clock(item.target))
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setContentIntent(home(context)).setAutoCancel(true).build())
  }
}

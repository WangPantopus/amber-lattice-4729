package app.pantopus.android.ui.screens.place.taxappeal

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import app.pantopus.android.core.network.HomeDocumentTemporaryFiles
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.core.routing.WebLinkFallback
import app.pantopus.android.data.api.models.place.TaxAppealAction
import app.pantopus.android.ui.components.shareFile
import app.pantopus.android.ui.screens.place.today.magazine.addToCalendar
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/**
 * Whether this build can do it and has what it needs. A kind it doesn't know draws nothing, and nor does `buy`: Google Play
 * wants a program joined before an app may open a payment page.
 */
internal val TaxAppealAction.isDrawn: Boolean
    get() =
        when (kind) {
            "link" -> url?.startsWith("https://") == true
            "open" -> !homeId.isNullOrBlank() && (screen == "money" || screen == "home_record")
            "add_home" -> true
            "confirm_owner", "claim_status", "download" -> !homeId.isNullOrBlank()
            "remind" -> dayOf(date) != null
            "own_date" -> dayOf(min) != null && dayOf(max) != null
            else -> false
        }

/** "2027-05-01", as the server writes a day. */
internal fun dayOf(day: String?): LocalDate? = day?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

/** An https page in the browser. Our own website's goes there directly, since the app answers for pantopus.com links. */
internal fun openTaxAppealLink(
    context: Context,
    url: String?,
) {
    val uri = ExternalLinks.httpsUri(url) ?: return
    if (WebLinkFallback.isWebOnly(uri)) WebLinkFallback.open(context, uri) else ExternalLinks.open(context, url)
}

private val REMINDER_TIME = LocalTime.of(9, 0)
private const val REMINDER_MINUTES = 15L

/** Nine in the morning on its day, in the phone's own calendar app; false when no app can take it. */
internal fun remind(
    context: Context,
    action: TaxAppealAction,
): Boolean {
    val zone = ZoneId.systemDefault()
    val start = dayOf(action.date)?.atTime(REMINDER_TIME)?.atZone(zone) ?: return false
    return addToCalendar(
        context = context,
        title = action.title ?: TAX_APPEAL_TITLE,
        startsAt = start.toInstant().toString(),
        endsAt = start.plusMinutes(REMINDER_MINUTES).toInstant().toString(),
        allDay = false,
        timezone = zone.id,
        placeLabel = null,
        detail = action.detail,
        url = null,
    )
}

private const val PDF = "application/pdf"

/** The packet as a private file (gone at the next launch and at sign-out, as every private export); null when it can't be kept. */
internal suspend fun keepPacket(
    context: Context,
    packet: TaxAppealPacket,
): Uri? =
    withContext(Dispatchers.IO) {
        try {
            val name = packet.fileName?.replace(Regex("[^A-Za-z0-9._-]"), "-")?.takeIf { it.endsWith(".pdf") }
            val file = File(HomeDocumentTemporaryFiles.makeExportDirectory(context.cacheDir), name ?: "property-value-review-packet.pdf")
            file.writeBytes(packet.bytes)
            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        } catch (_: IOException) {
            null
        }
    }

/** The packet in the phone's PDF app, where it is read, printed and sent on; the share sheet on a phone without one. */
internal fun openPacket(
    context: Context,
    uri: Uri,
) {
    val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, PDF).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    view.clipData = ClipData.newRawUri(null, uri)
    try {
        context.startActivity(view)
    } catch (_: ActivityNotFoundException) {
        context.shareFile(uri, PDF, "Share your packet")
    }
}

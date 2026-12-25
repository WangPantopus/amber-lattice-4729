package app.pantopus.android.core.routing

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.platform.UriHandler
import app.pantopus.android.BuildConfig
import timber.log.Timber

/**
 * Addresses other people or outside sources set — a Beacon link, a carrier's tracking page, certified-mail terms, a
 * representative's website — open only as web pages. A VIEW intent for any other scheme launches whatever handles it:
 * the dialer for `tel:`, another app for its scheme, or one of this app's own `pantopus://` routes. One that nothing
 * handles threw [ActivityNotFoundException], which crashed the package card.
 */
object ExternalLinks {
    /** [raw] as an http(s) address with a host, else null. */
    fun webUri(raw: String?): Uri? {
        val uri = raw?.trim()?.takeIf { it.isNotEmpty() }?.let { Uri.parse(it).normalizeScheme() } ?: return null
        return uri.takeIf { (it.scheme == "https" || it.scheme == "http") && !it.host.isNullOrEmpty() }
    }

    /** [raw] as an https address with a host, else null: payment pages (Stripe's) open only over https. */
    fun httpsUri(raw: String?): Uri? = webUri(raw)?.takeIf { it.scheme == "https" }

    /**
     * Stripe's ID page: https, as [httpsUri]. A debug build also opens the page a local backend stands in for Stripe
     * with, which has no certificate.
     */
    fun identityPageUri(raw: String?): Uri? = httpsUri(raw) ?: webUri(raw)?.takeIf { isIdentityPage(raw.orEmpty()) }

    /** Whether [raw] may open as Stripe's ID page ([identityPageUri]), without Android's `Uri`. */
    fun isIdentityPage(raw: String): Boolean = raw.startsWith("https://") || (BuildConfig.DEBUG && LOCAL_PAGE.containsMatchIn(raw))

    private val LOCAL_PAGE = Regex("^http://(localhost|127\\.0\\.0\\.1|10\\.0\\.2\\.2)(:\\d+)?/")

    /** Whether [raw] is an http(s) address with a host. */
    fun isWeb(raw: String?): Boolean = webUri(raw) != null

    /** Opens [raw] in the browser when it is a web address, and does nothing otherwise. */
    fun open(
        context: Context,
        raw: String?,
    ) {
        val uri = webUri(raw) ?: return
        start(context, Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
    }

    /** The dialer with [phone] typed in. A tablet may have none: nothing happens then. */
    fun dial(
        context: Context,
        phone: String,
    ) = start(context, Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phone, null)))

    /** A new email to [address] in the phone's mail app. Without one, nothing happens. */
    fun email(
        context: Context,
        address: String,
    ) = start(context, Intent(Intent.ACTION_SENDTO, Uri.fromParts("mailto", address, null)))

    private fun start(
        context: Context,
        intent: Intent,
    ) {
        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            Timber.w(e, "No app could open %s", intent.action)
        }
    }
}

/** Compose's link opener, for web addresses only (as [ExternalLinks.webUri] reads them); anything else does nothing. */
fun UriHandler.openWeb(raw: String?) {
    val uri = ExternalLinks.webUri(raw) ?: return
    runCatching { openUri(uri.toString()) }.onFailure { Timber.w(it, "No app could open a web link") }
}

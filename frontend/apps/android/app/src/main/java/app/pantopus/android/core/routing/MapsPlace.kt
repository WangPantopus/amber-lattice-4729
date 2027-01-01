package app.pantopus.android.core.routing

import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.net.Uri
import android.os.Build
import timber.log.Timber

/** A place to show outside Pantopus: a point, or the words to look up (an address, a business's name). */
class MapsPlace private constructor(
    private val query: String,
    private val isPoint: Boolean,
    private val name: String?,
    private val showsWay: Boolean,
) {
    /** Any maps app: the place, from where each shows the way. */
    val anyApp: Uri
        get() {
            val label = name?.takeIf { isPoint && it.isNotBlank() }?.let { "(${Uri.encode(it)})" }.orEmpty()
            return Uri.parse("geo:0,0?q=${Uri.encode(query, ",")}$label")
        }

    /** Google Maps, which has a link for the way itself: its app, or its website on a phone without a maps app. */
    val google: Uri
        get() {
            val page = if (showsWay) "dir/?api=1&destination" else "search/?api=1&query"
            return Uri.parse("https://www.google.com/maps/$page=${Uri.encode(query)}")
        }

    companion object {
        fun point(
            latitude: Double,
            longitude: Double,
            name: String? = null,
            showsWay: Boolean = true,
        ) = MapsPlace("$latitude,$longitude", isPoint = true, name = name, showsWay = showsWay)

        fun words(
            words: String,
            showsWay: Boolean = true,
        ) = MapsPlace(words, isPoint = false, name = null, showsWay = showsWay)
    }
}

private const val GOOGLE_MAPS = "com.google.android.apps.maps"

/**
 * Every way out of Pantopus to a map. The phone lists the maps apps it has, each time, and the person picks one (the
 * founder, 2026-12-27); its only one opens at once, and a phone without any gets Google's website. False when nothing
 * could open.
 */
fun Context.openInMapsApp(place: MapsPlace): Boolean {
    val any = Intent(Intent.ACTION_VIEW, place.anyApp)
    val apps = mapsApps(any)
    val google = apps.firstOrNull { it.activityInfo.packageName == GOOGLE_MAPS }?.activityInfo
    val inGoogle = Intent(Intent.ACTION_VIEW, place.google).setPackage(GOOGLE_MAPS)
    val intent =
        when {
            apps.isEmpty() -> Intent(Intent.ACTION_VIEW, place.google)
            apps.size > 1 && google != null ->
                // Google Maps by its own link, in place of the one the phone would list.
                Intent.createChooser(any, "Open in")
                    .putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(inGoogle))
                    .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(google.packageName, google.name)))
            apps.size > 1 -> Intent.createChooser(any, "Open in")
            google != null -> inGoogle
            else -> any
        }
    return try {
        startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (e: ActivityNotFoundException) {
        Timber.w(e, "No app could open a map")
        false
    }
}

private fun Context.mapsApps(intent: Intent): List<ResolveInfo> =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        packageManager.queryIntentActivities(
            intent,
            PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()),
        )
    } else {
        @Suppress("DEPRECATION")
        packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
    }.distinctBy { it.activityInfo.packageName }

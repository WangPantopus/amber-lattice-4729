package app.pantopus.android.core.routing

import android.net.Uri
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.social.UserSocialRepository
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A person's own address, `https://pantopus.com/<username>` (the link "Share your profile" sends, and the code on their
 * card). Signed in, it opens their profile here, once the server says the name is a person's. A page of the site's
 * ("/pricing"), a business, nobody, or anyone signed out gets the web's page ([WebLinkFallback]), which needs no account.
 *
 * [DeepLinkRouter] doesn't know these addresses: any word could be a page the web adds after this build, and only the
 * server can tell. Mirrors iOS `ProfileWebLink`.
 */
object ProfileWebLink {
    private val USERNAME = Regex("[A-Za-z0-9_]{3,30}")

    /** What only the web opens at that address: the printable card, a piece, the circle, the Known for list and a preview. */
    private val WEB_ONLY = setOf("card", "piece", "circle", "known", "preview")

    /** How long the server has to answer before the link opens on the web instead. */
    private const val PATIENCE_MS = 3_000L

    /** The name in [uri] when it is such an address, or null. */
    fun username(uri: Uri): String? =
        uri.pathSegments
            .singleOrNull()
            ?.takeIf { USERNAME.matches(it) && WebLinkFallback.isWebOnly(uri) && uri.queryParameterNames.none(WEB_ONLY::contains) }

    /** The server's word that [username] is a person; false for a business, nobody, no access, or no answer in time. */
    suspend fun isPerson(
        username: String,
        people: UserSocialRepository,
    ): Boolean {
        val read = withTimeoutOrNull(PATIENCE_MS) { people.publicProfileByUsername(username) }
        return read is NetworkResult.Success && read.data.accountType != "business"
    }

    /** The profile in the app, on the tab the link named. */
    fun inApp(
        username: String,
        uri: Uri,
    ): Uri {
        val profile = Uri.parse("pantopus://u/$username").buildUpon()
        uri.getQueryParameter("tab")?.let { profile.appendQueryParameter("tab", it) }
        return profile.build()
    }
}

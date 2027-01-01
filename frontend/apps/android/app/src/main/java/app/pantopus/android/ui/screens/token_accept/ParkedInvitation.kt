@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.token_accept

import app.pantopus.android.core.routing.PendingDeepLinkStore
import app.pantopus.android.data.api.services.TokenAcceptApi
import java.net.URLDecoder

/**
 * An emailed invitation (to a home, or to a business's team) only works for the address it was sent to. When someone
 * opens one while signed out, the link waits in [PendingDeepLinkStore] until they sign in. Sign-in and sign-up say who
 * invites them and which address it was sent to, and sign-up starts with that address instead of an empty field (as
 * the web does from the invite page). Mirrors iOS `ParkedInvitation`.
 */
internal data class ParkedInvitation(
    /** "Maya Torres invites you to join Maya's home in Camas, WA." */
    val line: String,
    /** The invited address; null for a link anyone may use. */
    val email: String?,
) {
    /** Who invites and which address, for the note above sign-up. */
    val note: String get() = if (email == null) line else "$line It was sent to $email."

    /** The same above sign-in, with what to do. */
    val signInNote: String
        get() =
            if (email == null) {
                "$line Sign in or create an account to answer."
            } else {
                "$line Sign in or create an account with $email to answer."
            }
}

/** The invitation waiting for sign-in, while it can still be answered. */
internal suspend fun parkedInvitation(api: TokenAcceptApi): ParkedInvitation? {
    val link = parkedInvitationLink(PendingDeepLinkStore.peekAsync()) ?: return null
    return runCatching { if (link.isTeam) teamInvitation(api, link.token) else homeInvitation(api, link.token) }.getOrNull()
}

private suspend fun homeInvitation(
    api: TokenAcceptApi,
    token: String,
): ParkedInvitation? {
    val preview = api.homeInvite(token)
    if (preview.invitation?.status != "pending" || preview.expired == true) return null
    val who = preview.inviter?.name.nonBlank() ?: "Someone"
    val home = preview.home?.name.nonBlank() ?: "their home"
    val place = preview.home?.city.nonBlank()?.let { " in $it" }.orEmpty()
    return ParkedInvitation("$who invites you to join $home$place.", address(preview.invitation.inviteeEmail))
}

private suspend fun teamInvitation(
    api: TokenAcceptApi,
    token: String,
): ParkedInvitation {
    val seat = api.businessSeatInvite(token)
    return ParkedInvitation("${seat.business?.name.nonBlank() ?: "A business"} invites you to its team.", address(seat.inviteEmail))
}

private fun address(value: String?): String? = value.nonBlank()?.takeIf { '@' in it }

private fun String?.nonBlank(): String? = this?.trim()?.takeIf(String::isNotEmpty)

internal data class ParkedInvitationLink(
    val token: String,
    val isTeam: Boolean,
)

/** A parked `invite/<token>` (a home) or `invite/seat?token=<token>` (a team) link; a lease's isn't here. */
internal fun parkedInvitationLink(path: String?): ParkedInvitationLink? {
    val rest = path?.substringAfter("invite/", "").orEmpty()
    val isTeam = rest.startsWith("seat?") || rest.startsWith("seat/?")
    val token =
        if (isTeam) {
            rest.substringAfter('?').split('&').firstOrNull { it.startsWith("token=") }
                ?.removePrefix("token=")?.let { URLDecoder.decode(it, "UTF-8") }.orEmpty()
        } else {
            rest.takeWhile { it != '/' && it != '?' && it != '#' }
        }
    return if (TOKEN.matches(token)) ParkedInvitationLink(token, isTeam) else null
}

private val TOKEN = Regex("^[A-Za-z0-9]{16,128}$")

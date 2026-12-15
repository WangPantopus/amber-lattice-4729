@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.pay

import android.net.Uri
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.ui.components.InviteLinks

/** Paying a business in the app: at its counter, or by a payment link. */
object PayRoutes {
    const val ARG_USERNAME = "username"
    const val ARG_TOKEN = "token"

    /** A clipped mail coupon's redemption and its delivery, when an offer sent the person here. */
    const val ARG_COUPON = "coupon"
    const val ARG_OFFER = "offer"

    const val COUNTER = "pay/b/{$ARG_USERNAME}?$ARG_COUPON={$ARG_COUPON}&$ARG_OFFER={$ARG_OFFER}"
    const val LINK = "pay/link/{$ARG_TOKEN}?$ARG_COUPON={$ARG_COUPON}&$ARG_OFFER={$ARG_OFFER}"

    /** "Save to Pantopus" from a receipt paid without an account. */
    const val CLAIM = "claim-receipt/{$ARG_TOKEN}"

    fun claim(token: String): String = "claim-receipt/${Uri.encode(token)}"

    fun counter(
        username: String,
        coupon: String? = null,
        offer: String? = null,
    ): String = "pay/b/${Uri.encode(username)}" + couponQuery(coupon, offer)

    fun link(
        token: String,
        coupon: String? = null,
        offer: String? = null,
    ): String = "pay/link/${Uri.encode(token)}" + couponQuery(coupon, offer)

    /** The app's own screen for a payment page's address (`/pay/b/<username>`, `/pay/<token>`); null for any other address. */
    fun forUrl(url: String?): String? {
        val uri = url?.takeIf { it.isNotBlank() }?.let(Uri::parse) ?: return null
        if (uri.host?.lowercase() !in HOSTS) return null
        return when (val to = DeepLinkRouter.resolve(uri)) {
            is DeepLinkRouter.Destination.PayCounter -> counter(to.username, to.coupon, to.offer)
            is DeepLinkRouter.Destination.PayLink -> link(to.token, to.coupon, to.offer)
            else -> null
        }
    }

    /** Pantopus's own addresses, this build's web among them. */
    private val HOSTS: Set<String> =
        setOfNotNull("pantopus.com", "www.pantopus.com", Uri.parse(InviteLinks.siteUrl).host?.lowercase())

    private fun couponQuery(
        coupon: String?,
        offer: String?,
    ): String = if (coupon.isNullOrBlank()) "" else "?$ARG_COUPON=${Uri.encode(coupon)}&$ARG_OFFER=${Uri.encode(offer.orEmpty())}"
}

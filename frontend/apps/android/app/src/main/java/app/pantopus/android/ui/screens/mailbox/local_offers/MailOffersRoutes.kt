@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.local_offers

import android.net.Uri
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavType
import androidx.navigation.navArgument

/** Wave E's pages. Nothing in the app leads to one while `business_mail_campaigns` is off for the person. */
object MailOffersRoutes {
    /** A Local Offer from the Home drawer's shelf; `homeId` is the Home it came to (absent for a note to the person). */
    const val OFFER =
        "mailbox/offers/{${LocalOfferViewModel.DELIVERY_ID_KEY}}?${LocalOfferViewModel.HOME_ID_KEY}={${LocalOfferViewModel.HOME_ID_KEY}}"

    val offerArguments: List<NamedNavArgument> =
        listOf(
            navArgument(LocalOfferViewModel.DELIVERY_ID_KEY) { type = NavType.StringType },
            navArgument(LocalOfferViewModel.HOME_ID_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
        )

    fun offer(
        deliveryId: String,
        homeId: String?,
    ): String = "mailbox/offers/$deliveryId" + homeId?.let { "?${LocalOfferViewModel.HOME_ID_KEY}=${Uri.encode(it)}" }.orEmpty()

    /** "Your savings": what the person saved this year with offers, rewards and group deals. Theirs alone. */
    const val SAVINGS = "mailbox/savings"

    const val BUSINESS_ID_KEY = "businessId"
    const val BUSINESS_NAME_KEY = "businessName"
    const val CAMPAIGN_ID_KEY = "campaignId"
    const val STARTS_KEY = "starts"

    /** "Mail & Offers" for a business: its mail campaigns, the composer and the coupon scanner. */
    const val BUSINESS_MAIL_OFFERS =
        "businesses/{$BUSINESS_ID_KEY}/mail-offers?$BUSINESS_NAME_KEY={$BUSINESS_NAME_KEY}&$STARTS_KEY={$STARTS_KEY}"

    val businessMailOffersArguments: List<NamedNavArgument> =
        listOf(
            navArgument(BUSINESS_ID_KEY) { type = NavType.StringType },
            navArgument(BUSINESS_NAME_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
            navArgument(STARTS_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
        )

    /** [starts]: a new mailer of this kind (`coupon`, `customer_note`) opens over the list, once. */
    fun businessMailOffers(
        businessId: String,
        businessName: String,
        starts: String? = null,
    ): String =
        "businesses/$businessId/mail-offers?$BUSINESS_NAME_KEY=${Uri.encode(businessName)}" +
            starts?.let { "&$STARTS_KEY=${Uri.encode(it)}" }.orEmpty()

    /** Its mail added up, for 90 days and all time; the arguments are [businessMailOffersArguments]. */
    const val BUSINESS_MAIL_TOTALS = "businesses/{$BUSINESS_ID_KEY}/mail-totals?$BUSINESS_NAME_KEY={$BUSINESS_NAME_KEY}"

    fun businessMailTotals(
        businessId: String,
        businessName: String,
    ): String = "businesses/$businessId/mail-totals?$BUSINESS_NAME_KEY=${Uri.encode(businessName)}"

    /** One campaign's page: its results, or how to pay for it. */
    const val BUSINESS_CAMPAIGN =
        "businesses/{$BUSINESS_ID_KEY}/mail-offers/{$CAMPAIGN_ID_KEY}?$BUSINESS_NAME_KEY={$BUSINESS_NAME_KEY}"

    val businessCampaignArguments: List<NamedNavArgument> =
        listOf(
            navArgument(BUSINESS_ID_KEY) { type = NavType.StringType },
            navArgument(CAMPAIGN_ID_KEY) { type = NavType.StringType },
            navArgument(BUSINESS_NAME_KEY) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            },
        )

    fun businessCampaign(
        businessId: String,
        campaignId: String,
        businessName: String,
    ): String = "businesses/$businessId/mail-offers/$campaignId?$BUSINESS_NAME_KEY=${Uri.encode(businessName)}"
}

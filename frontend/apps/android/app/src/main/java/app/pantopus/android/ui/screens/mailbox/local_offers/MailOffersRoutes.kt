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
}

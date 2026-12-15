@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalUriHandler
import app.pantopus.android.ui.screens.pay.PayRoutes

/** Opens a booking's bill to pay: in the invoice screen, or its payment link in the app's own payment screen. */
@Composable
internal fun rememberOpenBill(onNavigate: (String) -> Unit): (String) -> Unit {
    val browser = LocalUriHandler.current
    return remember(browser, onNavigate) {
        { bill ->
            val here = PayRoutes.forUrl(bill)
            if (here != null) {
                onNavigate(here)
            } else if (bill.startsWith("http")) {
                // A phone with nothing to open a link with does nothing.
                runCatching { browser.openUri(bill) }
            } else {
                onNavigate(SchedulingRoutes.bookingBill(bill))
            }
        }
    }
}

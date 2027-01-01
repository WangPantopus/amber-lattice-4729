@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.businesses.orders.OrderingSettingsHost
import app.pantopus.android.ui.screens.businesses.orders.OrderingSettingsViewModel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map

/**
 * The composer's sheet over any of a business's mail pages, with the ordering settings one of its last checks can open
 * above it. [onClosed]: it was put away; [onMade]: a campaign was paid for or a note sent (its id, when it has a page).
 */
@Composable
internal fun MailComposerHost(
    businessName: String,
    composer: MailCampaignComposerViewModel,
    ordering: OrderingSettingsViewModel,
    setsOrdering: Boolean,
    onClosed: () -> Unit,
    onMade: (campaignId: String?) -> Unit,
) {
    // With the composer, so it is kept when the phone is turned: the payment sheet's answer comes back to its own sheet.
    val composing by composer.showing.collectAsStateWithLifecycle()
    if (composing) {
        MailCampaignComposerSheet(
            businessName = businessName,
            viewModel = composer,
            onOrderingSettings = if (setsOrdering) ordering::open else null,
            onDismiss = {
                composer.close()
                onClosed()
            },
            onDone = { made ->
                composer.close()
                onMade(made)
            },
        )
    }
    OrderingSettingsHost(ordering)
    // The settings were closed over the composer: what they change is one of its checks.
    LaunchedEffect(composer, ordering) {
        ordering.ui.map { it.open }.distinctUntilChanged().drop(1).collect { open -> if (!open) composer.checkAgain() }
    }
}

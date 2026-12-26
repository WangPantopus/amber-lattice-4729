@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.work

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.WouldOfferDto
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.talk.TalkPersonCard

/** The discussions one instruction speaks in (25B). A helper reads which task each is about. */
@Composable
internal fun DealTalks(
    page: DealPageResponse,
    onOpenLink: (String) -> Unit,
) {
    if (page.talks.isEmpty()) return
    DealGroup(Modifier.testTag("deal.talks")) {
        DealLabel(DealWords.FOR_DISCUSSION)
        page.talks.forEach { item ->
            TalkPersonCard(item, { onOpenLink(item.link ?: "pantopus://gigs/${item.gigId}/talks/${item.id}") }, withTask = page.isHelper)
        }
    }
}

/**
 * "What I'd offer" (25A): with "Assist me", what Pantopus would have sent, which it didn't. "Look at it" fills the sheet in; the
 * poster changes it and sends it themself.
 */
@Composable
internal fun WouldOffer(
    items: List<WouldOfferDto>,
    opening: String?,
    onLook: (WouldOfferDto) -> Unit,
) {
    if (items.isEmpty()) return
    DealGroup(Modifier.testTag("deal.wouldOffer")) {
        DealLabel("What I’d offer")
        items.forEach { item ->
            DealCard(item.name, item.line) {
                DealNoteAction(
                    null,
                    if (opening == item.bidId) "Opening…" else "Look at it",
                    { if (opening == null) onLook(item) },
                    Modifier.testTag("deal.wouldOffer.look"),
                    saidAs = "Look at it, ${item.name}",
                )
            }
        }
        DealNote("I sent nothing. You can change it before you send it yourself.")
    }
}

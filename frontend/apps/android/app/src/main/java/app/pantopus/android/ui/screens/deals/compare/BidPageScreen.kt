@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.ComparedBidDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.autopilot.SentWords
import app.pantopus.android.ui.screens.deals.BigPrice
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealMarkedRow
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.WhyThisOne
import app.pantopus.android.ui.screens.deals.cardFrom
import app.pantopus.android.ui.screens.deals.talk.TalkLink
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull

/** One bid: everything it includes and doesn't, its price, and what the poster can do with it. */
@Composable
fun BidPageScreen(
    routes: CompareRoutes,
    viewModel: CompareBidsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    ComparePageLife(viewModel, routes)
    val bid = ui.bid(viewModel.bidId)
    CompareFrame(viewModel) {
        CarePage(
            title = if (ui.page?.isOffers == true) "Their offer" else "Their bid",
            onBack = routes.onBack,
            modifier = Modifier.testTag("bid.page"),
            pull = rememberCarePull(ui.loading, viewModel::load),
            footer = { bid?.let { BidFooter(it, online, viewModel, routes) } },
        ) {
            when {
                bid != null -> BidBody(bid, ui, online, viewModel, routes)
                ui.page == null && ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
                ui.page == null || ui.loading -> CareRowsPlaceholder(rows = 4)
                // Taken back, or it lapsed, since the list was drawn.
                else ->
                    DealGroup {
                        DealCard("This is no longer here", "It was withdrawn, or it expired.", Modifier.testTag("bid.gone"))
                        CareButton("See the others", routes.onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                    }
            }
        }
    }
}

@Composable
private fun BidFooter(
    bid: ComparedBidDto,
    online: Boolean,
    viewModel: CompareBidsViewModel,
    routes: CompareRoutes,
) = DealFooter(
    primary = DealAction(bid.review.label, { viewModel.review(bid) }, enabled = bid.review.enabled && online, tag = "bid.review"),
    quiet =
        when {
            // An offer for discussion, where it is there, stands in the older one's place.
            bid.propose?.form != null -> DealAction(bid.propose?.label.orEmpty(), { viewModel.suggestChange(bid) }, tag = "bid.suggest")
            bid.talk?.isLive == true -> null
            else -> bid.counter?.let { DealAction(it.label, { routes.onAskForChange(bid.id) }, tag = "bid.askForChange") }
        },
    why = bid.review.why?.takeUnless { bid.review.enabled } ?: DealWords.OFFLINE.takeIf { !online },
)

@Composable
private fun BidBody(
    bid: ComparedBidDto,
    ui: CompareUi,
    online: Boolean,
    viewModel: CompareBidsViewModel,
    routes: CompareRoutes,
) {
    DealGroup {
        BidPerson(bid.person, large = true)
        ByPantopus(bid.byLine)
        val card = bid.card ?: cardFrom(bid.totalLine, null)
        BigPrice(card.price, card.priceNote, Modifier.testTag("bid.price"))
        DealBadge(bid.badge)
        // The one that is reserved has its reason on its card alone.
        WhyThisOne(ui.page?.recommendation?.takeIf { it.bidId == bid.id }?.line ?: card.why, Modifier.testTag("bid.why"))
        bid.userId?.let { id ->
            CareButton(
                "View profile",
                { routes.onProfile(id) },
                Modifier.fillMaxWidth().testTag("bid.profile"),
                kind = CareButtonKind.Outlined,
            )
        }
    }
    DealGroup {
        bid.timeLine?.let { DealHeading(it, Modifier.testTag("bid.time")) }
        ui.clock?.takeIf { bid.timeLine != null }?.let { DealNote(DealWords.atTheTask(it), Modifier.testTag("bid.clock")) }
        if (bid.rows.isNotEmpty()) {
            DealRowsCard(Modifier.testTag("bid.rows"), bid.rows.map { row -> { DealMarkedRow(row) } })
        } else {
            bid.scopeLine?.let { DealCard(it, null) }
        }
    }
    if (bid.extras.isNotEmpty()) {
        DealGroup {
            DealLabel("Part of the total")
            DealRows(bid.extras, Modifier.testTag("bid.extras"))
        }
    }
    ReceiptLink(bid.id, bid.person.firstName, ui)
    DealGroup {
        bid.feeLine?.let { fee -> DealRowsCard(Modifier.testTag("bid.total"), listOf({ DealRow(fee.label, fee.value, strong = true) })) }
        bid.counterLine?.let { DealNote(it, Modifier.testTag("bid.counterLine")) }
        bid.talk?.let { TalkLink(it.line, it.badge, { routes.onTalk(it.id) }, Modifier.testTag("bid.talk")) }
        if (bid.propose?.form != null && bid.propose?.canAsk.orEmpty().isNotEmpty()) {
            CareTextAction("Ask what’s missing", { viewModel.askMissing(bid) }, Modifier.testTag("bid.ask"))
        }
    }
    bid.message?.takeIf { it.isNotBlank() }?.let {
        DealGroup(Modifier.testTag("bid.message")) {
            DealLabel("In their words")
            SentWords(it)
        }
    }
    bid.takeBack?.let { back ->
        CareButton(
            back.label,
            { viewModel.takeBack(bid.id) },
            Modifier.fillMaxWidth().testTag("bid.takeBack"),
            kind = CareButtonKind.Outlined,
            enabled = online && ui.takingBack == null,
            busy = ui.takingBack == bid.id,
        )
    }
}

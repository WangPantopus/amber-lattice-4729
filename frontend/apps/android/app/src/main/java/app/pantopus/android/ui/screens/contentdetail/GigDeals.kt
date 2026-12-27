@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.AutomaticBookingDto
import app.pantopus.android.data.api.models.gigs.GigBidDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.bid.BidPurpose
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.bid.zone
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.compare.BookedForMe
import app.pantopus.android.ui.screens.deals.compare.IAmBooked
import app.pantopus.android.ui.screens.deals.compare.TaskInstructionsCard
import app.pantopus.android.ui.screens.gigs.aboutLength
import app.pantopus.android.ui.screens.gigs.offerWord
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.StateFlow
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * What the deal agent adds to a task's own page (docs/product/deal-agent/02-pilot-contract.md, sections 3.2, 4 and 8). All
 * of it is there only while `gig_scope` is on; without it the page is what it was.
 */

/** The ways from a task to the deal agent's pages. */
class GigDealRoutes(
    /** The form, with the version of the task that is on the screen as it opens. */
    private val bid: (BidPurpose, readKey: String?) -> Unit,
    val onCompare: () -> Unit,
    val onAskForChange: (bidId: String) -> Unit,
    /** The one sheet; null while `deal_agent` is off. */
    val onHandleIt: (() -> Unit)?,
    /** Offers for discussion with whoever posted it. */
    val onTalk: (talkId: String) -> Unit,
    val onPayouts: () -> Unit,
    /** What the bid form left to say once it closed: "Bid submitted." */
    val said: StateFlow<String?>,
    val onSaid: () -> Unit,
    /** The receipt of a booking that Pantopus made, by the offer. */
    val onReceipt: (bidId: String) -> Unit,
) {
    /** Which version of the task this page shows (21-hiring-hold-contract.md, section 5.3); set by the page itself. */
    internal var readKey: () -> String? = { null }

    val onBid: (BidPurpose) -> Unit = { purpose -> bid(purpose, readKey()) }
}

/** What the helper is asked for; null on a task from before, and while the switch is off. */
internal val GigDto.askedOfHelpers: Int? get() = requirements?.takeIf { DealSwitches.isScopeOn }?.count { it.isForHelper }

/** "What's included in the job", under the description: a row for each, the poster's own among them. */
internal fun includedModule(gig: GigDto): ContentDetailModule.Included? =
    gig.requirements
        ?.takeIf { DealSwitches.isScopeOn && it.isNotEmpty() }
        ?.let { rows -> ContentDetailModule.Included("included", "What’s included in the job", rows.map { it.label }) }

@Composable
internal fun IncludedRows(rows: List<String>) =
    Column(modifier = Modifier.fillMaxWidth().testTag("gigDetail.included"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        rows.forEach { row ->
            Row(
                modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(
                    PantopusIcon.Check,
                    null,
                    modifier = Modifier.padding(top = 2.dp),
                    size = 15.dp,
                    strokeWidth = 2.6f,
                    tint = PantopusColors.primary600,
                )
                Text(row, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
            }
        }
    }

/** Over the poster's list of bids: all of them side by side, and the one sheet. Not where the first to accept has it. */
@Composable
internal fun ComparePanel(
    gig: GigDto,
    bids: Int,
    routes: GigDealRoutes,
) {
    if (gig.priceStyle == GigPriceStyle.NEED_NOW) return
    DealGroup(Modifier.padding(horizontal = Spacing.s5).padding(top = Spacing.s4)) {
        if (bids > 0) {
            CareButton(
                if (gig.priceStyle == GigPriceStyle.SET_PRICE) "Compare helpers" else "Compare bids",
                routes.onCompare,
                Modifier.fillMaxWidth().testTag("gigDetail.compareBids"),
                kind = CareButtonKind.Filled,
            )
        }
        routes.onHandleIt?.let { TaskInstructionsCard(gig.id, it, routes.onCompare) }
    }
}

/** Whom Pantopus booked by itself, for each of the two; it stands over the payment and the steps of the task. */
@Composable
internal fun AutomaticBookingSection(
    booking: AutomaticBookingDto,
    gig: GigDto,
    bids: List<GigBidDto>,
    viewModel: GigDetailViewModel,
    routes: GigDealRoutes?,
) {
    val place = Modifier.padding(horizontal = Spacing.s5).padding(top = Spacing.s4)
    val cancel: (String) -> Unit = { viewModel.openTaskStop(it) }
    if (!viewModel.viewerIsOwner()) {
        IAmBooked(booking, cancel, viewModel::silentRefetch, place)
        return
    }
    val booked = bids.firstOrNull { it.status?.lowercase() == "accepted" && (gig.acceptedBy == null || it.userId == gig.acceptedBy) }
    BookedForMe(
        booking,
        onCancel = cancel,
        onReceipt = routes?.let { ways -> booked?.let { { ways.onReceipt(it.id) } } },
        onSeen = viewModel::bookingSeen,
        onTime = viewModel::silentRefetch,
        modifier = place,
    )
}

/** First on the page for a helper whose bid waits for them, once the task asks for something else than it did. */
@Composable
internal fun BidOutdated(
    viewModel: GigDetailViewModel,
    deals: GigDealRoutes,
) {
    val bid by viewModel.viewerBid.collectAsStateWithLifecycle()
    val mine = bid?.takeIf { it.scopeOutdated == true && viewModel.viewerCanEditBid() } ?: return
    val gig = viewModel.gigSnapshot() ?: return
    val word = offerWord(gig.priceStyle, category = gig.category)
    val purpose =
        when {
            !viewModel.isSetPrice() -> BidPurpose.Bid
            mine.isSuggestedPrice == true -> BidPurpose.Suggest
            else -> BidPurpose.Yes
        }
    DealCard(
        "The task changed. Check your $word.",
        "It waits until you send it again.",
        Modifier.padding(horizontal = Spacing.s5).padding(bottom = Spacing.s3).testTag("gigDetail.yourBid.outdated"),
        tone = DealTone.Warn,
        onClick = { deals.onBid(purpose) },
        live = true,
    )
}

/** "Sat, Dec 26 · 9 AM–noon · about 1 hour": what "Review task" said everyone sees. While the switch is off, [today]'s words. */
internal fun GigDto.whenLine(today: String): String =
    if (!DealSwitches.isScopeOn) today else listOfNotNull(windowLine() ?: today, aboutLength(estimatedDuration)).joinToString(" · ")

/** "Sat, Dec 26 · 9 AM–noon" on the clock at the task; null on a task without a window, and while the switch is off. */
private fun GigDto.windowLine(): String? {
    if (!DealSwitches.isScopeOn) return null
    val from = timeWindowStart.zoned(zone) ?: return null
    val to = timeWindowEnd.zoned(zone)?.takeIf { it > from } ?: return null
    val day = from.format(DateTimeFormatter.ofPattern("EEE, MMM d · ", Locale.US))
    return day + rangeWords(from, to) + otherClock()?.let { " ($it)" }.orEmpty()
}

/** What a counter-offer asks for beside its price, and the poster's words: a yes counts for all of it. */
@Composable
internal fun CounterAsks(
    include: List<String>,
    message: String?,
) {
    if (include.isEmpty() && message.isNullOrBlank()) return
    Column(
        modifier = Modifier.fillMaxWidth().testTag("gigDetail.yourBid.counterAsks"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        if (include.isNotEmpty()) {
            Text(
                "They also ask you to: ${include.joinToString(" · ")}",
                fontSize = 14.sp,
                lineHeight = 20.sp,
                color = PantopusColors.appText,
            )
        }
        message?.takeIf { it.isNotBlank() }?.let {
            Text("“$it”", fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

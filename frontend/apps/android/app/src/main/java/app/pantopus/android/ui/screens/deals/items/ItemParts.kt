@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.models.deals.ItemHandoffDto
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/*
 * The parts of a listing's page that come with an item's facts (docs/product/deal-agent/12-eight-screens.html, drawing 29), in
 * the server's words. A listing without them draws nothing of this, and looks as it did.
 */

/** What its seller confirmed; for the seller also what the listing doesn't say yet, with a way to add it. */
@Composable
internal fun ItemFactsPart(
    item: ItemBlockDto,
    own: Boolean,
    onAdd: () -> Unit,
) {
    if (item.facts.isNotEmpty()) {
        DealGroup(Modifier.testTag("item.facts")) {
            DealLabel(if (own) "What you confirmed" else "About this item")
            item.facts.forEach { TickRow(it.text) }
            item.factsNote?.takeIf { !own }?.let { DealNote(it) }
        }
    }
    if (own && item.missing.isNotEmpty()) {
        DealGroup(Modifier.testTag("item.missing")) {
            DealLabel("What it doesn’t say")
            DealRowsCard(
                rows =
                    item.missing.map { one ->
                        { DealRow(one.label, "Add it", Modifier.testTag("item.add.${one.key}"), onClick = onAdd, does = one.question) }
                    },
            )
        }
    }
}

/** When it can be picked up, whether they bring it, who loads. The exact address is never here. */
@Composable
internal fun ItemHandoffPart(
    item: ItemBlockDto,
    own: Boolean,
    /** Somebody looks for it: there is nothing to hand over. */
    wanted: Boolean,
    onChange: () -> Unit,
) {
    val handoff = item.handoff
    if (handoff == null && (!own || wanted)) return
    DealGroup(Modifier.testTag("item.handoff")) {
        DealLabel("Pickup and delivery")
        if (handoff == null) {
            DealNoteAction(
                "You haven’t said when it can be picked up or delivered.",
                "Say when",
                onChange,
                Modifier.testTag("item.sayWhen"),
            )
        } else {
            HandoffLines(handoff, own)
            handoff.zone.otherClockName()?.let { DealNote("Times are where it is: $it.") }
            if (own) {
                DealNoteAction(null, "Change facts and hours", onChange, Modifier.testTag("item.change"))
            } else {
                DealNote("The seller shares the exact address after saying yes to an offer.")
            }
        }
    }
}

@Composable
private fun HandoffLines(
    handoff: ItemHandoffDto,
    own: Boolean,
) {
    handoff.pickup?.let { TickRow(it.line, if (own) handoff.ownLoading else handoff.loadingLine) }
    handoff.delivery?.let {
        TickRow(
            it.line,
            it.whenLine,
            it.reachLine.takeIf { _ -> !own },
            if (it.reachesYou == false) PantopusColors.warning else PantopusColors.success,
        )
    }
}

private val ItemHandoffDto.ownLoading: String
    get() =
        when (loading) {
            "buyer" -> "The buyer loads it."
            "seller" -> "You help load."
            else -> "You left open who loads it."
        }

/** Something that is so, with a green tick, and what belongs to it under it. */
@Composable
internal fun TickRow(
    text: String,
    line: String? = null,
    more: String? = null,
    moreColor: Color = PantopusColors.appTextSecondary,
) = Row(
    modifier = Modifier.fillMaxWidth().padding(horizontal = 2.dp).semantics(mergeDescendants = true) {},
    horizontalArrangement = Arrangement.spacedBy(10.dp),
) {
    PantopusIconImage(
        PantopusIcon.Check,
        null,
        modifier = Modifier.padding(top = 2.dp),
        size = 18.dp,
        strokeWidth = 2.6f,
        tint = PantopusColors.success,
    )
    Column(modifier = Modifier.weight(1f)) {
        Text(text, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText)
        line?.takeIf { it.isNotBlank() }?.let {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        }
        more?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = moreColor) }
    }
}

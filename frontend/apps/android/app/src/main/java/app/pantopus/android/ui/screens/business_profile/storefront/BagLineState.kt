@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.SoldOutLine
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceStepper
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** What there is to say of one line of the bag, and what stands in its way. */
internal data class BagLineState(
    val gone: SoldOutLine? = null,
    /** Why it can't be picked up where the bag is; null when it can. */
    val notHere: String? = null,
    /** Its options aren't what they were: which is gone, or that they changed. */
    val changed: String? = null,
    /** "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM", for a batch. */
    val batchPickup: String? = null,
    /** The things in the bag share no time: a batch can be taken out. */
    val parted: Boolean = false,
    /** What a big item costs more to ship, while the bag is shipped. */
    val bigItem: AnnotatedString? = null,
) {
    private val takesOut get() = parted && batchPickup != null
    private val isSoldOut get() = gone != null && (gone.available ?: 0) <= 0

    val isMarked: Boolean get() = listOfNotNull(gone, notHere, changed).isNotEmpty() || takesOut

    /** Fewer of it is no way out: it goes, or something else is chosen. */
    val onlyGoes: Boolean get() = listOfNotNull(notHere, changed).isNotEmpty() || isSoldOut || takesOut
}

/** One line of the bag at the checkout. */
@Composable
internal fun BagLineRow(
    line: BagLine,
    state: BagLineState,
    enabled: Boolean,
    onChooseAgain: () -> Unit,
    onStep: (Int) -> Unit,
) {
    val down = commercePalette.down
    val marked = if (state.isMarked) Modifier.border(1.dp, down, RoundedCornerShape(Radii.md)).padding(Spacing.s2) else Modifier
    Row(
        modifier = Modifier.fillMaxWidth().then(marked).testTag("checkout.line.${line.itemId}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            LineWords(line, state)
            LineTrouble(line, state, enabled, onChooseAgain)
        }
        if (state.onlyGoes) {
            CommerceButton(
                title = "Take out",
                onClick = { onStep(-line.quantity) },
                style = CommerceButtonStyle.Outline,
                enabled = enabled,
                minHeight = 44.dp,
                modifier = Modifier.semantics { contentDescription = "Take ${line.name} out of your bag" }.testTag("checkout.line.takeOut"),
            )
        } else {
            CommerceStepper(
                quantity = line.quantity,
                name = line.name,
                onStep = { if (enabled) onStep(it) },
                tag = "checkout.line.quantity",
            )
        }
    }
}

@Composable
private fun LineWords(
    line: BagLine,
    state: BagLineState,
) {
    val palette = commercePalette
    Text(line.name, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
    listOfNotNull(line.modifiersSummary, line.note).joinToString(" · ").takeIf { it.isNotEmpty() }?.let {
        Text(it, color = palette.textSecondary, fontSize = 12.5.sp)
    }
    state.batchPickup?.takeIf { state.gone == null }?.let {
        Text(it, color = palette.textSecondary, fontSize = 12.5.sp, modifier = Modifier.testTag("checkout.line.batch"))
    }
    Text(MoneyText.money(line.totalCents), color = palette.textSecondary, fontSize = 13.sp)
    state.bigItem?.takeIf { !state.isMarked && state.gone == null }?.let {
        Text(it, color = palette.textSecondary, fontSize = 12.5.sp, modifier = Modifier.testTag("checkout.line.bigItem"))
    }
}

@Composable
private fun LineTrouble(
    line: BagLine,
    state: BagLineState,
    enabled: Boolean,
    onChooseAgain: () -> Unit,
) {
    val down = commercePalette.down
    state.notHere?.let {
        Text(it, color = down, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.testTag("checkout.line.notHere"))
    }
    state.changed?.let {
        Text(it, color = down, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
        CommerceButton(
            title = "Choose again",
            onClick = onChooseAgain,
            enabled = enabled,
            minHeight = 44.dp,
            modifier =
                Modifier
                    .padding(top = Spacing.s1)
                    .semantics { contentDescription = "Choose the options for ${line.name} again" }
                    .testTag("checkout.line.chooseAgain"),
        )
    }
    state.gone?.takeIf { state.notHere == null }?.let {
        val left = it.available ?: 0
        val closed = it.closed
        val over =
            when {
                closed == null -> "Sold out"
                // The server's sentence says which: "Orders for Country loaf closed …", or "… isn't offered right now."
                closed.startsWith("Orders for ") -> "Orders closed"
                else -> "Not offered right now"
            }
        CommercePill(if (left > 0) "Only $left left" else over, CommerceTone.Bad)
    }
}

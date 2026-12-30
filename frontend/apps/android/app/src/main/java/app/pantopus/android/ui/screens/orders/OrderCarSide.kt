@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BuyerCarSideDto
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

private const val LONGEST_WORD = 60
private const val WHAT_TO_SAY = "Say what they should look for, like “Blue Subaru, by the door”."

/** What they are typing for the shop to look for; [changing]: over what they said before. */
data class CarSideDraft(
    val word: String = "",
    val changing: Boolean = false,
) {
    override fun toString(): String = "CarSideDraft(changing=$changing)"
}

/** Whether the shop has this [word] (the server keeps single spaces); null: that they aren't there. */
internal fun BuyerCarSideDto.says(word: String?): Boolean =
    if (word == null) hereAt == null else hereAt != null && this.word == word.trim().replace(Regex("\\s+"), " ")

/** A label in bold, and what somebody typed as it is. */
internal fun typedAfter(
    label: String,
    typed: String,
): AnnotatedString =
    buildAnnotatedString {
        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(label) }
        append(" $typed")
    }

/**
 * An order the shop brings out to the car, on its buyer's page: where to park, and "I'm here" once it is ready, with what they should
 * look for. Nobody's location is asked for. [onHere] with null: not there yet.
 */
@Composable
internal fun OrderCarSide(
    order: BuyerOrderDto,
    ui: OrderTrackerUi,
    onDraft: (CarSideDraft) -> Unit,
    onHere: (String?) -> Unit,
) {
    val side = order.carSide ?: return
    val palette = commercePalette
    val here = side.hereAt != null
    val sending = ui.sayingHere
    CommerceCard(modifier = Modifier.testTag("orderTracker.car"), strong = here) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
            PantopusIconImage(
                icon = PantopusIcon.Car,
                contentDescription = null,
                size = 20.dp,
                tint = if (here) palette.up else palette.accent,
            )
            Text(
                if (here) "${order.businessName} knows you're here" else "Pickup at your car",
                color = palette.text,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Bold,
                // Read out when it changes, as the button that was tapped is gone then.
                modifier =
                    Modifier
                        .testTag("orderTracker.car.title")
                        .semantics {
                            heading()
                            liveRegion = LiveRegionMode.Polite
                        },
            )
        }
        order.business?.locationAddress?.takeIf { it.isNotBlank() }?.let { Quiet(it) }
        side.instructions?.let { Line(typedAfter("Where to park:", it)) }
        when {
            here && !ui.hereDraft.changing ->
                There(
                    order = order,
                    side = side,
                    sending = sending,
                    onChange = { onDraft(CarSideDraft(side.word.orEmpty(), changing = true)) },
                    onNotHere = { onHere(null) },
                )
            side.canSayHere ->
                SaysHere(
                    shop = order.businessName,
                    said = side.word.orEmpty(),
                    // Taken back or closed meanwhile, on another screen: there is nothing to change.
                    draft = ui.hereDraft.copy(changing = ui.hereDraft.changing && here),
                    sending = sending,
                    onDraft = onDraft,
                    onHere = onHere,
                )
            order.status == OrderStatus.READY -> Quiet("From your pickup day, tap “I'm here” on this page.")
            else -> Quiet("Once it's ready, tap “I'm here” on this page.")
        }
        ui.hereProblem?.let {
            CommerceBanner(
                it,
                CommerceTone.Bad,
                modifier = Modifier.testTag("orderTracker.car.problem").semantics { liveRegion = LiveRegionMode.Assertive },
            )
        }
    }
}

/** They said it: what the shop looks for, and what to do meanwhile. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun There(
    order: BuyerOrderDto,
    side: BuyerCarSideDto,
    sending: Boolean,
    onChange: () -> Unit,
    onNotHere: () -> Unit,
) {
    Line(typedAfter("They're looking for:", side.word.orEmpty()), tag = "orderTracker.car.word")
    val shows = if (order.pickupCodeRequired == true) "They'll ask for your pickup code." else "Show them order ${order.orderNumber}."
    val pays = if (order.isPrepaid || order.paymentState == "collected_at_pickup") "" else " You pay ${order.total} when they bring it."
    Quiet("Stay with your car. $shows$pays")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CommerceButton(
            "Change it",
            onChange,
            style = CommerceButtonStyle.Outline,
            enabled = !sending,
            minHeight = 44.dp,
            modifier = Modifier.testTag("orderTracker.car.change"),
        )
        CommerceButton(
            "I'm not there yet",
            onNotHere,
            style = CommerceButtonStyle.Outline,
            loading = sending,
            minHeight = 44.dp,
            modifier = Modifier.testTag("orderTracker.car.notHere"),
        )
    }
}

/** What to look for, and the tap. */
@Composable
private fun SaysHere(
    shop: String,
    said: String,
    draft: CarSideDraft,
    sending: Boolean,
    onDraft: (CarSideDraft) -> Unit,
    onHere: (String?) -> Unit,
) {
    val changing = draft.changing
    var missing by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val send: () -> Unit = {
        val typed = draft.word.trim()
        missing = typed.length < 2
        if (!missing) {
            focus.clearFocus()
            // Saved as it was: there is nothing to tell the shop.
            if (changing && typed == said) onDraft(CarSideDraft()) else onHere(typed)
        }
    }
    PantopusTextField(
        label = "What should they look for?",
        value = draft.word,
        onValueChange = {
            onDraft(draft.copy(word = it.take(LONGEST_WORD)))
            missing = false
        },
        placeholder = "Blue Subaru, by the door",
        state = if (missing) PantopusFieldState.Error(WHAT_TO_SAY) else PantopusFieldState.Default,
        enabled = !sending,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
        keyboardActions = KeyboardActions(onSend = { send() }),
        cursorAtEnd = true,
        namesTheField = true,
        fieldTestTag = "orderTracker.car.field",
    )
    CommerceButton(
        if (changing) "Save" else "I'm here",
        send,
        loading = sending,
        modifier = Modifier.fillMaxWidth().testTag("orderTracker.car.here"),
    )
    if (changing) {
        CommerceButton(
            "Keep it",
            { onDraft(CarSideDraft()) },
            style = CommerceButtonStyle.Outline,
            enabled = !sending,
            modifier = Modifier.fillMaxWidth().testTag("orderTracker.car.keep"),
        )
    }
    Quiet("Only the people at $shop who handle orders see this. It's erased once the order is closed.")
}

@Composable
private fun Line(
    words: AnnotatedString,
    tag: String = "",
) = Text(words, color = commercePalette.text, fontSize = 14.5.sp, lineHeight = 21.sp, modifier = Modifier.testTag(tag))

@Composable
private fun Quiet(words: String) = Text(words, color = commercePalette.textSecondary, fontSize = 13.5.sp, lineHeight = 19.sp)

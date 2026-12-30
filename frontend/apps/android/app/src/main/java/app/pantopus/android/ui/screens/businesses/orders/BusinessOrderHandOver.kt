@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.colors
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

private const val CODE_LENGTH = 4

/**
 * Handing over an order that has a pickup code (V2.1 M05): the counter's money first, recorded once, then the four digits
 * the customer says. Staff never see the code: the server compares it, counts the tries, and closes the handover for a
 * while after five wrong ones.
 */
@Composable
internal fun HandOver(
    order: BusinessOrderDto,
    can: Set<String>,
    now: Long,
    working: Boolean,
    actions: OrderTicketActions,
) {
    val total = order.totalText ?: MoneyText.money(order.totalCents)
    if ("record_payment" in can) {
        Framed {
            Heading("First, take the payment")
            Words("Cash or your own card reader. Record it once, then ask for the code.")
            CommerceButton(
                title = "Record $total collected",
                onClick = { actions.paid(true) },
                loading = working,
                minHeight = 54.dp,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.recordPayment"),
            )
        }
        return
    }
    if ("hand_over" !in can) return
    var showsHelp by remember(order.id) { mutableStateOf(false) }
    val lockedUntil = commerceInstant(order.pickupCodeLockedUntil)?.toEpochMilli()?.takeIf { it > now }
    Framed {
        if (lockedUntil != null) {
            Column(modifier = Modifier.testTag("businessOrders.codeLocked").semantics(mergeDescendants = true) {}) {
                Heading("Too many wrong codes")
                Words("You can try again at ${clockWords(order.pickupCodeLockedUntil)}. Nothing was handed over.")
            }
        } else {
            CodeEntry(order, working, actions.codeProblem, actions.code)
        }
        PlainAction("They can’t open their code", working, "businessOrders.codeHelp") { showsHelp = !showsHelp }
        if (showsHelp) Words(helpWords(order.customer?.isGuest == true))
        if ("remove_payment" in can) {
            PlainAction("Remove the $total payment", working, "businessOrders.removePayment") { actions.paid(false) }
        }
    }
}

private fun helpWords(isGuest: Boolean): String {
    val first =
        if (isGuest) {
            "Ask them to open the link in their order email and confirm it with the six digits we send there."
        } else {
            "Ask them to sign in to Pantopus and open this order."
        }
    return "$first The code shows there, and they can get a new one. If that doesn’t work, they can write to Pantopus support. " +
        "You never see the code."
}

@Composable
private fun CodeEntry(
    order: BusinessOrderDto,
    working: Boolean,
    problem: String?,
    onCode: (String) -> Unit,
) {
    val name = order.customer?.firstName?.takeIf { it.isNotBlank() } ?: "your customer"
    var code by remember(order.id) { mutableStateOf("") }
    var asked by remember(order.id) { mutableStateOf(false) }
    val field = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val send = {
        if (code.length == CODE_LENGTH && !working) {
            asked = true
            onCode(code)
            code = ""
        }
    }
    // After a wrong code the keyboard is there for the next one.
    LaunchedEffect(working, problem) {
        if (asked && !working && problem != null) {
            asked = false
            field.requestFocus()
            keyboard?.show()
        }
    }
    // Above the box: the keypad opens again after a wrong code and can cover what stands under it.
    if (problem != null && code.isEmpty()) {
        Text(
            "$problem Nothing was handed over.",
            color = CommerceTone.Bad.colors().ink,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            modifier = Modifier.testTag("businessOrders.codeProblem").semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
    OutlinedTextField(
        value = code,
        onValueChange = { typed -> code = typed.filter { it in '0'..'9' }.take(CODE_LENGTH) },
        label = { Text("Pickup code from $name") },
        placeholder = { Text("4 digits") },
        singleLine = true,
        isError = problem != null && code.isEmpty(),
        textStyle = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = 4.sp, color = commercePalette.text),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { send() }),
        modifier = Modifier.fillMaxWidth().focusRequester(field).testTag("businessOrders.code"),
    )
    CommerceButton(
        title = "Hand over",
        onClick = send,
        loading = working,
        enabled = code.length == CODE_LENGTH || working,
        minHeight = 54.dp,
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.handOver"),
    )
}

@Composable
private fun Framed(content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .border(1.dp, commercePalette.border, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        content = content,
    )
}

@Composable
private fun Heading(text: String) =
    Text(text, color = commercePalette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })

@Composable
private fun Words(text: String) = Text(text, color = commercePalette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)

@Composable
private fun PlainAction(
    text: String,
    working: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.CenterStart,
        modifier =
            Modifier
                .heightIn(min = 48.dp)
                .clickable(enabled = !working, role = Role.Button, onClick = onClick)
                .testTag(tag),
    ) {
        Text(text, color = commercePalette.accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

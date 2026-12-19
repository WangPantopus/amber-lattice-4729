@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.phone_verify

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.phone.PhoneChannel
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.place.verify.CodeBoxes
import app.pantopus.android.ui.screens.place.verify.ResendLine
import app.pantopus.android.ui.screens.place.verify.UsPhoneTransformation
import app.pantopus.android.ui.theme.Spacing

/**
 * The account's own mobile number, proven in two steps over whatever asked for it (the bag, Settings): the number, then
 * the code that was texted or read out in a call. [why] says what it is for, in the words of where it opened.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PhoneVerifySheet(
    why: String,
    onDismiss: () -> Unit,
    onVerified: () -> Unit,
    viewModel: PhoneVerifyViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val verified by rememberUpdatedState(onVerified)
    LaunchedEffect(viewModel) {
        viewModel.verified.collect {
            viewModel.reset()
            verified()
        }
    }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = {
            viewModel.reset()
            onDismiss()
        },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = commercePalette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("phoneVerify.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            if (ui.codeSent) CodeStep(ui, viewModel) else NumberStep(ui, why, viewModel)
        }
    }
}

@Composable
private fun SheetWords(
    title: String,
    text: String,
) {
    val palette = commercePalette
    Text(
        title,
        color = palette.text,
        fontSize = 20.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )
    Text(text, color = palette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)
}

@Composable
private fun ColumnScope.NumberStep(
    ui: PhoneVerifyUi,
    why: String,
    viewModel: PhoneVerifyViewModel,
) {
    SheetWords("Verify your phone", why)
    // The field holds the digits; "(360) 555-0142" is only how they are drawn, as on the home's phone check.
    OutlinedTextField(
        value = ui.digits,
        onValueChange = viewModel::typeNumber,
        label = { Text("Mobile number") },
        singleLine = true,
        enabled = !ui.busy,
        visualTransformation = UsPhoneTransformation,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { defaultKeyboardAction(ImeAction.Done) }),
        modifier = Modifier.fillMaxWidth().testTag("phoneVerify.number"),
    )
    ui.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("phoneVerify.error")) }
    if (!ui.callOnly) {
        PrimaryButton(
            title = "Text me a code",
            onClick = { viewModel.send(PhoneChannel.SMS) },
            isEnabled = ui.canSend || ui.sending == PhoneChannel.SMS,
            isLoading = ui.sending == PhoneChannel.SMS,
            modifier = Modifier.testTag("phoneVerify.text"),
        )
        GhostButton(
            title = "Call me instead",
            onClick = { viewModel.send(PhoneChannel.CALL) },
            isEnabled = ui.canSend || ui.sending == PhoneChannel.CALL,
            isLoading = ui.sending == PhoneChannel.CALL,
            modifier = Modifier.testTag("phoneVerify.call"),
        )
    } else {
        PrimaryButton(
            title = "Call me with a code",
            onClick = { viewModel.send(PhoneChannel.CALL) },
            isEnabled = ui.canSend || ui.sending == PhoneChannel.CALL,
            isLoading = ui.sending == PhoneChannel.CALL,
            modifier = Modifier.testTag("phoneVerify.call"),
        )
    }
    Text(
        "A number can be verified on one account at a time. Message rates may apply.",
        color = commercePalette.textSecondary,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
    )
}

@Composable
private fun ColumnScope.CodeStep(
    ui: PhoneVerifyUi,
    viewModel: PhoneVerifyViewModel,
) {
    val called = ui.channel == PhoneChannel.CALL
    SheetWords(
        "Enter the 6-digit code",
        if (called) "We're calling ${ui.number}. Listen for the code." else "We texted it to ${ui.number}.",
    )
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    CodeBoxes(ui.code, enabled = !ui.checking, onChange = viewModel::typeCode, modifier = Modifier.focusRequester(focus))
    ui.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("phoneVerify.error")) }
    PrimaryButton(
        title = "Verify",
        onClick = viewModel::check,
        isEnabled = ui.canCheck || ui.checking,
        isLoading = ui.checking,
        modifier = Modifier.testTag("phoneVerify.verify"),
    )
    ResendLine(ui.resendAt, sending = ui.busy, onSend = { viewModel.send(ui.channel) })
    if (!called) {
        GhostButton(
            title = "Call me instead",
            onClick = { viewModel.send(PhoneChannel.CALL) },
            isEnabled = ui.canSend || ui.sending == PhoneChannel.CALL,
            isLoading = ui.sending == PhoneChannel.CALL,
            modifier = Modifier.testTag("phoneVerify.call"),
        )
    }
    GhostButton(
        title = "Change number",
        onClick = viewModel::changeNumber,
        isEnabled = !ui.checking,
        modifier = Modifier.testTag("phoneVerify.changeNumber"),
    )
}

@file:Suppress("PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.gigs.authorization

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.payments.RefundValidation
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import com.stripe.android.paymentsheet.rememberPaymentSheet
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
fun GigAssignedAuthorizationHost(coordinator: GigAssignedAuthorizationCoordinator) {
    val state by coordinator.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(coordinator, lifecycle) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) coordinator.checkIdentity()
            }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            coordinator.close()
        }
    }
    val presentation = state.presentation
    if (presentation != null) {
        key(presentation.token) { AssignedAuthorizationSheet(presentation, coordinator, state.progress?.amountCents) }
    }
    if (state.visible) {
        AlertDialog(
            modifier = Modifier.testTag("gigAuthorization.dialog"),
            onDismissRequest = coordinator::close,
            title = { Text(authorizationTitle(state)) },
            text = {
                Column {
                    authorizationLines(state).forEach { Text(it) }
                }
            },
            confirmButton = {
                Column {
                    if (state.mayContinue || state.mayRenew) {
                        TextButton(onClick = coordinator::continueAuthorization, modifier = Modifier.testTag("gigAuthorization.continue")) {
                            Text(continueLabel(state))
                        }
                    }
                    if (!state.invalidated && !state.mayRenew && state.progress?.authorizationReady != true) {
                        TextButton(
                            enabled = !state.busy && state.presentation == null,
                            onClick = coordinator::checkStatus,
                            modifier = Modifier.testTag("gigAuthorization.check"),
                        ) {
                            Text(if (state.busy || state.presentation != null) "Checking…" else "Check status")
                        }
                    }
                }
            },
            dismissButton = { TextButton(onClick = coordinator::close) { Text("Close") } },
        )
    }
}

private fun authorizationLines(state: GigAssignedAuthorizationState): List<String> =
    listOfNotNull(
        state.progress?.amountCents?.takeIf { state.again == null }?.let { "Agreed task amount: ${RefundValidation.money(it)}" },
        state.message,
        if (state.message == null || state.mayRenew) againMessage(state) ?: authorizationMessage(state) else null,
    )

private fun authorizationTitle(state: GigAssignedAuthorizationState): String =
    when (state.again) {
        "renew" -> "Renew the hold"
        "again" -> "Hold the money again"
        else -> "Task payment authorization"
    }

private fun continueLabel(state: GigAssignedAuthorizationState): String =
    when {
        state.mayRenew -> "Renew the hold"
        state.again != null -> "Hold ${amountOf(state)} again"
        else -> "Continue payment"
    }

private fun amountOf(state: GigAssignedAuthorizationState): String =
    state.progress?.amountCents?.let(RefundValidation::money) ?: "the amount"

/** The words for a hold that is held again or renewed, as on the website; null while it is checked, and for a first hold. */
private fun againMessage(state: GigAssignedAuthorizationState): String? {
    val receipt = state.progress
    val amount = amountOf(state)
    return when {
        state.again == null || state.busy || state.presentation != null || receipt == null -> null
        state.mayRenew ->
            "Work not done in time? $amount is held anew first, and only then is the hold you have now let go. " +
                "Your bank may show both for a short time. Nothing is charged."
        receipt.authorizationReady == true -> "$amount is held on your card, and charged once the work is confirmed."
        receipt.authorizationAvailableAt != null -> {
            val day = Instant.parse(receipt.authorizationAvailableAt).atZone(ZoneId.systemDefault()).format(DAY)
            "You can hold $amount again from $day."
        }
        receipt.canRetry == true ->
            "Nothing is held at the moment. $amount is held on your card again, and charged once the work is confirmed." +
                if (state.done) " If you don’t answer or report a problem within three days, it counts as confirmed." else ""
        else -> null
    }
}

private val DAY = DateTimeFormatter.ofPattern("EEEE, MMMM d", java.util.Locale.US)

private fun authorizationMessage(state: GigAssignedAuthorizationState): String {
    val receipt = state.progress
    return when {
        state.presentation != null -> "Checking payment before checkout… You can close this screen to stop waiting."
        state.busy -> "Checking the current authorization…"
        receipt?.cancellationPending == true ->
            "Cancellation is being confirmed. Payment cannot continue until its result is known. Check status again."
        receipt?.authorizationAvailableAt != null -> {
            val available =
                Instant.parse(receipt.authorizationAvailableAt).atZone(ZoneId.systemDefault())
                    .format(DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM))
            "Authorization opens $available. No new hold will be created before then."
        }
        receipt?.authorizationReady == true -> "The authorization hold is confirmed. The task payment has not been captured yet."
        receipt?.recoveryState == "action_required" -> "Continue to complete payment verification for this exact task amount."
        receipt?.canRetry == true && receipt.recoveryState == "pending" && receipt.paymentIntentId == null ->
            "You can authorize payment now. Complete it before the worker starts."
        receipt?.canRetry == true -> "Continue to recover this same payment authorization."
        receipt?.recoveryState == "pending" -> "The authorization is still pending. Check status to confirm its result."
        else -> "Payment needs verification. Check status again or contact support if it remains unresolved."
    }
}

@Composable
private fun AssignedAuthorizationSheet(
    presentation: GigAuthorizationPresentation,
    coordinator: GigAssignedAuthorizationCoordinator,
    amountCents: Int?,
) {
    val context = LocalContext.current
    val token = presentation.token
    val sheet = rememberPaymentSheet { coordinator.onSheetResult(token, StripePaymentSheets.checkoutOutcome(it)) }
    LaunchedEffect(token) {
        if (!coordinator.claimPresentation(token)) return@LaunchedEffect
        try {
            sheet.presentWithPaymentIntent(
                paymentIntentClientSecret = presentation.clientSecret,
                configuration =
                    StripePaymentSheets.paymentConfiguration(
                        context,
                        null,
                        null,
                        BuildConfig.STRIPE_PUBLISHABLE_KEY,
                        buttonLabel = amountCents?.let { "Hold ${RefundValidation.money(it)}" },
                    ),
            )
        } catch (_: IllegalStateException) {
            coordinator.presentationFailed(token)
        } catch (_: IllegalArgumentException) {
            coordinator.presentationFailed(token)
        }
    }
}

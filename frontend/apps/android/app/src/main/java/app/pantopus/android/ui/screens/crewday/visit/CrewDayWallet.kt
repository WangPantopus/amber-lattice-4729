package app.pantopus.android.ui.screens.crewday.visit

import android.content.Context
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import com.stripe.android.PaymentConfiguration
import com.stripe.android.googlepaylauncher.GooglePayEnvironment
import com.stripe.android.googlepaylauncher.GooglePayPaymentMethodLauncher
import com.stripe.android.googlepaylauncher.rememberGooglePayPaymentMethodLauncher
import com.stripe.android.paymentsheet.PaymentSheet
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withTimeoutOrNull

private const val READY_TIMEOUT_MS = 2_000L

/** Readiness is for one card form. Saving for later needs separate proof of support. */
internal class CrewDayWallet {
    val check = MutableStateFlow<CompletableDeferred<Boolean>?>(null)
    private var declined = false

    suspend fun ready(): Boolean {
        if (declined) return false
        val pending = CompletableDeferred<Boolean>()
        check.value = pending
        return try {
            withTimeoutOrNull(READY_TIMEOUT_MS) { pending.await() } == true
        } finally {
            check.compareAndSet(pending, null)
        }
    }

    fun refused(code: String?): Boolean {
        if (code != "WALLET_NOT_HERE") return false
        declined = true
        return true
    }
}

@Composable
internal fun CheckCrewWallet(wallet: CrewDayWallet) {
    val check by wallet.check.collectAsStateWithLifecycle()
    val pending = check ?: return
    val context = LocalContext.current
    val environment = remember(pending) { walletEnvironment(context) }
    if (environment == null) {
        LaunchedEffect(pending) { pending.complete(false) }
        return
    }
    key(pending) {
        // Read the device capability after the person's tap. Only PaymentSheet ever presents a wallet.
        rememberGooglePayPaymentMethodLauncher(
            config = GooglePayPaymentMethodLauncher.Config(environment, "US", "Pantopus"),
            readyCallback = { pending.complete(it) },
            resultCallback = {},
        )
    }
}

private fun walletEnvironment(context: Context): GooglePayEnvironment? {
    val key = runCatching { PaymentConfiguration.getInstance(context).publishableKey }.getOrNull().orEmpty()
    return when {
        key.contains("REPLACE_ME") -> null
        key.startsWith("pk_test_") -> GooglePayEnvironment.Test
        key.startsWith("pk_live_") -> GooglePayEnvironment.Production
        else -> null
    }
}

internal fun CrewDayCardAsk.Form.configuration(context: Context): PaymentSheet.Configuration {
    val offered = setup.payWith
    val device = walletEnvironment(context)
    StripePaymentSheets.configurePublishableKey(context, setup.publishableKey)
    val matches = ready && device != null && device == walletEnvironment(context)
    val permitted = offered?.use == "now" && "google_pay" in offered.wallets
    if (offered != null && !(matches && permitted)) {
        return PaymentSheet.Configuration.Builder("Pantopus").primaryButtonLabel(button).build()
    }
    return StripePaymentSheets.paymentConfiguration(context, null, null, buttonLabel = button)
}

/** PaymentSheet owns the whole next screen. Show the server's explanation before continuing to it. */
@Composable
internal fun CrewWalletNotice(
    text: String,
    onContinue: () -> Unit,
    onLeave: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onLeave,
        title = { Text("Payment method") },
        text = { Text(text) },
        confirmButton = { TextButton(onClick = onContinue) { Text("Continue") } },
        dismissButton = { TextButton(onClick = onLeave) { Text("Cancel") } },
    )
}

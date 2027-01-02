package app.pantopus.android.ui.screens.crewday.visit

import android.content.Context
import android.os.SystemClock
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
private const val OFFER_LIMIT_MS = 5 * 60_000L

/** In memory for one form only. Count from before setup, never from the end of a long review. */
internal class CrewWalletReady(private val key: String) {
    private val checkedAt = SystemClock.elapsedRealtime()

    fun matches(
        context: Context,
        offeredKey: String?,
    ): Boolean =
        key == offeredKey && key == walletKey(context) &&
            SystemClock.elapsedRealtime() - checkedAt in 0L until OFFER_LIMIT_MS
}

/** Readiness is for one card form. Saving for later needs separate proof of support. */
internal class CrewDayWallet {
    val check = MutableStateFlow<CompletableDeferred<CrewWalletReady?>?>(null)
    private var declined = false

    suspend fun ready(): CrewWalletReady? {
        if (declined) return null
        val pending = CompletableDeferred<CrewWalletReady?>()
        check.value = pending
        return try {
            withTimeoutOrNull(READY_TIMEOUT_MS) { pending.await() }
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
    val account = remember(pending) { walletKey(context) }
    val environment = account?.let(::walletEnvironment)
    if (account == null || environment == null) {
        LaunchedEffect(pending) { pending.complete(null) }
        return
    }
    key(pending) {
        // Read the device capability after the person's tap. Only PaymentSheet ever presents a wallet.
        rememberGooglePayPaymentMethodLauncher(
            config = GooglePayPaymentMethodLauncher.Config(environment, "US", "Pantopus"),
            readyCallback = { ready ->
                pending.complete(if (ready && account == walletKey(context)) CrewWalletReady(account) else null)
            },
            resultCallback = {},
        )
    }
}

// Crew setups name a platform key, never a connected account.
private fun walletKey(context: Context): String? =
    runCatching { PaymentConfiguration.getInstance(context) }.getOrNull()?.takeIf { it.stripeAccountId == null }?.publishableKey

private fun walletEnvironment(key: String): GooglePayEnvironment? =
    when {
        key.contains("REPLACE_ME") -> null
        key.startsWith("pk_test_") && key.removePrefix("pk_test_").isNotBlank() -> GooglePayEnvironment.Test
        key.startsWith("pk_live_") && key.removePrefix("pk_live_").isNotBlank() -> GooglePayEnvironment.Production
        else -> null
    }

/**
 * Whether Google Pay may stand in the sheet. Without `pay_with` the sheet is as it always was; with it, only what it lists, after a fresh
 * device check behind setup and any notice. The server still checks the actual hold at save.
 */
internal suspend fun CrewDayCardAsk.Form.recheck(
    context: Context,
    /** Null where no wallet is ever offered, as for an early reservation. */
    wallet: CrewDayWallet?,
): Boolean {
    val offered = setup.payWith ?: return true
    if (offered.use != "now" || "google_pay" !in offered.wallets) return false
    if (ready?.matches(context, setup.publishableKey) != true) return false
    return wallet?.ready()?.matches(context, setup.publishableKey) == true
}

internal fun CrewDayCardAsk.Form.configuration(
    context: Context,
    rechecked: Boolean,
): PaymentSheet.Configuration {
    StripePaymentSheets.configurePublishableKey(context, setup.publishableKey)
    return StripePaymentSheets.paymentConfiguration(
        context = context,
        customerId = null,
        ephemeralKey = null,
        buttonLabel = button,
        allowGooglePay = rechecked && (setup.payWith == null || ready?.matches(context, setup.publishableKey) == true),
    )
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

/** What only a visit's page does around the form: its wallets, and a last look at whether the form may still open. */
internal class CrewDayCardGuard(
    val wallet: CrewDayWallet,
    val asks: (CrewDayCardAsk) -> Boolean,
    /** Claims the form right before it opens. */
    val opens: (CrewDayCardAsk.Form) -> Boolean,
    val leaves: (CrewDayCardAsk) -> Unit,
)

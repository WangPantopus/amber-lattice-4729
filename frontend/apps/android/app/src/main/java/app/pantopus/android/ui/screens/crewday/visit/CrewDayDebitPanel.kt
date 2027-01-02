package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.PaymentSheet
import com.stripe.android.paymentsheet.PaymentSheetResult
import com.stripe.android.paymentsheet.rememberPaymentSheet

private const val USE_CARD = "Use my card instead"

@Composable
internal fun CrewDayDebitPanel(
    visit: CrewDayVisitDto,
    debit: CrewDayDebit,
    enabled: Boolean,
) {
    val person by debit.people.collectAsStateWithLifecycle(initialValue = null)
    val read = debit.visible(visit, person) ?: return
    CrewDayCard(Modifier.testTag("crewDay.visit.debit"), title = "Bank account") {
        CrewDayQuiet(read.bank.text)
        read.bank.account?.takeUnless { it in read.bank.text }?.let { CrewDayQuiet(it) }
        if (read.mayChoose || read.mayChange) {
            CrewDayButton(
                if (read.mayChange) USE_CARD else "Use a bank account",
                { debit.begin(read) },
                Modifier.testTag("crewDay.visit.debit.review"),
                CrewDayButtonStyle.Secondary,
                enabled = enabled,
            )
        }
    }
}

@Composable
internal fun CrewDayDebitHost(debit: CrewDayDebit) {
    val context = LocalContext.current
    LaunchedEffect(debit) { debit.people.collect { debit.changedPerson(it) } }
    LifecycleResumeEffect(debit) {
        onPauseOrDispose { debit.leave() }
    }
    debit.review?.let { ReviewDebit(it, debit) }
    val sheet =
        rememberPaymentSheet { result ->
            val error = (result as? PaymentSheetResult.Failed)?.let { StripePaymentSheets.said(it.error) }
            debit.bankClosed(result is PaymentSheetResult.Completed, error)
        }
    val present = debit.present
    LaunchedEffect(present) {
        val choice = present ?: return@LaunchedEffect
        val setup = choice.setup ?: return@LaunchedEffect
        if (!debit.opening(choice)) return@LaunchedEffect
        runCatching {
            val key = setup.publishableKey?.takeIf(String::isNotBlank) ?: BuildConfig.STRIPE_PUBLISHABLE_KEY
            require(key.isNotBlank() && !key.contains("REPLACE_ME"))
            StripePaymentSheets.configurePublishableKey(context, key)
            sheet.presentWithSetupIntent(
                setupIntentClientSecret = setup.clientSecret,
                configuration = PaymentSheet.Configuration.Builder("Pantopus").allowsDelayedPaymentMethods(true).build(),
            )
        }.onFailure { debit.bankClosed(false, "Your bank account couldn't be opened. Your card stays as it was.") }
    }
}

@Composable
private fun ReviewDebit(
    choice: CrewDayDebit.Review,
    debit: CrewDayDebit,
) {
    val read = choice.read
    val setup = choice.setup
    AlertDialog(
        onDismissRequest = debit::cancel,
        title = { Text(if (setup == null) "Use your card instead?" else "Pay from a bank account") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text(setup?.text ?: read.bank.text)
                if (setup == null) {
                    Text(crewDollars(requireNotNull(read.bank.totalCents)))
                    Text(requireNotNull(read.card))
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { debit.confirm(choice) }) { Text(if (setup == null) USE_CARD else "I agree") }
        },
        dismissButton = { TextButton(onClick = debit::cancel) { Text("Cancel") } },
    )
}

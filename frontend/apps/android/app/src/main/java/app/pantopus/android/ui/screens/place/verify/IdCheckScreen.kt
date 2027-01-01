package app.pantopus.android.ui.screens.place.verify

import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

private const val TITLE = "ID check"

/**
 * The ID check for residents (VERIFY2, SPEC-2 section 4): "Confirm with your ID", Stripe's page in a Custom Tab, then
 * "You're verified", "We couldn't confirm this automatically" with the other ways, or another try.
 */
@Composable
fun IdCheckScreen(
    onBack: () -> Unit,
    onDone: () -> Unit,
    onOpenMethod: (PlaceVerifyMethod) -> Unit,
    onMailCode: () -> Unit,
    viewModel: IdCheckViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResumed() }
    LaunchedEffect(state.openUrl) {
        state.openUrl?.let { url ->
            ExternalLinks.identityPageUri(url)?.let { uri ->
                runCatching { CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri) }
            }
            viewModel.consumeOpenUrl()
        }
    }
    when (state.stage) {
        IdCheckStage.INTRO, IdCheckStage.TRY_AGAIN -> IdIntroPage(state, viewModel::start, onBack, onOpenMethod)
        IdCheckStage.CHECKING -> IdCheckingPage(state, viewModel::checkAgain, onDone)
        IdCheckStage.VERIFIED ->
            FastVerifiedPage(
                FastCheckKind.ID,
                state.address.ifBlank { "this address" },
                state.renter,
                onMailCode = onMailCode.takeIf { state.options?.available("mail") != null },
                onDone = onDone,
            )
        IdCheckStage.NO_MATCH ->
            NotConfirmedPage(TITLE, state.options, PlaceVerifyMethod.ID, onDone, onOpenMethod, Modifier.testTag("idCheck.noMatch"))
    }
}

@Composable
private fun IdIntroPage(
    state: IdCheckUiState,
    onStart: () -> Unit,
    onBack: () -> Unit,
    onOpenMethod: (PlaceVerifyMethod) -> Unit,
) {
    FastCheckPage(
        title = TITLE,
        onBack = onBack,
        modifier = Modifier.testTag("idCheck.intro"),
        footer = {
            PrimaryButton(
                title = "Continue to Stripe",
                onClick = onStart,
                modifier = Modifier.fillMaxWidth().testTag("idCheck.continue"),
                isLoading = state.opening,
                isEnabled = !state.opening,
            )
        },
    ) {
        val again = state.stage == IdCheckStage.TRY_AGAIN
        FastCheckHeadline("Confirm with your ID")
        if (again) FastCheckNote(PantopusIcon.Info, "Stripe couldn't read that. Try again in good light.")
        FastCheckBody(
            "Stripe takes a photo of your ID and a selfie to check they match. We compare the name and address on it with your " +
                "account and this home.",
        )
        FastCheckNote(PantopusIcon.Lock, "We keep yes or no and the date, never your ID or its number.", sky = false)
        state.error?.let { IdCheckError(it) }
        // A photo Stripe can't read, or a check that can't start, still leaves the other ways.
        if (again || state.error != null) ConfirmWaysCard(state.options, PlaceVerifyMethod.ID, onOpenMethod)
    }
}

@Composable
private fun IdCheckingPage(
    state: IdCheckUiState,
    onCheckAgain: () -> Unit,
    onDone: () -> Unit,
) {
    FastCheckPage(
        title = TITLE,
        onBack = onDone,
        modifier = Modifier.testTag("idCheck.checking"),
        footer = {
            if (state.slow) {
                PrimaryButton(
                    title = "Check again",
                    onClick = onCheckAgain,
                    modifier = Modifier.fillMaxWidth().testTag("idCheck.checkAgain"),
                )
            }
            FastCheckTextButton("Not now", "idCheck.notNow", onDone)
        },
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(top = 40.dp).semantics { liveRegion = LiveRegionMode.Polite },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (!state.slow) {
                CircularProgressIndicator(
                    color = PantopusColors.primary600,
                    strokeWidth = 3.dp,
                    modifier = Modifier.padding(bottom = 18.dp).size(36.dp),
                )
            }
            FastCheckBody("Checking your ID. This usually takes under a minute.", textAlign = TextAlign.Center)
        }
        state.error?.let { IdCheckError(it) }
    }
}

@Composable
private fun IdCheckError(text: String) {
    Text(
        text,
        fontSize = 13.5.sp,
        lineHeight = 19.sp,
        color = PantopusColors.error,
        modifier = Modifier.fillMaxWidth().testTag("idCheck.error"),
    )
}

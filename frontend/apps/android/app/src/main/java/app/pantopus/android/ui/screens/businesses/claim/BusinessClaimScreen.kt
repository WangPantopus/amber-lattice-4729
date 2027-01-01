package app.pantopus.android.ui.screens.businesses.claim

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.shared.wizard.WizardIdentity
import app.pantopus.android.ui.screens.shared.wizard.WizardShell
import app.pantopus.android.ui.theme.PantopusColors

/** Test tag on the claim flow's root. */
const val BUSINESS_CLAIM_SCREEN_TAG: String = "businessClaimFlow"

/**
 * The claim banner's destination: K1 in claim mode for an existing business (its id arrives as
 * [BusinessClaimViewModel.EXISTING_BUSINESS_KEY]).
 */
@Composable
fun BusinessClaimScreen(
    onClose: () -> Unit,
    onOpenBusiness: (String) -> Unit,
    onUploadDocument: (String) -> Unit,
    viewModel: BusinessClaimViewModel = hiltViewModel(),
) {
    BusinessClaimFlow(
        viewModel = viewModel,
        onDismiss = onClose,
        onEnterManually = onClose,
        onOpenBusiness = onOpenBusiness,
        onUploadDocument = onUploadDocument,
    )
}

/** Boards K1–K6 in the wizard shell, in the business violet the create wizard uses. */
@Composable
fun BusinessClaimFlow(
    viewModel: BusinessClaimViewModel,
    onDismiss: () -> Unit,
    onEnterManually: () -> Unit,
    onOpenBusiness: (String) -> Unit,
    onUploadDocument: (String) -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val event by viewModel.events.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(event) {
        when (val current = event) {
            ClaimEvent.Dismiss -> onDismiss()
            ClaimEvent.EnterManually -> onEnterManually()
            is ClaimEvent.OpenBusiness -> onOpenBusiness(current.businessId)
            is ClaimEvent.UploadDocument -> onUploadDocument(current.businessId)
            is ClaimEvent.WriteToSupport ->
                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(current.url))) }
            null -> Unit
        }
        if (event != null) viewModel.acknowledgeEvent()
    }
    WizardShell(
        model = viewModel,
        modifier = Modifier.testTag(BUSINESS_CLAIM_SCREEN_TAG),
        identity = WizardIdentity.Business,
        handleSystemBack = true,
        scrollResetKey = state.page,
    ) {
        when (state.page) {
            ClaimPage.Find ->
                ClaimFindPage(
                    state = state,
                    onQueryChange = viewModel::setQuery,
                    onPick = viewModel::pick,
                    onWebsiteChange = viewModel::setWebsite,
                    onReadWebsite = viewModel::readWebsite,
                )
            ClaimPage.IsThisYou -> ClaimIsThisYouPage(state = state, onWriteToSupport = viewModel::writeToSupport)
            ClaimPage.Prove ->
                ClaimProvePage(
                    state = state,
                    actions =
                        ClaimProveActions(
                            onCode = viewModel::setCode,
                            onEmail = viewModel::setEmail,
                            onSubmit = viewModel::onPrimary,
                            onResend = viewModel::resend,
                            onCallMe = viewModel::callMe,
                            onTextMe = viewModel::textMe,
                            onTryAgain = viewModel::resend,
                            onAnotherWay = viewModel::tryAnotherWay,
                            onWriteToSupport = viewModel::writeToSupport,
                        ),
                )
            ClaimPage.OtherWays -> ClaimOtherWaysPage(state = state, onChoose = viewModel::chooseOther, onSkip = viewModel::skipForNow)
            ClaimPage.Confirm -> ClaimConfirmPage(state = state, onForm = viewModel::updateForm)
        }
    }
}

/** While the switch is being read for the first time: the page's background, nothing else (at most two seconds). */
@Composable
fun BusinessClaimGateHold() {
    Box(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("businessClaim.gate"))
}

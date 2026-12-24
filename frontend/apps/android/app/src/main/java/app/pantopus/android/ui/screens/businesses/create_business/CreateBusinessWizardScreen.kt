@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.create_business

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimFlow
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimGateHold
import app.pantopus.android.ui.screens.businesses.claim.BusinessClaimViewModel
import app.pantopus.android.ui.screens.businesses.claim.ClaimGate
import app.pantopus.android.ui.screens.businesses.create_business.steps.ConfirmStep
import app.pantopus.android.ui.screens.businesses.create_business.steps.LegalInfoStep
import app.pantopus.android.ui.screens.businesses.create_business.steps.PickCategoryStep
import app.pantopus.android.ui.screens.businesses.create_business.steps.ProfileStep
import app.pantopus.android.ui.screens.businesses.create_business.steps.ProfileStepCallbacks
import app.pantopus.android.ui.screens.shared.wizard.WizardIdentity
import app.pantopus.android.ui.screens.shared.wizard.WizardShell

/** Test tag applied to the Create Business wizard root. */
const val CREATE_BUSINESS_SCREEN_TAG: String = "createBusinessWizard"

/**
 * A12.10 Create Business wizard composable. Wraps [WizardShell] with
 * the four create-business steps and threads [WizardIdentity.Business]
 * through so the progress rail and the primary CTA render in violet.
 */
@Suppress("LongMethod") // today's wizard, and the claim flow's gate ahead of it
@Composable
fun CreateBusinessWizardScreen(
    onDismiss: () -> Unit,
    onOpenBusiness: (String) -> Unit,
    onUploadDocument: (String) -> Unit = onOpenBusiness,
    viewModel: CreateBusinessWizardViewModel = hiltViewModel(),
    claimViewModel: BusinessClaimViewModel = hiltViewModel(),
) {
    // While `business_claim` is on the wizard opens on Find your business (K1–K6); "enter it myself" comes here.
    val gate by claimViewModel.gate.collectAsStateWithLifecycle()
    var manual by rememberSaveable { mutableStateOf(false) }
    when {
        manual || gate == ClaimGate.Manual -> Unit
        gate == ClaimGate.Checking -> {
            BusinessClaimGateHold()
            return
        }
        else -> {
            BusinessClaimFlow(
                viewModel = claimViewModel,
                onDismiss = onDismiss,
                onEnterManually = { manual = true },
                onOpenBusiness = onOpenBusiness,
                onUploadDocument = onUploadDocument,
            )
            return
        }
    }
    val state by viewModel.state.collectAsStateWithLifecycle()
    BusinessCreationNavigation(viewModel, onDismiss, onOpenBusiness)

    LaunchedEffect(Unit) {
        Analytics.track(
            AnalyticsEvent.ScreenCreateBusinessStepViewed(
                stepNumber = state.currentStep.stepNumber,
                stepName = state.currentStep.name.lowercase(),
            ),
        )
    }

    WizardShell(
        model = viewModel,
        modifier = Modifier.testTag(CREATE_BUSINESS_SCREEN_TAG),
        identity = WizardIdentity.Business,
        handleSystemBack = true,
    ) {
        when (state.currentStep) {
            // One step for browsing and searching, so the search field stays mounted while typing.
            CreateBusinessStep.PickCategory ->
                PickCategoryStep(
                    state = state,
                    onSearchTextChanged = viewModel::setSearchText,
                    onPickCategory = viewModel::selectCategory,
                    onPickHit = viewModel::selectSearchHit,
                    onUseCustomCategory = viewModel::useSearchTextAsCustomCategory,
                    onCustomCategoryChanged = viewModel::setCustomCategory,
                )
            CreateBusinessStep.LegalInfo ->
                LegalInfoStep(
                    state = state,
                    onNameChange = viewModel::setBusinessName,
                    onUsernameChange = viewModel::setUsername,
                    onEmailChange = viewModel::setEmail,
                    onDescriptionChange = viewModel::setDescription,
                    onEntityTypeChange = viewModel::setEntityType,
                )
            CreateBusinessStep.Profile ->
                ProfileStep(
                    state = state,
                    callbacks =
                        ProfileStepCallbacks(
                            onAddressChange = viewModel::setAddress,
                            onSuiteChange = viewModel::setSuite,
                            onCityChange = viewModel::setCity,
                            onStateChange = viewModel::setState,
                            onZipChange = viewModel::setZip,
                            onSkipLocation = viewModel::skipLocation,
                            onUnskipLocation = viewModel::unskipLocation,
                            onSkipHours = viewModel::skipHours,
                            onUnskipHours = viewModel::unskipHours,
                            onToggleDayClosed = viewModel::toggleDayClosed,
                            onHoursDayChange = viewModel::setHoursDay,
                            onLogoPicked = viewModel::setLogoPick,
                            onClearLogo = viewModel::clearLogoPick,
                            onSkipLogo = viewModel::skipLogo,
                            onUnskipLogo = viewModel::unskipLogo,
                        ),
                )
            CreateBusinessStep.Confirm -> ConfirmStep(state = state)
        }
    }
}

@Composable
private fun BusinessCreationNavigation(
    viewModel: CreateBusinessWizardViewModel,
    onDismiss: () -> Unit,
    onOpenBusiness: (String) -> Unit,
) {
    val pendingEvent by viewModel.pendingEvent.collectAsStateWithLifecycle()
    LaunchedEffect(pendingEvent) {
        when (val event = pendingEvent) {
            CreateBusinessOutboundEvent.Dismiss -> {
                viewModel.acknowledgeEvent()
                onDismiss()
            }
            is CreateBusinessOutboundEvent.OpenBusinessDashboard -> {
                viewModel.acknowledgeEvent()
                onOpenBusiness(event.businessId)
            }
            null -> Unit
        }
    }
}

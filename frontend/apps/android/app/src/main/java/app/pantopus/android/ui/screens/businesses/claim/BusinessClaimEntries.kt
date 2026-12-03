@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.businesses.claim

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessClaimRepository
import app.pantopus.android.data.businesses.BusinessSwitch
import app.pantopus.android.data.businesses.ClaimProof
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What the owner dashboard adds while the switches are on: the claim banner and "Your business file". */
data class BusinessClaimEntriesState(
    /** Unverified (or only self-attested) and `business_claim` is on for this person. */
    val showsClaimBanner: Boolean = false,
    /** A postcard code is on its way: the banner asks for it. */
    val waitingForPostcard: Boolean = false,
    /** `business_file` is on for this person. */
    val showsFile: Boolean = false,
)

/**
 * Reads the two switches and the business's claim status for its dashboard. `GET /:businessId/claim/status` answers
 * only someone with `profile.edit` while `business_claim` is on, so a teammate without it (or anyone while the switch is
 * off) sees nothing new.
 */
@HiltViewModel
class BusinessClaimEntriesViewModel
    @Inject
    constructor(
        private val claims: BusinessClaimRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ID_KEY).orEmpty()
        private val _state = MutableStateFlow(BusinessClaimEntriesState())
        val state: StateFlow<BusinessClaimEntriesState> = _state.asStateFlow()

        fun refresh() {
            if (businessId.isBlank()) return
            viewModelScope.launch {
                val claimOn = async { claims.isOn(BusinessSwitch.Claim) }
                val fileOn = async { claims.isOn(BusinessSwitch.File) }
                val status =
                    if (claimOn.await()) (claims.claimStatus(businessId) as? NetworkResult.Success)?.data else null
                val verified = status?.verificationStatus in VERIFIED
                _state.value =
                    BusinessClaimEntriesState(
                        showsClaimBanner = status != null && !verified,
                        waitingForPostcard = status?.pending?.any { it.method == ClaimProof.MailCode.wire } == true,
                        showsFile = fileOn.await(),
                    )
            }
        }

        companion object {
            /** The owner dashboard's nav arg (`ChildRoutes.BUSINESS_OWNER_ID_KEY`). */
            const val BUSINESS_ID_KEY = "businessId"
            private val VERIFIED = setOf("document_verified", "government_verified")
        }
    }

/** The banner and the file row, drawn above the dashboard's sections; nothing while both switches are off. */
@Composable
fun BusinessClaimEntries(
    onClaim: () -> Unit,
    onOpenFile: () -> Unit,
    viewModel: BusinessClaimEntriesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    if (!state.showsClaimBanner && !state.showsFile) return
    Column(modifier = Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        if (state.showsClaimBanner) {
            EntryCard(
                icon = PantopusIcon.ShieldCheck,
                title = if (state.waitingForPostcard) "Enter the code from your postcard" else "Prove this business is yours",
                detail =
                    if (state.waitingForPostcard) {
                        "When the postcard comes, enter its code to get your verified badge."
                    } else {
                        "Find its public record and prove it in about a minute. Verified pages show a badge."
                    },
                accent = true,
                onClick = onClaim,
                testTag = "businessOwner.claimBanner",
            )
        }
        if (state.showsFile) {
            EntryCard(
                icon = PantopusIcon.FileText,
                title = "Your business file",
                detail = "What public records say about you. Confirm, fix or hide each line.",
                accent = false,
                onClick = onOpenFile,
                testTag = "businessOwner.businessFile",
            )
        }
    }
}

@Composable
private fun EntryCard(
    icon: PantopusIcon,
    title: String,
    detail: String,
    accent: Boolean,
    onClick: () -> Unit,
    testTag: String,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(if (accent) PantopusColors.businessBg else PantopusColors.appSurface)
                .border(1.dp, if (accent) PantopusColors.business else PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 64.dp)
                .padding(Spacing.s4)
                .testTag(testTag)
                .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 24.dp, tint = PantopusColors.business)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold), color = PantopusColors.appText)
            Text(detail, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
    }
}

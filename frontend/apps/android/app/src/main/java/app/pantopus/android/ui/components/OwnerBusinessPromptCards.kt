@file:Suppress("MagicNumber")

package app.pantopus.android.ui.components

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessdiscovery.BusinessOwnerPromptResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businessdiscovery.BusinessDiscoveryRepository
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

private const val PREFS_NAME = "pantopus_wave4_prompts"
private const val KEY_GIG_DISMISSED = "gig_dismissed"
private const val KEY_WALLET_DISMISSED = "wallet_dismissed"

/** Dedicated lightweight ViewModel for Wave 4 sole-proprietor prompt eligibility (Step 6b). */
@HiltViewModel
class OwnerPromptViewModel
    @Inject
    constructor(
        private val repository: BusinessDiscoveryRepository,
    ) : ViewModel() {
        private val _prompt = MutableStateFlow<BusinessOwnerPromptResponse?>(null)
        val prompt: StateFlow<BusinessOwnerPromptResponse?> = _prompt.asStateFlow()
        private var loaded = false

        fun loadIfNeeded() {
            if (loaded) return
            loaded = true
            viewModelScope.launch {
                val res = repository.ownerPrompt()
                if (res is NetworkResult.Success) {
                    _prompt.value = res.data
                }
            }
        }
    }

/** Wave 4 (Step 6b): Wallet upgrade card after 2+ received service payments when user has no business page yet. */
@Composable
fun WalletBusinessUpgradeCard(
    onCreateBusiness: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: OwnerPromptViewModel = hiltViewModel(),
) {
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }
    var dismissed by remember { mutableStateOf(prefs.getBoolean(KEY_WALLET_DISMISSED, false)) }
    val prompt by viewModel.prompt.collectAsStateWithLifecycle()

    LaunchedEffect(dismissed) {
        if (!dismissed) viewModel.loadIfNeeded()
    }

    val eligible = prompt?.takeIf { it.showWalletPrompt } ?: return
    if (dismissed) return

    OwnerPromptCard(
        title = "Upgrade to a Pantopus Business page",
        body =
            "You've been paid ${eligible.receivedPersonPayments} times for services here. " +
                "Make a free business page for branded invoices, a public profile, and verification.",
        cta = "Create free business page",
        tag = "wallet.businessUpgradePrompt",
        onCta = onCreateBusiness,
        onDismiss = {
            dismissed = true
            prefs.edit().putBoolean(KEY_WALLET_DISMISSED, true).apply()
        },
        modifier = modifier,
    )
}

/** Wave 4 (Step 6b): Post-Gig 60-second business page card for workers who don't have a business page yet. */
@Composable
fun GigWorkerBusinessPromptCard(
    onCreateBusiness: () -> Unit,
    modifier: Modifier = Modifier,
    viewModel: OwnerPromptViewModel = hiltViewModel(),
) {
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }
    var dismissed by remember { mutableStateOf(prefs.getBoolean(KEY_GIG_DISMISSED, false)) }
    val prompt by viewModel.prompt.collectAsStateWithLifecycle()

    LaunchedEffect(dismissed) {
        if (!dismissed) viewModel.loadIfNeeded()
    }

    if (dismissed || prompt?.showGigPrompt != true) return

    OwnerPromptCard(
        title = "Offer this to more people nearby?",
        body = "Create your free Pantopus business page in 60 seconds so people nearby can find and hire you.",
        cta = "Create free business page",
        tag = "gigDetail.workerBusinessPrompt",
        onCta = onCreateBusiness,
        onDismiss = {
            dismissed = true
            prefs.edit().putBoolean(KEY_GIG_DISMISSED, true).apply()
        },
        modifier = modifier,
    )
}

/** Wave 4 Option A ($0 SMS, zero TCPA risk): owner shares a claim/list link directly with their worker. */
@Composable
fun GigOwnerInviteWorkerCard(
    workerName: String?,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s4)
                .testTag("gigDetail.ownerInviteWorker"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Loved their work?", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(
                "Send them a free link to list their services on Pantopus.",
                fontSize = 12.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
        val pill = RoundedCornerShape(Radii.md)
        Box(
            modifier =
                Modifier
                    .clip(pill)
                    .background(PantopusColors.primary50)
                    .clickable(role = Role.Button) {
                        val url = InviteLinks.businessInviteUrl(workerName.orEmpty())
                        context.shareText("${InviteLinks.BUSINESS_INVITE_MESSAGE} $url", "Invite to Pantopus")
                    }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text("Invite", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
        }
    }
}

@Composable
private fun OwnerPromptCard(
    title: String,
    body: String,
    cta: String,
    tag: String,
    onCta: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s4)
                .testTag(tag),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier =
                    Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.primary50),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Store,
                    contentDescription = null,
                    size = 18.dp,
                    tint = PantopusColors.primary600,
                )
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                Text(body, fontSize = 12.sp, color = PantopusColors.appTextSecondary)
            }
            Box(
                modifier =
                    Modifier
                        .size(28.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(role = Role.Button, onClick = onDismiss),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.X,
                    contentDescription = "Dismiss",
                    size = 16.dp,
                    tint = PantopusColors.appTextSecondary,
                )
            }
        }
        val btnShape = RoundedCornerShape(Radii.md)
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(btnShape)
                    .background(PantopusColors.primary600)
                    .clickable(role = Role.Button, onClick = onCta)
                    .padding(vertical = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(cta, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
        }
    }
}

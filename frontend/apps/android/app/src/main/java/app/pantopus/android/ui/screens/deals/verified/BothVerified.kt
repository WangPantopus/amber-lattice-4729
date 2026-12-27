@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.deals.verified

import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.deals.VerifyButtonDto
import app.pantopus.android.data.api.models.deals.VerifyNeedDto
import app.pantopus.android.data.deals.IdentityBack
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.place.verify.PlaceVerifySheet
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/**
 * Pantopus hires by itself, and lets somebody be hired by itself, only when both have a verified home and a verified identity.
 * In the place of what they can't choose yet: why, how the two stand, and the one next step.
 */
@Composable
fun BothVerified(
    line: String,
    needs: List<VerifyNeedDto>,
    back: IdentityBack,
    ways: VerifyWays,
    online: Boolean,
    /** Reads the page again: something may stand differently. */
    onRead: () -> Unit,
    modifier: Modifier = Modifier,
    /** Filled where it is the only thing to do on the page. */
    kind: CareButtonKind = CareButtonKind.Outlined,
    viewModel: IdentityCheckViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var verifies by rememberSaveable { mutableStateOf<String?>(null) }
    val identity = needs.firstOrNull { it.kind == VerifyNeedDto.IDENTITY }?.state
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.returned(identity, onRead) }
    LaunchedEffect(ui.openUrl) {
        ui.openUrl?.let { url ->
            ExternalLinks.identityPageUri(url)?.let { uri ->
                runCatching { CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri) }
            }
            viewModel.opened()
        }
    }
    val step = needs.firstNotNullOfOrNull { it.button }
    val press: (() -> Unit)? =
        when (step?.action) {
            VerifyButtonDto.ADD_HOME -> ({ ways.onAddHome(true) })
            VerifyButtonDto.VERIFY_HOME -> step.homeId?.let { id -> { verifies = id } }
            VerifyButtonDto.VERIFY_IDENTITY -> ({ viewModel.start(back, onRead) })
            VerifyButtonDto.EDIT_NAME -> ways.onEditName
            else -> null
        }
    DealCard(line, null, modifier.testTag("verified.card"), tone = DealTone.Info) {
        DealGroup(Modifier.padding(top = 8.dp)) {
            needs.forEach { NeedRow(it) }
            ui.said?.let { DealSaid(it, Modifier.testTag("verified.said")) }
            if (step != null && press != null) {
                val asksStripe = step.action == VerifyButtonDto.VERIFY_IDENTITY
                CareButton(
                    step.label,
                    press,
                    Modifier.fillMaxWidth().testTag("verified.${step.action}"),
                    enabled = online || !asksStripe,
                    kind = kind,
                    busy = ui.opening,
                )
            }
        }
    }
    verifies?.let { homeId -> VerifyHomeSheet(homeId, ways, viewModel) { verifies = null } }
}

/** The app's own sheet for verifying a home, over this page. */
@Composable
private fun VerifyHomeSheet(
    homeId: String,
    ways: VerifyWays,
    viewModel: IdentityCheckViewModel,
    onClose: () -> Unit,
) {
    val address by produceState("", homeId) { value = viewModel.addressOf(homeId) }
    PlaceVerifySheet(
        address = address,
        homeId = homeId,
        onStart = { method ->
            onClose()
            ways.onVerifyHome(homeId, method, address)
        },
        onDismiss = onClose,
        onOpenDocumentStatus = {
            onClose()
            ways.onHomeStatus(homeId)
        },
    )
}

@Composable
private fun NeedRow(need: VerifyNeedDto) =
    Row(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.testTag("verified.need.${need.kind}"),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val isDone = need.state == VerifyNeedDto.DONE
        PantopusIconImage(
            when (need.state) {
                VerifyNeedDto.DONE -> PantopusIcon.CheckCircle
                VerifyNeedDto.CHECKING -> PantopusIcon.Clock
                else -> PantopusIcon.Circle
            },
            null,
            modifier = Modifier.padding(top = 1.dp),
            size = 20.dp,
            tint = if (isDone) PantopusColors.success else PantopusColors.appTextSecondary,
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(need.title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(
                need.mark,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                color = if (isDone) PantopusColors.success else PantopusColors.appTextSecondary,
            )
            need.line?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appText) }
        }
    }

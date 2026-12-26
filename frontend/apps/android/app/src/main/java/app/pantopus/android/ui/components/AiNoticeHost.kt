@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.core.security.findFragmentActivity
import app.pantopus.android.data.ai.AiNotice
import app.pantopus.android.data.ai.AiNoticeCopy
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

@HiltViewModel
class AiNoticeViewModel
    @Inject
    constructor(
        val notice: AiNotice,
        val network: NetworkMonitor,
    ) : ViewModel()

/**
 * The notice before the first use of Pantopus AI ([AiNotice]): who runs it, what is sent, "Continue" or "Not now". Once,
 * beside the step-up sheet, so it comes over whatever screen the person uses the AI from. Closing it is "Not now".
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AiNoticeHost(viewModel: AiNoticeViewModel = hiltViewModel()) {
    val notice = viewModel.notice
    val asking by notice.asking.collectAsStateWithLifecycle()
    val why by notice.why.collectAsStateWithLifecycle()
    val activity = LocalContext.current.findFragmentActivity()
    DisposableEffect(notice) {
        notice.attach()
        onDispose { notice.detach(comesBack = activity?.isChangingConfigurations == true) }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(notice, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            notice.cameToFront()
            viewModel.network.isOnline.collect { online -> if (online) notice.settle() }
        }
    }
    if (!asking) return
    ModalBottomSheet(
        onDismissRequest = { notice.answer(false) },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag("aiNotice"),
    ) {
        AiNoticeContent(why = why, onAnswer = notice::answer)
    }
}

@Composable
internal fun AiNoticeContent(
    why: String? = null,
    onAnswer: (Boolean) -> Unit,
) {
    val links = LocalUriHandler.current
    Column(Modifier.fillMaxWidth().padding(horizontal = Spacing.s6).padding(bottom = Spacing.s6)) {
        // Only the words scroll: both answers stay in sight, also with the phone sideways and in large text.
        Column(
            modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            AiNoticeWords(why) { links.openUri(AiNoticeCopy.PRIVACY_URL) }
        }
        Column(Modifier.padding(top = Spacing.s3), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            PrimaryButton(title = "Continue", onClick = { onAnswer(true) }, modifier = Modifier.fillMaxWidth().testTag("aiNotice.continue"))
            GhostButton(title = "Not now", onClick = { onAnswer(false) }, modifier = Modifier.fillMaxWidth().testTag("aiNotice.notNow"))
        }
    }
}

@Composable
private fun AiNoticeWords(
    why: String?,
    onPrivacy: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
        PantopusIconImage(icon = PantopusIcon.Sparkles, contentDescription = null, tint = PantopusColors.primary600)
        Text(
            AiNoticeCopy.TITLE,
            style = PantopusTextStyle.h3,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
    }
    listOfNotNull(why, AiNoticeCopy.RUNS_ON, AiNoticeCopy.SENDS, AiNoticeCopy.TRAINING).forEach {
        Text(it, style = PantopusTextStyle.body, color = PantopusColors.appText)
    }
    TextButton(
        onClick = onPrivacy,
        // In line with the words above it.
        contentPadding = PaddingValues(0.dp),
        modifier = Modifier.testTag("aiNotice.privacy"),
    ) {
        Text("Privacy policy", color = PantopusColors.primary600, textDecoration = TextDecoration.Underline)
    }
}

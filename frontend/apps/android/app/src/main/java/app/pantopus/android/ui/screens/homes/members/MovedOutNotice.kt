@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.homes.members

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimActionButton
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimActionTone
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

private const val TOAST_MS = 4_000L

/** Above this text size the two answers stack, so neither label is cut. */
private const val STACKED_FONT_SCALE = 1.3f

/**
 * "This person moved out" on a Home's Members screen: someone who lives here told Pantopus this person moved out. They
 * keep their access while Pantopus looks into it, and can say they still live here, or leave the Home. Same words as the
 * web's `components/home/members/MovedOutNotice.tsx` and iOS `MovedOutNotice`.
 */
@Composable
internal fun MovedOutNotice(viewModel: MembersListViewModel) {
    val report by viewModel.movedOutAboutYou.collectAsStateWithLifecycle()
    val busy by viewModel.answeringMovedOut.collectAsStateWithLifecycle()
    report?.let {
        MovedOutNoticeCard(
            answered = it.answered,
            isBusy = busy,
            onStillHere = viewModel::answerStillHere,
            onMovedOut = viewModel::leaveHome,
        )
    }
}

@Composable
internal fun MovedOutNoticeCard(
    answered: Boolean,
    isBusy: Boolean,
    onStillHere: () -> Unit,
    onMovedOut: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .clip(shape)
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, shape)
                .padding(Spacing.s3)
                .testTag("membersMovedOut"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = "Do you still live here?",
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.warning,
            modifier = Modifier.semantics { heading() }.testTag("membersMovedOut_heading"),
        )
        Text(
            text =
                "Someone who lives here told Pantopus you moved out. You keep your access while Pantopus looks into it." +
                    if (answered) " You said you still live here." else "",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextStrong,
            modifier = Modifier.testTag("membersMovedOut_body"),
        )
        if (isBusy) {
            Box(Modifier.fillMaxWidth().heightIn(min = 44.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(
                    modifier = Modifier.size(24.dp).testTag("membersMovedOut_busy"),
                    color = PantopusColors.primary600,
                )
            }
        } else {
            MovedOutAnswers(answered, onStillHere, onMovedOut)
        }
    }
}

@Composable
private fun MovedOutAnswers(
    answered: Boolean,
    onStillHere: () -> Unit,
    onMovedOut: () -> Unit,
) {
    val stillHere: @Composable RowScope.() -> Unit = {
        HomeClaimActionButton(
            title = "I still live here",
            icon = PantopusIcon.Check,
            tone = HomeClaimActionTone.Accept,
            tag = "membersMovedOut_stillHere",
            onClick = onStillHere,
        )
    }
    val movedOut: @Composable RowScope.() -> Unit = {
        HomeClaimActionButton(
            title = "I moved out",
            icon = PantopusIcon.DoorOpen,
            tone = HomeClaimActionTone.Neutral,
            tag = "membersMovedOut_movedOut",
            onClick = onMovedOut,
        )
    }
    if (!answered && LocalDensity.current.fontScale > STACKED_FONT_SCALE) {
        Row(Modifier.fillMaxWidth()) { stillHere() }
        Row(Modifier.fillMaxWidth()) { movedOut() }
    } else {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (!answered) stillHere()
            movedOut()
        }
    }
}

/** "Moved out?" asks first and says what happens. */
@Composable
internal fun MovedOutDialog(
    name: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    val (title, message) = MembersListViewModel.movedOutPrompt(name)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag("membersList_movedOutConfirm")) { Text("Tell Pantopus") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** The confirmation after a report or an answer. */
@Composable
internal fun MembersToast(
    viewModel: MembersListViewModel,
    modifier: Modifier = Modifier,
) {
    val text by viewModel.toast.collectAsStateWithLifecycle()
    text?.let {
        LaunchedEffect(it) {
            delay(TOAST_MS)
            viewModel.clearToast()
        }
        Toast(
            message = ToastMessage(text = it, kind = ToastKind.Success),
            // Above the invite button.
            modifier = modifier.padding(bottom = Spacing.s16 + Spacing.s10).testTag("membersList_toast"),
        )
    }
}

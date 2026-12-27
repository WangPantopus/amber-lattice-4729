@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.settings.help

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailShell
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Settings → Help → Send feedback: a form inside the app (no email app, no browser) that sends the person's words
 * to the team. Google Play's Child Safety Standards policy asks for an in-app feedback mechanism; a child safety
 * concern goes to the safety inbox.
 */
@Composable
fun SendFeedbackScreen(
    onBack: () -> Unit,
    viewModel: SendFeedbackViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val kind by viewModel.kind.collectAsStateWithLifecycle()
    val message by viewModel.message.collectAsStateWithLifecycle()

    ContentDetailShell(
        title = "Send feedback",
        onBack = onBack,
        header = {
            Column(
                modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Text(
                    text = "Tell us what's on your mind",
                    style = PantopusTextStyle.h2,
                    color = PantopusColors.appText,
                )
                viewModel.about?.let {
                    Text(
                        text = "About: $it",
                        style = PantopusTextStyle.body,
                        color = PantopusColors.appText,
                        modifier = Modifier.testTag("sendFeedback.about"),
                    )
                }
                Text(
                    text = "We read every message. You don't need to leave the app to reach us.",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
        },
        body = {
            if (state is SendFeedbackUiState.Sent) {
                SentBody(onDone = onBack)
            } else {
                FormBody(
                    state = state,
                    kind = kind,
                    message = message,
                    canSend = viewModel.canSend(),
                    onSelectKind = viewModel::selectKind,
                    onMessageChange = viewModel::updateMessage,
                    onSend = viewModel::send,
                )
            }
        },
    )
}

@Composable
private fun FormBody(
    state: SendFeedbackUiState,
    kind: FeedbackKind,
    message: String,
    canSend: Boolean,
    onSelectKind: (FeedbackKind) -> Unit,
    onMessageChange: (String) -> Unit,
    onSend: () -> Unit,
) {
    val isSending = state is SendFeedbackUiState.Sending
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .testTag("sendFeedback"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                text = "What's it about?",
                style = PantopusTextStyle.caption,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.semantics { heading() },
            )
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorderSubtle, RoundedCornerShape(Radii.lg)),
            ) {
                FeedbackKind.values().forEachIndexed { index, option ->
                    KindRow(option, isSelected = option == kind, onTap = { onSelectKind(option) })
                    if (index != FeedbackKind.values().lastIndex) {
                        Box(
                            modifier =
                                Modifier
                                    .padding(start = Spacing.s4)
                                    .fillMaxWidth()
                                    .height(1.dp)
                                    .background(PantopusColors.appBorderSubtle),
                        )
                    }
                }
            }
        }

        if (kind == FeedbackKind.ChildSafety) {
            Text(
                text =
                    "If a child is in immediate danger, call your local emergency number first. " +
                        "To report a post or a person, you can also use Report on their menu (•••). " +
                        "Pantopus has zero tolerance for child sexual abuse and exploitation, and we report it " +
                        "to the authorities.",
                style = PantopusTextStyle.small,
                color = PantopusColors.appText,
                modifier = Modifier.testTag("sendFeedback.childSafetyNote"),
            )
        }

        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                text = "Your message",
                style = PantopusTextStyle.caption,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.semantics { heading() },
            )
            Box(
                modifier =
                    Modifier
                        .keepsKeyboard()
                        .fillMaxWidth()
                        .heightIn(min = 140.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorderSubtle, RoundedCornerShape(Radii.md))
                        .padding(Spacing.s3),
            ) {
                BasicTextField(
                    value = message,
                    onValueChange = onMessageChange,
                    enabled = !isSending,
                    textStyle = PantopusTextStyle.body.copy(color = PantopusColors.appText),
                    cursorBrush = SolidColor(PantopusColors.primary600),
                    minLines = 6,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .testTag("sendFeedback.message")
                            .semantics { contentDescription = "Your message" },
                    decorationBox = { inner ->
                        if (message.isEmpty()) {
                            Text(text = kind.prompt, style = PantopusTextStyle.body, color = PantopusColors.appTextMuted)
                        }
                        inner()
                    },
                )
            }
        }

        if (state is SendFeedbackUiState.Failed) {
            Text(
                text = state.message,
                style = PantopusTextStyle.small,
                color = PantopusColors.error,
                modifier = Modifier.testTag("sendFeedback.error"),
            )
        }

        PrimaryButton(
            title = "Send",
            onClick = onSend,
            isEnabled = canSend,
            isLoading = isSending,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .testTag("sendFeedback.send"),
        )
    }
}

@Composable
private fun KindRow(
    kind: FeedbackKind,
    isSelected: Boolean,
    onTap: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(onClick = onTap)
                .padding(horizontal = Spacing.s4)
                .testTag("sendFeedback.kind.${kind.key}")
                .semantics {
                    contentDescription = kind.label
                    selected = isSelected
                },
    ) {
        Text(
            text = kind.label,
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        Box(
            modifier =
                Modifier
                    .size(22.dp)
                    .clip(CircleShape)
                    .border(1.5.dp, if (isSelected) PantopusColors.primary600 else PantopusColors.appBorder, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (isSelected) {
                Box(
                    modifier =
                        Modifier
                            .size(11.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.primary600),
                )
            }
        }
    }
}

@Composable
private fun SentBody(onDone: () -> Unit) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .testTag("sendFeedback.sent"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Text(
            text = "Thank you. We got your message.",
            style = PantopusTextStyle.h3,
            color = PantopusColors.appText,
        )
        Text(
            text = "A real person reads every one. If it needs an answer, we'll reply to the email on your account.",
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
        PrimaryButton(
            title = "Done",
            onClick = onDone,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .testTag("sendFeedback.done"),
        )
    }
}

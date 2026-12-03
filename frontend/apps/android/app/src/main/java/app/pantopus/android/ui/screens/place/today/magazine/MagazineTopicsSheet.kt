package app.pantopus.android.ui.screens.place.today.magazine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.aroundyou.MagazineTopicDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/**
 * Topics (⚙ on Today's Around you, `CONTRACT.md` §4): the topics the server says can be muted, each On or Muted. A
 * change is saved at once (`PUT /api/around-you/preferences`) and applies to Around you and the Morning and Evening
 * Briefings. Twins: iOS's Topics sheet, the web's Topics popover.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MagazineTopicsSheet(
    topics: List<MagazineTopicDto>,
    muted: Set<String>,
    onSetMuted: (Set<String>) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
        modifier = Modifier.testTag("aroundYouTopicsSheet"),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = Spacing.s5),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Around you topics",
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                TextButton(onClick = onDismiss, modifier = Modifier.testTag("aroundYouTopicsDone")) {
                    Text("Done", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
                }
            }
            Text(
                "All local topics are on by default. Mute any topic anytime; mutes also apply to your Morning and Evening Briefings.",
                fontSize = 14.sp,
                lineHeight = 20.sp,
                color = PantopusColors.appTextSecondary,
            )
            Spacer(Modifier.height(Spacing.s2))
            if (topics.isEmpty()) {
                Text("No topics can be muted here yet.", fontSize = 14.sp, color = PantopusColors.appTextSecondary)
            }
            topics.forEach { topic ->
                val on = topic.id !in muted
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 56.dp)
                            .toggleable(value = on, role = Role.Switch) { now ->
                                onSetMuted(if (now) muted - topic.id else muted + topic.id)
                            }
                            .semantics { stateDescription = if (on) "On" else "Muted" }
                            .testTag("aroundYouTopic_${topic.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    Text(
                        topic.label,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Medium,
                        color = PantopusColors.appText,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        if (on) "On" else "Muted",
                        fontSize = 14.sp,
                        color = if (on) PantopusColors.success else PantopusColors.appTextMuted,
                    )
                    // The row is the control (one TalkBack node); the switch only draws its state.
                    Switch(
                        checked = on,
                        onCheckedChange = null,
                        colors =
                            SwitchDefaults.colors(
                                checkedTrackColor = PantopusColors.primary600,
                                uncheckedTrackColor = PantopusColors.appBorderStrong,
                                uncheckedBorderColor = PantopusColors.appBorderStrong,
                                uncheckedThumbColor = PantopusColors.appSurface,
                            ),
                    )
                }
            }
            Spacer(Modifier.height(Spacing.s6))
        }
    }
}

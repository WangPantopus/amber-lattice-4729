@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.calls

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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.calls.CallPersonDto
import app.pantopus.android.data.calls.CallsRepository
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/** What the app's own screens ask about calls. */
@HiltViewModel
class CallInAppViewModel
    @Inject
    constructor(
        private val repository: CallsRepository,
        val manager: CallManager,
    ) : ViewModel() {
        /** Null in a build without calls too, whatever the server says. */
        suspend fun callable(userId: String): CallPersonDto? = if (BuildConfig.VOICE_CALLS) repository.callable(userId) else null
    }

@Composable
private fun callable(
    userId: String?,
    viewModel: CallInAppViewModel,
): CallPersonDto? {
    val person by produceState<CallPersonDto?>(null, userId) { value = userId?.let { viewModel.callable(it) } }
    return person
}

/** The call while the person uses the app: a bar at the top; a tap opens it again. */
@Composable
fun CallBar(viewModel: CallInAppViewModel = hiltViewModel()) {
    val showing = viewModel.manager.showing.collectAsStateWithLifecycle().value ?: return
    if (!showing.hasBar) return
    val context = LocalContext.current
    Box(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = Spacing.s3), contentAlignment = Alignment.TopCenter) {
        Row(
            modifier =
                Modifier
                    .widthIn(max = 420.dp)
                    .fillMaxWidth()
                    .clip(CircleShape)
                    .background(PantopusColors.success)
                    .clickable(role = Role.Button, onClickLabel = "Open the call") { CallActivity.open(context) }
                    .padding(start = Spacing.s2, end = Spacing.s3, top = Spacing.s2, bottom = Spacing.s2)
                    .testTag("callBar"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            CallAvatar(showing.person, Spacing.s8)
            Column(Modifier.weight(1f)) {
                Text(
                    text = showing.person.name,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextInverse,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    CallStatus(showing, color = PantopusColors.appTextInverse, size = 13)
                    if (showing.isMuted && showing.phase != CallPhase.OVER) {
                        Text("· Muted", fontSize = 13.sp, color = PantopusColors.appTextInverse)
                    }
                }
            }
            if (showing.phase != CallPhase.OVER) {
                Box(
                    modifier =
                        Modifier
                            .clip(CircleShape)
                            .background(PantopusColors.appSurface)
                            .clickable(role = Role.Button, onClick = viewModel.manager::hangUp)
                            .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                            .semantics { contentDescription = "Hang up" }
                            .testTag("callBarEnd"),
                ) { PantopusIconImage(PantopusIcon.PhoneOff, contentDescription = null, tint = PantopusColors.error) }
            }
        }
    }
}

/** The phone button in the header of a one-to-one chat. Nothing where the two can't call each other. */
@Composable
fun ChatCallButton(
    userId: String,
    viewModel: CallInAppViewModel = hiltViewModel(),
) {
    val person = callable(userId, viewModel) ?: return
    val context = LocalContext.current
    Box(
        modifier =
            Modifier
                .size(Spacing.s10)
                .clip(CircleShape)
                .clickable(role = Role.Button) { CallActivity.call(context, person) }
                .semantics { contentDescription = "Call ${person.name}" }
                .testTag("chatCallButton"),
        contentAlignment = Alignment.Center,
    ) { PantopusIconImage(PantopusIcon.Phone, contentDescription = null, size = 22.dp) }
}

/** A call's part of a chat message's metadata, which only the server writes (`metadata.kind == "voice_call"`). */
data class ChatCallLine(
    val state: String,
    val outcome: String?,
    val seconds: Int,
    val callerId: String?,
    val calleeId: String?,
) {
    /** The same words as on the web (`CallLine.tsx`) and iPhone. */
    fun words(isMine: Boolean): String =
        when {
            state == "ringing" -> if (isMine) "Calling…" else "Calling you…"
            state == "active" -> "Voice call, going on now"
            outcome == "answered" -> if (seconds < 1) "Voice call" else "Voice call, ${length(seconds)}"
            outcome == "failed" -> "Voice call, couldn't connect"
            outcome == "declined" -> if (isMine) "Voice call, declined" else "You declined a voice call"
            !isMine -> "Missed voice call"
            outcome == "busy" -> "Voice call, they were on another call"
            outcome == "cancelled" -> "Voice call, cancelled"
            else -> "Voice call, no answer"
        }

    /** What can be done about it, in words. Null for nothing. */
    fun nextStep(
        isMine: Boolean,
        isHere: Boolean,
        canCall: Boolean,
    ): String? =
        when {
            isHere -> if (state == "ringing" && !isMine) "Open call" else "Return to call"
            !canCall -> null
            isMine -> "Call again"
            else -> "Call back"
        }

    fun isMissed(isMine: Boolean): Boolean = state == "ended" && !isMine && outcome !in setOf("answered", "declined", "failed")

    fun icon(isMine: Boolean): PantopusIcon =
        when {
            isMissed(isMine) -> PantopusIcon.PhoneMissed
            state != "ended" -> PantopusIcon.PhoneCall
            outcome == "declined" || outcome == "failed" -> PantopusIcon.PhoneOff
            isMine -> PantopusIcon.PhoneOutgoing
            else -> PantopusIcon.PhoneIncoming
        }

    companion object {
        private const val MINUTE = 60

        /** Null for any other message. */
        fun of(
            type: String?,
            metadata: Map<String, Any>?,
        ): ChatCallLine? {
            if (type != "system" || metadata?.get("kind") != "voice_call") return null
            return ChatCallLine(
                state = metadata["state"] as? String ?: "ended",
                outcome = metadata["outcome"] as? String,
                seconds = (metadata["seconds"] as? Number)?.toInt() ?: 0,
                callerId = metadata["caller_id"] as? String,
                calleeId = metadata["callee_id"] as? String,
            )
        }

        private fun length(seconds: Int): String {
            if (seconds < MINUTE) return "$seconds sec"
            val minutes = seconds / MINUTE
            if (minutes < MINUTE) return "$minutes min"
            return "${minutes / MINUTE} hr" + if (minutes % MINUTE > 0) " ${minutes % MINUTE} min" else ""
        }
    }
}

/**
 * A call's line in the chat. "Call back" calls them, where the two may still call each other; the rest of it does nothing, so a
 * stray tap rings nobody.
 */
@Composable
fun ChatCallLineRow(
    messageId: String,
    line: ChatCallLine,
    isMine: Boolean,
    time: String?,
    viewModel: CallInAppViewModel = hiltViewModel(),
) {
    val other = if (isMine) line.calleeId else line.callerId
    val person = callable(other.takeIf { line.state == "ended" }, viewModel)
    val showing = viewModel.manager.showing.collectAsStateWithLifecycle().value
    val isHere = line.state != "ended" && showing != null && viewModel.manager.isOn(messageId)
    val next = line.nextStep(isMine, isHere, canCall = person != null)
    val context = LocalContext.current
    val isMissed = line.isMissed(isMine)
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (isMine) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                    .padding(start = Spacing.s3, end = Spacing.s4, top = Spacing.s2, bottom = Spacing.s2)
                    .testTag("chatCallLine"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Box(
                modifier =
                    Modifier
                        .size(36.dp)
                        .background(if (isMissed) PantopusColors.errorBg else PantopusColors.appSurfaceSunken, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = line.icon(isMine),
                    contentDescription = null,
                    size = Spacing.s4,
                    tint = if (isMissed) PantopusColors.error else PantopusColors.appTextSecondary,
                )
            }
            Column {
                Text(
                    text = line.words(isMine),
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (isMissed) PantopusColors.error else PantopusColors.appText,
                )
                if (next != null) {
                    Text(
                        text = next,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.primary600,
                        modifier =
                            Modifier
                                .clickable(role = Role.Button) {
                                    if (isHere) CallActivity.open(context) else person?.let { CallActivity.call(context, it) }
                                }.padding(vertical = Spacing.s1)
                                .testTag("chatCallBack"),
                    )
                }
            }
        }
        if (time != null) {
            Text(time, fontSize = 11.sp, color = PantopusColors.appTextMuted, modifier = Modifier.padding(horizontal = Spacing.s1))
        }
    }
}

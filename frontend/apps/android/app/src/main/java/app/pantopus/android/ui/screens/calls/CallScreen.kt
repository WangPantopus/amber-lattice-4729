@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.calls

import android.os.SystemClock
import android.text.format.DateUtils
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.calls.CallPersonDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import kotlinx.coroutines.delay

private val AVATAR = 120.dp
private val SMALL_AVATAR = 72.dp

/** Held sideways a phone is this low, and the buttons need the room. */
private const val LOW_SCREEN_DP = 480
private val CONTROL = 64.dp
private val READING_WIDTH = 420.dp

/** A voice call: who it is, how it stands, and what can be done about it. The same as iPhone's `CallView.swift`. */
@Composable
@Suppress("LongParameterList")
fun CallScreen(
    showing: CallShowing?,
    outputs: List<CallOutput>,
    onAnswer: () -> Unit,
    onEnd: () -> Unit,
    onMute: () -> Unit,
    onOutput: (CallOutput) -> Unit,
    onSmaller: () -> Unit,
    onSettings: () -> Unit,
    onDismiss: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().background(PantopusColors.appSurface).safeDrawingPadding().testTag("callScreen"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val now = showing ?: return@Column
        val isLow = LocalConfiguration.current.screenHeightDp < LOW_SCREEN_DP
        Box(Modifier.fillMaxWidth().height(Spacing.s12).padding(horizontal = Spacing.s1)) {
            if (now.phase != CallPhase.OVER && now.phase != CallPhase.INCOMING) {
                Box(
                    modifier =
                        Modifier
                            .size(Spacing.s12)
                            .clip(CircleShape)
                            .clickable(role = Role.Button, onClick = onSmaller)
                            .semantics { contentDescription = "Use the app during the call" }
                            .testTag("callMakeSmall"),
                    contentAlignment = Alignment.Center,
                ) { PantopusIconImage(PantopusIcon.ChevronDown, contentDescription = null, size = Spacing.s6) }
            }
        }
        Column(
            modifier =
                Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .widthIn(max = READING_WIDTH)
                    .padding(horizontal = Spacing.s6, vertical = if (isLow) Spacing.s0 else Spacing.s6),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            CallAvatar(now.person, if (isLow) SMALL_AVATAR else AVATAR)
            Spacer(Modifier.height(if (isLow) Spacing.s2 else Spacing.s4))
            Text(
                text = now.person.name,
                fontSize = 28.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.height(Spacing.s2))
            CallStatus(now, color = PantopusColors.appTextSecondary, size = 17)
            Spacer(Modifier.height(if (isLow) Spacing.s4 else Spacing.s10))
            Box(Modifier.heightIn(min = 100.dp), contentAlignment = Alignment.TopCenter) {
                when {
                    now.phase == CallPhase.INCOMING -> Ringing(now, onAnswer, onEnd)
                    now.needsMicrophone ->
                        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                            PrimaryButton(title = "Open Settings", onClick = onSettings, modifier = Modifier.testTag("callSettings"))
                            GhostButton(title = "Not now", onClick = onDismiss)
                        }
                    now.stays -> GhostButton(title = "Close", onClick = onDismiss)
                    now.phase != CallPhase.OVER -> Controls(now, outputs, onEnd, onMute, onOutput)
                }
            }
        }
    }
}

@Composable
private fun Ringing(
    showing: CallShowing,
    onAnswer: () -> Unit,
    onEnd: () -> Unit,
) = Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s16)) {
    CallControl(PantopusIcon.PhoneOff, "Decline", "callDecline", fill = PantopusColors.error, onClick = onEnd)
    CallControl(
        icon = PantopusIcon.Phone,
        label = "Answer",
        tag = "callAnswer",
        fill = PantopusColors.success,
        isEnabled = !showing.isBusy,
        onClick = onAnswer,
    )
}

@Composable
private fun Controls(
    showing: CallShowing,
    outputs: List<CallOutput>,
    onEnd: () -> Unit,
    onMute: () -> Unit,
    onOutput: (CallOutput) -> Unit,
) = Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s8)) {
    CallControl(
        icon = if (showing.isMuted) PantopusIcon.MicOff else PantopusIcon.Mic,
        label = if (showing.isMuted) "Unmute" else "Mute",
        tag = "callMute",
        isOn = showing.isMuted,
        // "Unmute" says it already.
        saysOn = false,
        isEnabled = showing.isLive,
        onClick = onMute,
    )
    Output(outputs, onOutput)
    CallControl(
        icon = PantopusIcon.PhoneOff,
        label = if (showing.phase == CallPhase.CALLING) "Cancel" else "Hang up",
        tag = "callEnd",
        fill = PantopusColors.error,
        onClick = onEnd,
    )
}

/** Speaker on or off; with a headset or a car connected, a list. */
@Composable
private fun Output(
    outputs: List<CallOutput>,
    onOutput: (CallOutput) -> Unit,
) {
    if (outputs.size < 2) return
    val speaker = outputs.firstOrNull { it.kind == CallOutput.Kind.SPEAKER }
    val hasHeadset = outputs.any { it.kind == CallOutput.Kind.HEADSET }
    var isOpen by remember { mutableStateOf(false) }
    Box {
        CallControl(
            icon = PantopusIcon.Volume2,
            label = if (hasHeadset) "Sound" else "Speaker",
            tag = "callSpeaker",
            isOn = !hasHeadset && speaker?.isChosen == true,
            onClick = {
                val other = if (speaker?.isChosen == true) outputs.firstOrNull { it != speaker } else speaker
                if (hasHeadset || other == null) isOpen = true else onOutput(other)
            },
        )
        DropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }) {
            outputs.forEach { output ->
                DropdownMenuItem(
                    text = { Text(output.name, fontWeight = if (output.isChosen) FontWeight.SemiBold else FontWeight.Normal) },
                    onClick = {
                        isOpen = false
                        onOutput(output)
                    },
                )
            }
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun CallControl(
    icon: PantopusIcon,
    label: String,
    tag: String,
    onClick: () -> Unit,
    fill: Color? = null,
    isOn: Boolean = false,
    saysOn: Boolean = true,
    isEnabled: Boolean = true,
) = Column(
    modifier =
        Modifier
            .alpha(if (isEnabled) 1f else 0.4f)
            .clip(RoundedCornerShape(Radii.lg))
            .clickable(enabled = isEnabled, role = Role.Button, onClick = onClick)
            .testTag(tag)
            .clearAndSetSemantics {
                contentDescription = label
                if (isOn && saysOn) stateDescription = "On"
            },
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
) {
    val back = fill ?: if (isOn) PantopusColors.appText else PantopusColors.appSurfaceSunken
    Box(Modifier.size(CONTROL).background(back, CircleShape), contentAlignment = Alignment.Center) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = Spacing.s6,
            tint = if (fill != null || isOn) PantopusColors.appTextInverse else PantopusColors.appText,
        )
    }
    Text(label, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
}

fun initialsOf(name: String): String =
    name
        .split(' ')
        .filter(String::isNotBlank)
        .take(2)
        .joinToString("") { it.first().uppercase() }

@Composable
fun CallAvatar(
    person: CallPersonDto,
    size: Dp,
) = Box(
    modifier = Modifier.size(size).clip(CircleShape).background(PantopusColors.primary600),
    contentAlignment = Alignment.Center,
) {
    Text(initialsOf(person.name), fontSize = (size.value * 0.4f).sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextInverse)
    if (person.photoUrl != null) {
        AsyncImage(person.photoUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
    }
}

/** "0:07", "12:30" or "1:02:03", as on the web and iPhone. */
private fun lasted(seconds: Long): String = DateUtils.formatElapsedTime(seconds).removePrefix("0")

/** How the call stands, in words, or its length once there is sound. */
@Composable
fun CallStatus(
    showing: CallShowing,
    color: Color,
    size: Int,
) {
    val since = showing.since.takeIf { showing.phase == CallPhase.CONNECTED }
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(since) {
        while (since != null) {
            now = SystemClock.elapsedRealtime()
            delay(1_000)
        }
    }
    val words =
        when (showing.phase) {
            // Over the lock screen nothing else says which app rings.
            CallPhase.INCOMING -> if (showing.isBusy) "Connecting…" else "Pantopus voice call"
            CallPhase.CALLING -> if (showing.isRinging) "Ringing…" else "Calling…"
            CallPhase.CONNECTING -> "Connecting…"
            CallPhase.CONNECTED -> lasted(((now - (since ?: now)) / 1_000).coerceAtLeast(0))
            CallPhase.RECONNECTING -> "Reconnecting…"
            CallPhase.OVER -> showing.note.orEmpty()
        }
    Text(
        text = words,
        fontSize = size.sp,
        color = color,
        textAlign = TextAlign.Center,
        overflow = TextOverflow.Ellipsis,
        // TalkBack says how it stands as it changes, but not the seconds.
        modifier =
            Modifier.testTag("callStatus").semantics {
                if (showing.phase != CallPhase.CONNECTED) liveRegion = LiveRegionMode.Polite
            },
    )
}

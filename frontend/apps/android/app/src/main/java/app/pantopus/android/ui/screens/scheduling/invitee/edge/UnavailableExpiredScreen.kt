@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.scheduling.invitee.edge

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.scheduling._shared.PausedExpiredUnavailableState
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingTerminalState
import app.pantopus.android.ui.screens.scheduling._shared.TerminalAction
import app.pantopus.android.ui.screens.scheduling._shared.toTerminalState
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

const val UNAVAILABLE_EXPIRED_TAG = "schedulingUnavailableExpired"

/**
 * D7 — Unavailable / Expired / Paused / Secret / Not-found / Fully-booked /
 * Cancelled. ONE status-driven terminal screen (per the design), built on the
 * Foundation [PausedExpiredUnavailableState]. The icon/headline/body switch on
 * [state]; status-specific affordances (access code, the host's paused note,
 * "book again") render in the inline extra slot.
 *
 * Dock (design terminal-state-frames.jsx:111–128): optional dockExtra secondary
 * CTA → a filled "Go back". The design's "Get the app" is for the web.
 */
@Composable
fun UnavailableExpiredScreen(
    state: SchedulingTerminalState,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    pillar: SchedulingPillar = SchedulingPillar.Personal,
    title: String? = null,
    body: String? = null,
    hostName: String? = null,
    pausedNote: String? = null,
    reopensLabel: String? = null,
    waitingCount: Int? = null,
    onNotifyMe: (() -> Unit)? = null,
    onRequestNewLink: (() -> Unit)? = null,
    onBookAgain: (() -> Unit)? = null,
    onSeeTimes: (() -> Unit)? = null,
    onSubmitAccessCode: ((String) -> Unit)? = null,
) {
    // Status-specific secondary dockExtra CTA (Notify me / Request new link etc.): a
    // bordered button in the extra body slot, above the dock.
    val dockExtra = dockExtraFor(state, pillar, onNotifyMe, onRequestNewLink, onSeeTimes)

    PausedExpiredUnavailableState(
        state = state,
        modifier = modifier.testTag(UNAVAILABLE_EXPIRED_TAG),
        pillar = pillar,
        title = title,
        body = body,
        extra = {
            TerminalExtra(
                state = state,
                pillar = pillar,
                hostName = hostName,
                pausedNote = pausedNote,
                reopensLabel = reopensLabel,
                onSubmitAccessCode = onSubmitAccessCode,
                onBookAgain = onBookAgain,
                dockExtra = dockExtra,
            )
        },
        // The design's "Get the app" is for the web: this is the app.
        primaryAction = TerminalAction(label = "Go back", onClick = onBack),
    )
}

/** The optional secondary CTA above the dock (design: `dockExtra`): Notify me, Request new link, etc. */
private fun dockExtraFor(
    state: SchedulingTerminalState,
    @Suppress("UNUSED_PARAMETER") pillar: SchedulingPillar,
    onNotifyMe: (() -> Unit)?,
    onRequestNewLink: (() -> Unit)?,
    onSeeTimes: (() -> Unit)?,
): DockExtra? =
    when (state) {
        SchedulingTerminalState.Paused ->
            onNotifyMe?.let { DockExtra(PantopusIcon.Bell, "Notify me when it reopens", it) }
        SchedulingTerminalState.FullyBooked ->
            onNotifyMe?.let { DockExtra(PantopusIcon.Bell, "Notify me when times open", it) }
                ?: onSeeTimes?.let { DockExtra(PantopusIcon.Calendar, "See available times", it) }
        SchedulingTerminalState.Expired ->
            onRequestNewLink?.let { DockExtra(PantopusIcon.Mail, "Request a new link", it) }
        else -> null
    }

/** Secondary bordered dockExtra button spec for a terminal-state dock. */
private data class DockExtra(
    val icon: PantopusIcon,
    val label: String,
    val onClick: () -> Unit,
)

/** Convenience overload: decode straight from a [SchedulingError]. */
@Composable
fun UnavailableExpiredScreen(
    error: SchedulingError,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    pillar: SchedulingPillar = SchedulingPillar.Personal,
    fallback: SchedulingTerminalState = SchedulingTerminalState.Unavailable,
    onNotifyMe: (() -> Unit)? = null,
    onRequestNewLink: (() -> Unit)? = null,
    onSubmitAccessCode: ((String) -> Unit)? = null,
) {
    UnavailableExpiredScreen(
        state = error.toTerminalState() ?: fallback,
        onBack = onBack,
        modifier = modifier,
        pillar = pillar,
        onNotifyMe = onNotifyMe,
        onRequestNewLink = onRequestNewLink,
        onSubmitAccessCode = onSubmitAccessCode,
    )
}

@Composable
private fun TerminalExtra(
    state: SchedulingTerminalState,
    pillar: SchedulingPillar,
    hostName: String?,
    pausedNote: String?,
    reopensLabel: String?,
    onSubmitAccessCode: ((String) -> Unit)?,
    onBookAgain: (() -> Unit)?,
    dockExtra: DockExtra? = null,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        when (state) {
            SchedulingTerminalState.Secret ->
                if (onSubmitAccessCode != null) {
                    AccessCodeField(
                        pillar = pillar,
                        onSubmit = onSubmitAccessCode,
                    )
                }
            SchedulingTerminalState.Paused ->
                if (pausedNote != null) {
                    PausedNoteCard(hostName = hostName, note = pausedNote, reopensLabel = reopensLabel)
                }
            SchedulingTerminalState.Cancelled ->
                if (onBookAgain != null) {
                    Row(
                        modifier = Modifier.clickable(onClick = onBookAgain).padding(Spacing.s1),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                    ) {
                        PantopusIconImage(icon = PantopusIcon.ArrowsRepeat, contentDescription = null, size = 14.dp, tint = pillar.accent)
                        Text(text = "Book again", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = pillar.accent)
                    }
                }
            else -> Unit
        }
        if (dockExtra != null) {
            DockExtraButton(extra = dockExtra)
        }
    }
}

/** The design `SecondaryButton` dockExtra (bordered, surface bg) for status-specific CTAs. */
@Composable
private fun DockExtraButton(extra: DockExtra) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(42.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(Radii.lg))
                .clickable(onClick = extra.onClick),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = extra.icon,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.appText,
            modifier = Modifier.padding(end = Spacing.s2),
        )
        Text(
            text = extra.label,
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
    }
}

private val CODE_FIELD_MAX_WIDTH = 240.dp

@Composable
private fun AccessCodeField(
    pillar: SchedulingPillar,
    onSubmit: (String) -> Unit,
) {
    var code by remember { mutableStateOf("") }
    Column(modifier = Modifier.widthIn(max = CODE_FIELD_MAX_WIDTH)) {
        Text(
            text = "Have a code?",
            style = PantopusTextStyle.caption,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(bottom = Spacing.s1),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier =
                    Modifier
                        .keepsKeyboard()
                        .weight(1f)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s3),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (code.isEmpty()) {
                    Text(text = "Enter access code", style = PantopusTextStyle.small, color = PantopusColors.appTextMuted)
                }
                BasicTextField(
                    value = code,
                    onValueChange = { code = it },
                    singleLine = true,
                    textStyle = PantopusTextStyle.small.copy(color = PantopusColors.appText),
                    modifier = Modifier.fillMaxWidth().testTag("accessCodeField"),
                )
            }
            Box(
                modifier =
                    Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(pillar.accentBg)
                        .clickable(enabled = code.isNotBlank()) { onSubmit(code.trim()) },
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.ArrowRight, contentDescription = "Submit code", size = 17.dp, tint = pillar.accent)
            }
        }
    }
}

@Composable
private fun PausedNoteCard(
    hostName: String?,
    note: String,
    reopensLabel: String?,
) {
    Column(
        modifier =
            Modifier
                .widthIn(max = CODE_FIELD_MAX_WIDTH)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurfaceSunken)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            // Spec PausedCard shows host initials on a blue-gradient disc (not a User glyph).
            Box(
                modifier = Modifier.size(24.dp).clip(CircleShape).background(SchedulingPillar.Personal.avatarBrush()),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = edgeInitials(hostName),
                    color = PantopusColors.appTextInverse,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Text(
                text = if (hostName != null) "A note from $hostName" else "A note from the host",
                style = PantopusTextStyle.caption,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextSecondary,
            )
        }
        Text(
            text = "“$note”",
            style = PantopusTextStyle.small.copy(fontStyle = FontStyle.Italic),
            color = PantopusColors.appTextSecondary,
        )
        if (reopensLabel != null) {
            Row(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                        .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Calendar,
                    contentDescription = null,
                    size = 12.dp,
                    tint = PantopusColors.appTextSecondary,
                )
                Text(
                    text = reopensLabel,
                    style = PantopusTextStyle.caption,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

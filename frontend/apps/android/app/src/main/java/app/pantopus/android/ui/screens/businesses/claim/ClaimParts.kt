@file:Suppress("MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.claim

import android.os.SystemClock
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** A white rounded card, as the boards draw each group. */
@Composable
internal fun ClaimCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        content = content,
    )
}

/** "DETAILS", "SHOWN ON YOUR PAGE". */
@Composable
internal fun ClaimOverline(text: String) {
    Text(
        text = text.uppercase(),
        style = PantopusTextStyle.overline,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.semantics { heading() },
    )
}

/** The small source line under a fact: shield, "Washington L&I · checked today, Dec 2". */
@Composable
internal fun ClaimSourceLine(
    text: String?,
    modifier: Modifier = Modifier,
    icon: PantopusIcon = PantopusIcon.Shield,
) {
    text ?: return
    Row(
        modifier = modifier.fillMaxWidth().padding(top = Spacing.s1),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextMuted)
        Text(text = text, style = PantopusTextStyle.caption, color = PantopusColors.appTextMuted)
    }
}

/** K1's source badge: violet for a state record, grey for a listing or the map. */
@Composable
internal fun ClaimSourceBadge(
    text: String,
    official: Boolean,
    icon: PantopusIcon,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (official) PantopusColors.businessBg else PantopusColors.appSurfaceSunken)
                .padding(horizontal = Spacing.s2, vertical = 3.dp),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 12.dp,
            tint = if (official) PantopusColors.business else PantopusColors.appTextSecondary,
        )
        Text(
            text = text,
            style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
            color = if (official) PantopusColors.business else PantopusColors.appTextSecondary,
        )
    }
}

/** The business-violet square with a storefront, as K1, K2 and the claimed card show. */
@Composable
internal fun ClaimStoreIcon(size: Int = 44) {
    Box(
        modifier =
            Modifier
                .size(size.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = PantopusIcon.Store, contentDescription = null, size = (size / 2).dp, tint = PantopusColors.business)
    }
}

enum class ClaimNoteTone { Info, Warning, Error, Success }

/** A tinted note with an icon: K2's blue "how we prove it", K5's amber and red refusals, K4's green "Verified". */
@Composable
internal fun ClaimNote(
    text: String,
    tone: ClaimNoteTone,
    modifier: Modifier = Modifier,
    title: String? = null,
    icon: PantopusIcon? = null,
    testTag: String? = null,
) {
    val (bg, fg, glyph) =
        when (tone) {
            ClaimNoteTone.Info -> Triple(PantopusColors.infoBg, PantopusColors.info, icon ?: PantopusIcon.Info)
            ClaimNoteTone.Warning -> Triple(PantopusColors.warningBg, PantopusColors.warning, icon ?: PantopusIcon.AlertCircle)
            ClaimNoteTone.Error -> Triple(PantopusColors.errorBg, PantopusColors.error, icon ?: PantopusIcon.AlertCircle)
            ClaimNoteTone.Success -> Triple(PantopusColors.successBg, PantopusColors.success, icon ?: PantopusIcon.ShieldCheck)
        }
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(bg)
                .padding(Spacing.s4)
                .then(if (testTag != null) Modifier.testTag(testTag) else Modifier)
                .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.Top,
    ) {
        PantopusIconImage(icon = glyph, contentDescription = null, size = 20.dp, tint = fg)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            title?.let { Text(it, style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold), color = PantopusColors.appText) }
            Text(
                text,
                style = PantopusTextStyle.small,
                color = if (title != null) PantopusColors.appTextSecondary else PantopusColors.appText,
            )
        }
    }
}

/** One label · value row of K2's record card. */
@Composable
internal fun ClaimFactRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    valueColor: Color = PantopusColors.appText,
    dot: Color? = null,
) {
    Row(
        modifier = modifier.fillMaxWidth().heightIn(min = 44.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(label, style = PantopusTextStyle.body, color = PantopusColors.appTextSecondary, modifier = Modifier.weight(1f))
        dot?.let { Box(Modifier.size(8.dp).clip(RoundedCornerShape(Radii.pill)).background(it)) }
        Text(value, style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold), color = valueColor)
    }
}

@Composable
internal fun ClaimDivider() {
    HorizontalDivider(color = PantopusColors.appBorderSubtle, thickness = 1.dp)
}

/** A tappable row inside a card: icon, title, trailing text or chevron (K3's "Call me instead", "Try another way"). */
@Composable
internal fun ClaimActionRow(
    title: String,
    icon: PantopusIcon,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    trailing: String? = null,
    testTag: String? = null,
) {
    val enabled = onClick != null
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .then(if (testTag != null) Modifier.testTag(testTag) else Modifier)
                .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 20.dp,
            tint = if (enabled) PantopusColors.appText else PantopusColors.appTextMuted,
        )
        Text(
            title,
            style = PantopusTextStyle.body.copy(fontWeight = if (enabled) FontWeight.SemiBold else FontWeight.Normal),
            color = if (enabled) PantopusColors.appText else PantopusColors.appTextMuted,
            modifier = Modifier.weight(1f),
        )
        if (trailing != null) {
            Text(trailing, style = PantopusTextStyle.small, color = PantopusColors.appTextMuted)
        } else if (enabled) {
            PantopusIconImage(
                icon = PantopusIcon.ChevronRight,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
    }
}

/**
 * Six digits in six boxes, one real field underneath that takes the whole code: TalkBack reads one "Code" field, and
 * the keyboard's SMS code suggestion fills it, as the home phone check does. Red boxes for a wrong code.
 */
@Composable
internal fun ClaimCodeBoxes(
    code: String,
    enabled: Boolean,
    wrong: Boolean,
    onChange: (String) -> Unit,
    onDone: () -> Unit,
) {
    BasicTextField(
        value = code,
        onValueChange = onChange,
        enabled = enabled,
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics { contentDescription = "Six-digit code" }
                .testTag("businessClaim.codeField"),
        decorationBox = {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                repeat(ClaimUiState.CODE_LENGTH) { index ->
                    CodeBox(digit = code.getOrNull(index)?.toString().orEmpty(), active = index == code.length && enabled, wrong = wrong)
                }
            }
        },
    )
}

@Composable
private fun RowScope.CodeBox(
    digit: String,
    active: Boolean,
    wrong: Boolean,
) {
    val color =
        when {
            wrong -> PantopusColors.error
            active -> PantopusColors.business
            else -> PantopusColors.appBorder
        }
    Box(
        modifier =
            Modifier
                .weight(1f)
                .heightIn(min = 56.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(if (active || wrong) 2.dp else 1.dp, color, RoundedCornerShape(Radii.lg)),
        contentAlignment = Alignment.Center,
    ) {
        Text(digit, fontSize = 24.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    }
}

/** "Send it again · in 0:42", then a tappable "Send it again"; "tomorrow" once today's codes are used up. */
@Composable
internal fun ClaimResendRow(
    resendAtMillis: Long,
    exhausted: Boolean,
    sending: Boolean,
    onResend: () -> Unit,
    title: String = "Send it again",
) {
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(resendAtMillis) {
        while (SystemClock.elapsedRealtime() < resendAtMillis) {
            now = SystemClock.elapsedRealtime()
            delay(500)
        }
        now = SystemClock.elapsedRealtime()
    }
    val left = ((resendAtMillis - now + 999) / 1000).coerceAtLeast(0)
    val trailing =
        when {
            sending -> "sending…"
            // A day's limit (or a wait longer than six hours) reads "tomorrow", as on the web.
            exhausted && (left == 0L || left > LIMIT_AS_TOMORROW_S) -> "tomorrow"
            left > 0 -> waitText(left)
            else -> null
        }
    ClaimActionRow(
        title = title,
        icon = PantopusIcon.RefreshCw,
        onClick = if (trailing == null) onResend else null,
        trailing = trailing,
        testTag = "businessClaim.resend",
    )
}

/**
 * Scrolls [content] into view when [key] appears or changes: a refusal or a save error lands at the end of a long page,
 * under the fold and behind the button dock, where it would otherwise go unseen.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun RevealOnChange(
    key: Any,
    content: @Composable () -> Unit,
) {
    val requester = remember { BringIntoViewRequester() }
    LaunchedEffect(key) { requester.bringIntoView() }
    Box(Modifier.fillMaxWidth().bringIntoViewRequester(requester)) { content() }
}

private const val LIMIT_AS_TOMORROW_S = 6 * 60 * 60L
private const val HOUR_S = 60 * 60L
private const val DAY_S = 24 * HOUR_S

/** "in 0:45" under an hour, "in 5 hours" under two days, else "in 5 days" (a postcard's resend wait). */
internal fun waitText(seconds: Long): String =
    when {
        seconds < HOUR_S -> "in ${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
        seconds < 2 * DAY_S -> "in ${(seconds + HOUR_S - 1) / HOUR_S} hours"
        else -> "in ${(seconds + DAY_S - 1) / DAY_S} days"
    }

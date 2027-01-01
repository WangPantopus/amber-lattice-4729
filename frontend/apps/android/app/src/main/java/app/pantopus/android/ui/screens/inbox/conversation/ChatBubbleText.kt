@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import android.util.Patterns
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun ReplyPreview(
    preview: ChatReplyPreview?,
    isOut: Boolean,
) {
    if (preview == null) return
    Row(
        modifier = Modifier.padding(bottom = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .widthIn(min = 3.dp, max = 3.dp)
                    .height(34.dp)
                    .clip(RoundedCornerShape(Radii.xs))
                    .background(if (isOut) PantopusColors.appTextInverse.copy(alpha = 0.45f) else PantopusColors.primary600),
        )
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = preview.senderName,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = if (isOut) PantopusColors.appTextInverse.copy(alpha = 0.9f) else PantopusColors.primary600,
                maxLines = 1,
            )
            Text(
                text = preview.text,
                fontSize = 11.sp,
                color = if (isOut) PantopusColors.appTextInverse.copy(alpha = 0.72f) else PantopusColors.appTextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Detect web links and discard surrounding punctuation, including schemeless domains.
 */
internal fun chatLinks(text: String): List<Triple<Int, String, String>> {
    val links = mutableListOf<Triple<Int, String, String>>()
    val matcher = Patterns.WEB_URL.matcher(text)
    while (matcher.find()) {
        var raw = matcher.group().trimEnd('.', ',', ';', ':', '!', '?')
        for ((open, close) in listOf('(' to ')', '[' to ']', '{' to '}')) {
            while (raw.endsWith(close) && raw.count { it == close } > raw.count { it == open }) raw = raw.dropLast(1)
        }
        val http = raw.startsWith("http://", true) || raw.startsWith("https://", true)
        if (raw.isNotBlank() && (http || !raw.contains("://"))) links += Triple(matcher.start(), raw, if (http) raw else "https://$raw")
    }
    return links
}

internal fun firstHttpUrl(text: String): String? = chatLinks(text).firstOrNull()?.third

/**
 * Bubble body text with http(s) URLs rendered as tappable, underlined
 * links (A15.2). Link tint stays readable per side: inverse-on-blue for
 * outgoing, primary for incoming.
 */
@Composable
internal fun LinkifiedBubbleText(
    text: String,
    isOut: Boolean,
    textColor: Color,
    onOpenUrl: (String) -> Unit,
) {
    val linkColor = if (isOut) PantopusColors.appTextInverse else PantopusColors.primary600
    val annotated =
        remember(text, isOut) {
            buildAnnotatedString {
                var cursor = 0
                for ((start, match, url) in chatLinks(text)) {
                    append(text.substring(cursor, start))
                    withLink(
                        LinkAnnotation.Url(
                            url = url,
                            styles =
                                TextLinkStyles(
                                    style =
                                        SpanStyle(
                                            color = linkColor,
                                            textDecoration = TextDecoration.Underline,
                                        ),
                                ),
                            linkInteractionListener = { onOpenUrl(url) },
                        ),
                    ) { append(match) }
                    cursor = start + match.length
                }
                append(text.substring(cursor))
            }
        }
    Text(
        text = annotated,
        fontSize = 13.5.sp,
        lineHeight = 18.sp,
        color = textColor,
    )
}

/**
 * True when [raw] is 1–N emoji and nothing else — those render large
 * with no bubble (RN / iOS parity). Mirrors the iOS `isEmojiOnly`:
 * non-empty, <= 30 chars, every code point an emoji (allowing variation
 * selectors, ZWJ, and skin-tone modifiers as connective glue).
 */
internal fun isEmojiOnly(raw: String): Boolean {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > 30) return false
    var sawEmoji = false
    var index = 0
    while (index < trimmed.length) {
        val cp = trimmed.codePointAt(index)
        index += Character.charCount(cp)
        when {
            isEmojiCodePoint(cp) -> sawEmoji = true
            // Glue that may appear between emoji: VS16, ZWJ, skin tones.
            cp == 0xFE0F || cp == 0x200D || cp in 0x1F3FB..0x1F3FF -> Unit
            else -> return false
        }
    }
    return sawEmoji
}

internal fun isEmojiCodePoint(cp: Int): Boolean =
    cp in 0x1F300..0x1FAFF || // symbols & pictographs, supplemental, extended-A
        cp in 0x1F1E6..0x1F1FF || // regional indicators (flags)
        cp in 0x2600..0x27BF || // misc symbols + dingbats
        cp in 0x2300..0x23FF || // misc technical (⌚ ⏰ …)
        cp == 0x2B50 || cp == 0x2B55 || // ⭐ ⭕
        cp in 0x2190..0x21FF // arrows used as emoji

@Composable
internal fun SystemLinkPill(body: ChatBubbleBody.SystemLink) {
    val fg =
        when (body.accent) {
            ChatSystemLinkAccent.Primary -> PantopusColors.primary600
            ChatSystemLinkAccent.Success -> PantopusColors.success
            ChatSystemLinkAccent.Warning -> PantopusColors.warning
            ChatSystemLinkAccent.Error -> PantopusColors.error
        }
    val bg =
        when (body.accent) {
            ChatSystemLinkAccent.Primary -> PantopusColors.primary50
            ChatSystemLinkAccent.Success -> PantopusColors.successBg
            ChatSystemLinkAccent.Warning -> PantopusColors.warningBg
            ChatSystemLinkAccent.Error -> PantopusColors.errorBg
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(vertical = Spacing.s1)
                .clip(RoundedCornerShape(Radii.pill))
                .background(bg)
                .border(1.dp, fg.copy(alpha = 0.2f), RoundedCornerShape(Radii.pill))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(fg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Info,
                contentDescription = null,
                size = Radii.lg,
                tint = PantopusColors.appTextInverse,
            )
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier = Modifier.weight(1f),
        ) {
            Text(
                text = body.label,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextSecondary,
            )
            Text(
                text = body.sub,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Bold,
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 13.dp, tint = fg)
    }
}

@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.StartOffsetType
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun BroadcastReferenceCard(reference: ChatBroadcastReference) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(vertical = 6.dp)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.business.copy(alpha = 0.18f), RoundedCornerShape(Radii.xl))
                .padding(Spacing.s3)
                .testTag("chatBroadcastReference_${reference.id}"),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.RadioTower,
                contentDescription = null,
                size = 15.dp,
                strokeWidth = 2.5f,
                tint = PantopusColors.business,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                text = "BROADCAST REFERENCED",
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.business,
                maxLines = 1,
            )
            Text(
                text = reference.title,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = reference.subtitle,
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = reference.metric,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextStrong,
                maxLines = 1,
            )
        }
    }
}

/** A server line in the room (board A4 "sysmsg"): centered, small, on a sunken pill. */
@Composable
internal fun SystemNoteRow(text: String) {
    Box(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
        Text(
            text = text,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(horizontal = Spacing.s3, vertical = 5.dp),
        )
    }
}

@Composable
internal fun DayDividerRow(label: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
        Text(
            text = label.uppercase(),
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.appTextMuted,
        )
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
    }
}

/**
 * Topic-change marker on the unfiltered person thread — same geometry as
 * [DayDividerRow] but primary-tinted so it reads as a topic, not a date.
 */
@Composable
internal fun TopicDividerRow(label: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
        Text(
            text = label,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.primary600,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
    }
}

@Composable
internal fun TypingIndicator(
    initials: String,
    imageUrl: String? = null,
) {
    val transition = rememberInfiniteTransition(label = "typingDots")
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(start = 14.dp, top = Spacing.s2, end = 14.dp, bottom = 6.dp)
                .testTag("chatTypingIndicator"),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        MiniAvatar(initials = initials, hidden = false, imageUrl = imageUrl)
        Row(
            modifier =
                Modifier
                    .clip(
                        RoundedCornerShape(
                            topStart = Radii.xl,
                            topEnd = Radii.xl,
                            bottomEnd = Radii.xl,
                            bottomStart = Radii.xs,
                        ),
                    )
                    .background(PantopusColors.appSurfaceSunken)
                    .border(
                        1.dp,
                        PantopusColors.appBorder,
                        RoundedCornerShape(
                            topStart = Radii.xl,
                            topEnd = Radii.xl,
                            bottomEnd = Radii.xl,
                            bottomStart = Radii.xs,
                        ),
                    )
                    .padding(horizontal = Spacing.s3, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            repeat(3) { index ->
                val opacity by transition.animateFloat(
                    initialValue = 0.3f,
                    targetValue = 1f,
                    animationSpec =
                        infiniteRepeatable(
                            animation = tween(durationMillis = 600),
                            repeatMode = RepeatMode.Reverse,
                            initialStartOffset =
                                StartOffset(
                                    offsetMillis = index * 180,
                                    offsetType = StartOffsetType.Delay,
                                ),
                        ),
                    label = "typingDot$index",
                )
                Box(
                    modifier =
                        Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.appTextSecondary.copy(alpha = opacity)),
                )
            }
        }
        Spacer(modifier = Modifier.weight(1f))
    }
}

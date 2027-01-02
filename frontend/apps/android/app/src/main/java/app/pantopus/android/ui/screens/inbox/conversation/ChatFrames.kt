@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun LoadingFrame() {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(Spacing.s4)
                .semantics { contentDescription = "Loading conversation" }
                .testTag("chatConversationLoading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        repeat(6) { index ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement =
                    if (index % 2 == 0) Arrangement.End else Arrangement.Start,
            ) {
                Shimmer(
                    width = if (index % 2 == 0) 220.dp else 180.dp,
                    height = if (index % 3 == 0) 60.dp else 40.dp,
                    cornerRadius = Radii.xl,
                )
            }
        }
    }
}

@Composable
internal fun EmptyFrame(
    counterparty: ChatCounterparty,
    emptyChips: List<ChatPromptChip>,
    onChipTap: (ChatPromptChip) -> Unit,
    conversationMode: ChatConversationMode = ChatConversationMode.Dm,
    fanEntitlement: ChatFanEntitlement? = null,
    onCapabilityTap: (ChatPromptChip) -> Unit = {},
    aiStarters: List<String> = emptyList(),
    aiBusiness: String? = null,
) {
    val isAi = conversationMode == ChatConversationMode.AiAssistant || counterparty is ChatCounterparty.Ai
    when {
        isAi -> AiWelcomeFrame(onCapabilityTap = onCapabilityTap, starters = aiStarters, business = aiBusiness)
        conversationMode == ChatConversationMode.FanThread ->
            FanEmptyFrame(
                counterparty = counterparty,
                entitlement = fanEntitlement,
                onOpenerTap = { label -> onChipTap(ChatPromptChip(id = "fan-opener", label = label, icon = PantopusIcon.MessageSquare)) },
            )
        counterparty is ChatCounterparty.Person ->
            PersonEmptyFrame(counterparty = counterparty, chips = emptyChips, onChipTap = onChipTap)
        counterparty is ChatCounterparty.Group ->
            PersonEmptyFrame(
                counterparty =
                    ChatCounterparty.Person(
                        displayName = counterparty.displayName,
                        initials = counterparty.displayName.initials(),
                    ),
                called = counterparty.displayName,
                chips = emptyChips,
                onChipTap = onChipTap,
            )
        else -> AiWelcomeFrame(onCapabilityTap = onCapabilityTap)
    }
}

@Composable
internal fun PersonEmptyFrame(
    counterparty: ChatCounterparty.Person,
    chips: List<ChatPromptChip>,
    onChipTap: (ChatPromptChip) -> Unit,
    // What the sentence calls them: a person by their first name unless this says otherwise.
    called: String = counterparty.called,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(horizontal = Spacing.s6)
                .testTag("chatConversationEmpty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        PersonAvatar(
            initials = counterparty.initials,
            avatarUrl = counterparty.avatarUrl,
            verified = counterparty.verified,
            online = counterparty.online,
            size = 88.dp,
            badgeSize = 22.dp,
        )
        Spacer(modifier = Modifier.size(Spacing.s4))
        Text(
            text = "Say hi",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.size(6.dp))
        // No verification claim: the thread doesn't know the viewer's own.
        Text(
            text =
                counterparty.locality?.let {
                    "This is the start of your conversation with $called from $it."
                } ?: "This is the start of your conversation with $called.",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(10.dp))
        TrustPill(text = "Private conversation")
        Spacer(modifier = Modifier.size(18.dp))
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            chips.forEach { chip ->
                QuickChip(chip = chip, onTap = onChipTap)
            }
        }
    }
}

/**
 * A15 `.sug` — full-width white suggestion card that fills the composer
 * on tap (via the existing prompt-chip plumbing).
 */
@Composable
internal fun QuickChip(
    chip: ChatPromptChip,
    onTap: (ChatPromptChip) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .shadow(elevation = 1.dp, shape = RoundedCornerShape(14.dp), clip = false)
                .clip(RoundedCornerShape(14.dp))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(14.dp))
                .clickable { onTap(chip) }
                .padding(horizontal = 14.dp)
                .heightIn(min = 44.dp)
                .testTag("chatQuickChip_${chip.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = chip.label,
            fontSize = 13.sp,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = PantopusIcon.ArrowUpRight,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.appTextMuted,
        )
    }
}

/** A15 `.trust` / A15.3 `.ai-trust .row` — success-shield trust pill. */
@Composable
internal fun TrustPill(text: String) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .padding(horizontal = 10.dp, vertical = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.ShieldCheck,
            contentDescription = null,
            size = 11.dp,
            strokeWidth = 2.5f,
            tint = PantopusColors.success,
        )
        Text(
            text = text,
            fontSize = 11.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
internal fun ErrorFrame(
    message: String,
    onRetry: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(Spacing.s6)
                .testTag("chatConversationError"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertCircle,
            contentDescription = null,
            size = 40.dp,
            tint = PantopusColors.error,
        )
        Spacer(modifier = Modifier.size(Spacing.s3))
        Text(
            text = "Couldn't load this conversation",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Spacer(modifier = Modifier.size(Spacing.s2))
        Text(text = message, fontSize = 13.5.sp, color = PantopusColors.appTextSecondary)
        Spacer(modifier = Modifier.size(Spacing.s4))
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .clickable(onClick = onRetry)
                    .padding(horizontal = 22.dp)
                    .heightIn(min = 44.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Try again",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

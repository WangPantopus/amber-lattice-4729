@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.ai.AIComposerDraft
import app.pantopus.android.ui.screens.autopilot.ideas.IdeaInChat
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiActionCard
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiEstimateCard
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiLinkButtons
import app.pantopus.android.ui.screens.inbox.conversation.ai.DealStartCard
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardFront
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The app's own form for a new plan. */
private const val START_PLAN_LINK = "pantopus://plans/new"

/** A card with a whole permission on it takes the room there is. */
private val DEAL_CARD_WIDTH = 420.dp

@Composable
internal fun AiReplyBubble(
    body: ChatBubbleBody.AiReply,
    hasTail: Boolean,
    onUseDraft: (ChatAIDraftCard) -> Unit,
    actions: ChatAIReplyActions = ChatAIReplyActions(),
) {
    val shape =
        RoundedCornerShape(
            topStart = 18.dp,
            topEnd = 18.dp,
            bottomEnd = 18.dp,
            bottomStart = if (hasTail) Radii.sm else 18.dp,
        )
    val isThinking = body.text.isEmpty() && body.estimate == null && body.drafts.isEmpty() && body.links.isEmpty()
    Column(
        modifier =
            Modifier
                .widthIn(max = if (body.drafts.any { it.action?.deal != null }) DEAL_CARD_WIDTH else 300.dp)
                .shadow(elevation = 1.dp, shape = shape, clip = false)
                .clip(shape)
                // A15.3 `.bubble.in.ai` — white incoming bubble with hairline border.
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(horizontal = Spacing.s3, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (isThinking) {
            // A15.3 `.thinking` — streaming has produced no text yet.
            AiThinkingRow(status = body.status)
        } else {
            AiTag()
            Text(text = body.text, fontSize = 13.5.sp, lineHeight = 18.sp, color = PantopusColors.appText)
            body.estimate?.let { AiEstimateCard(estimate = it, modifier = Modifier.fillMaxWidth()) }
            body.drafts.forEach { draft ->
                val card = draft.action
                val idea = draft.idea
                if (idea != null) {
                    IdeaInChat(
                        cardId = draft.id,
                        first = idea,
                        onOpenLink = actions.onOpenLink,
                        onStartPlan = { actions.onOpenLink(START_PLAN_LINK) },
                        onChangeAsk = { words -> actions.onChangeAsk(draft.id, words) },
                    )
                } else if (card?.deal != null) {
                    DealStartCard(
                        card = card,
                        onStart = { action -> actions.onAction(draft, ChatAIActionCard.CARD_SCOPE, action) },
                        // Back from what it opens returns to this chat.
                        onOpenLink = { link -> if (actions.canOpen(link)) DeepLinkRouter.handleFromChat(link) },
                        canOpen = actions.canOpen,
                    )
                } else if (card != null) {
                    AiActionCard(
                        card = card,
                        onAction = { scope, action -> actions.onAction(draft, scope, action) },
                        onDismiss = { actions.onDismiss(draft) },
                        onOpenLink = actions.onOpenLink,
                        canOpen = actions.canOpen,
                    )
                } else {
                    AiDraftCard(draft = draft, onUse = onUseDraft, actions = actions)
                }
            }
            if (body.links.isNotEmpty()) {
                AiLinkButtons(links = body.links, onOpen = actions.onOpenLink, onVerifyIdentity = actions.onVerifyIdentity)
            }
        }
    }
}

/**
 * Pulsing sparkles + muted "Thinking…" shown while the AI stream has no text yet, or what the
 * assistant is doing ("Drafting your post…") once it says.
 */
@Composable
internal fun AiThinkingRow(status: String? = null) {
    val transition = rememberInfiniteTransition(label = "aiThinking")
    val sparkAlpha by transition.animateFloat(
        initialValue = 0.45f,
        targetValue = 1f,
        animationSpec =
            infiniteRepeatable(
                animation = tween(durationMillis = 800),
                repeatMode = RepeatMode.Reverse,
            ),
        label = "aiThinkingSpark",
    )
    Row(
        modifier = Modifier.testTag("chatAiThinking"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Sparkles,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.primary600,
            modifier = Modifier.alpha(sparkAlpha),
        )
        Text(
            text = status ?: "Thinking…",
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextMuted,
        )
    }
}

@Composable
internal fun AiDraftCard(
    draft: ChatAIDraftCard,
    onUse: (ChatAIDraftCard) -> Unit,
    actions: ChatAIReplyActions,
) {
    // An old thread's Christmas card: sending is over for the year, so it opens nothing.
    val closed = draft.opens is AIComposerDraft.ChristmasCard && actions.christmasOver
    val accent =
        when (draft.type) {
            "listing", "pickup_schedule" -> PantopusColors.success
            "mail_summary" -> PantopusColors.warning
            else -> PantopusColors.magic
        }
    val background =
        when (draft.type) {
            "listing", "pickup_schedule" -> PantopusColors.successBg
            "mail_summary" -> PantopusColors.warningBg
            else -> PantopusColors.magicBg
        }
    val icon =
        when (draft.type) {
            "gig" -> PantopusIcon.Hammer
            "listing" -> PantopusIcon.Tag
            "post" -> PantopusIcon.Pencil
            "support_train" -> PantopusIcon.Utensils
            "pickup_schedule" -> PantopusIcon.Calendar
            "mail_summary" -> PantopusIcon.Mailbox
            "moment" -> PantopusIcon.Camera
            "letter" -> PantopusIcon.Mail
            "christmas_card" -> PantopusIcon.Gift
            else -> PantopusIcon.Sparkles
        }
    val label =
        when (draft.type) {
            "gig" -> "Task Draft"
            "listing" -> "Listing Draft"
            "post" -> "Post Draft"
            "support_train" -> "Support Train"
            "pickup_schedule" -> "Pickup days"
            "mail_summary" -> "Mail Summary"
            "moment" -> "Moment"
            "letter" -> "Letter"
            "christmas_card" -> "Christmas card"
            else -> "Draft"
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, accent.copy(alpha = 0.22f), RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag("chatAIDraft_${draft.type}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = 14.dp,
                tint = accent,
                modifier =
                    Modifier
                        .size(26.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(background)
                        .padding(6.dp),
            )
            Text(text = label.uppercase(), fontSize = 10.sp, fontWeight = FontWeight.Bold, color = accent)
            Spacer(modifier = Modifier.weight(1f))
            if (draft.valid && !closed) {
                Text(text = "Draft ready", fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.success)
            }
        }
        // A Christmas card shows its picture, with the words printed under it.
        (draft.opens as? AIComposerDraft.ChristmasCard)?.let { card ->
            HolidayCardFront(
                design = card.design,
                caption = card.caption,
                paper = null,
                year = cardYear(card.design),
                thumb = true,
                modifier = Modifier.width(AI_CARD_PICTURE_WIDTH).testTag("chatAIDraftCardPicture"),
            )
        }
        Text(
            text = draft.title,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            // A Moment's words are the card itself (up to 200 characters): all of them show.
            maxLines = if (draft.opens is AIComposerDraft.Moment) Int.MAX_VALUE else 2,
        )
        if (!draft.summary.isNullOrBlank() && draft.summary != draft.title) {
            Text(
                text = draft.summary,
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                maxLines =
                    when {
                        // The card's note (up to 300 characters) shows whole; a letter shows how it starts.
                        draft.pickup != null || draft.opens is AIComposerDraft.ChristmasCard -> Int.MAX_VALUE
                        draft.opens is AIComposerDraft.Letter -> AI_LETTER_LINES
                        else -> 3
                    },
                overflow = TextOverflow.Ellipsis,
            )
        }
        draft.details.forEach { line ->
            Text(text = line, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
        }
        (draft.pickup?.save as? ChatAIPickupSave.Failed)?.let {
            Text(text = it.message, fontSize = 11.5.sp, color = PantopusColors.error, modifier = Modifier.testTag("chatAIPickupError"))
        }
        draft.priceLabel?.let {
            Text(text = it, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = accent)
        }
        if (closed) {
            Text(
                text = "Christmas cards are done for this year.",
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.testTag("chatAIDraftClosed"),
            )
        } else if (draft.hasComposer(actions.momentsOn)) {
            Row(
                modifier =
                    Modifier
                        .heightIn(min = 34.dp)
                        .clickable(enabled = draft.pickup?.save != ChatAIPickupSave.Saving) { onUse(draft) }
                        .testTag("chatAIDraftUse_${draft.type}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(text = draftActionTitle(draft), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = accent)
                PantopusIconImage(icon = PantopusIcon.ArrowRight, contentDescription = null, size = 11.dp, tint = accent)
            }
        }
    }
}

/**
 * Launch cuts #4 (Open Gigs) / #3 (Marketplace), and Moments off for the person: a task, a listing or a Moment stays
 * readable but can't open the hidden composers.
 */
internal fun ChatAIDraftCard.hasComposer(momentsOn: Boolean): Boolean =
    when {
        type == "mail_summary" -> false
        opens is AIComposerDraft.Moment -> momentsOn
        else -> isLaunchAvailable
    }

internal fun draftActionTitle(draft: ChatAIDraftCard): String =
    when (draft.type) {
        "gig" -> "Use in task composer"
        "listing" -> "Use in listing composer"
        "post" -> "Use in Pulse composer"
        "support_train" -> "Set up the Support Train"
        "moment" -> "Open in Moments"
        "letter" -> "Open in Mail"
        "christmas_card" -> "Open the card"
        "pickup_schedule" ->
            when (draft.pickup?.save) {
                ChatAIPickupSave.Saving -> "Saving…"
                ChatAIPickupSave.Saved -> "Saved. See them on Today"
                is ChatAIPickupSave.Failed -> "Try again"
                null -> "Save to my home"
            }
        else -> "Use draft"
    }

/** The year printed on a card, from its design ("christmas-2026-16"); this year when the id names none. */
internal fun cardYear(design: String): Int = CARD_YEAR.find(design)?.groupValues?.get(1)?.toIntOrNull() ?: java.time.Year.now().value

internal val CARD_YEAR = Regex("-(\\d{4})-")

/** A Christmas card's picture on its draft card. */
internal val AI_CARD_PICTURE_WIDTH = 132.dp

/** How many lines of a letter its draft card shows. */
internal const val AI_LETTER_LINES = 6

/** A15.3 `.ai-tag` — sparkles + "PANTOPUS AI" pill at the top of AI reply bubbles. */
@Composable
internal fun AiTag() {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary50)
                .padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = PantopusIcon.Sparkles, contentDescription = null, size = 9.dp, tint = PantopusColors.primary600)
        Text(
            text = "PANTOPUS AI",
            fontSize = 9.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.primary600,
        )
    }
}

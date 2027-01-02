@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiCapabilityChip
import app.pantopus.android.ui.screens.inbox.conversation.ai.ChatAiAvatar
import app.pantopus.android.ui.screens.inbox.conversation.ai.starterChips
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The reason on the system sheet when "Verify it's me" under an assistant reply is tapped. Mirrors iOS `identityAskReason`. */
internal const val AI_IDENTITY_REASON = "Verify it\u2019s you so Pantopus AI can look in your Mail and Wallet"

private const val BUSINESS_WELCOME_LINE =
    "Answers go by your role there. Your home, your mail and your own chats aren\u2019t part of it."

/** A15.3 "Empty AI" frame: big avatar, the headline (what the assistant is for), trust pill, 2×2 prompt grid. */
@Composable
internal fun AiWelcomeFrame(
    onCapabilityTap: (ChatPromptChip) -> Unit,
    starters: List<String> = emptyList(),
    // The business it is asked inside, by name; null for the person's own assistant.
    business: String? = null,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s6, vertical = Spacing.s5)
                .testTag("chatConversationAI"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        ChatAiAvatar(size = 88.dp)
        Spacer(modifier = Modifier.size(Spacing.s4))
        Text(
            text = if (business == null) "Ask about your home and what\u2019s nearby" else "Ask about $business",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.size(6.dp))
        // Launch cuts #3 (Marketplace) / #4 (Open Gigs) / #10 (Mailbox): it names only what can be looked into and drafted.
        Text(
            text = if (business == null) aiWelcomeLine() else BUSINESS_WELCOME_LINE,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(10.dp))
        TrustPill(text = "Private to your account · never shown to other people")
        Spacer(modifier = Modifier.size(18.dp))
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // Opened with Ask Pantopus: the starter prompts of the screen it was tapped on.
            starterChips(starters).forEach { chip ->
                AiCapabilityChip(
                    chip = chip,
                    onTap = onCapabilityTap,
                    modifier = Modifier.fillMaxWidth(),
                    testTag = "chatAIStarter_${chip.id}",
                )
            }
            // Launch cut #3 (Marketplace): a Home prompt takes the Marketplace card's place.
            if (starters.isEmpty()) {
                launchPromptCards().chunked(2).forEach { rowCards ->
                    Row(
                        // The two cards of a row are as tall as the taller one, whatever their questions' lengths.
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    ) {
                        rowCards.forEach { card ->
                            AiPromptCard(
                                card = card,
                                onTap = { tapped ->
                                    // Tapping sends the full question as the
                                    // thread's first message (iOS parity).
                                    onCapabilityTap(
                                        ChatPromptChip(id = tapped.id, label = tapped.question, icon = tapped.icon),
                                    )
                                },
                                modifier = Modifier.weight(1f).fillMaxHeight(),
                            )
                        }
                        if (rowCards.size == 1) Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

/**
 * A15.3 empty-state prompt-grid fixture — mirrors iOS `aiPromptCards`
 * (ids, categories, and question copy must stay identical across
 * platforms).
 */
internal data class AiPromptCardFixture(
    val id: String,
    val category: String,
    val question: String,
    val icon: PantopusIcon,
)

internal val AI_PROMPT_CARDS =
    listOf(
        AiPromptCardFixture("tasks", "Tasks", "What's a fair price to mount a 55\" TV?", PantopusIcon.Hammer),
        AiPromptCardFixture("pulse", "Pulse", "Draft a post asking for a dog-sitter this weekend.", PantopusIcon.Pencil),
        // It looks in their Mail (after the app's identity check).
        AiPromptCardFixture("mailbox", "Mail", "What\u2019s due in my mail?", PantopusIcon.Mailbox),
        AiPromptCardFixture("marketplace", "Marketplace", "Price my mid-century sofa for a quick sale.", PantopusIcon.ShoppingBag),
    )

/**
 * Launch cuts #3 (Marketplace) and #4 (Open Gigs): those prompts give way to
 * Home and Nearby ones (the seasonal checklist stays), keeping the 2×2 grid
 * whole. Mirrors iOS `launchPromptCards`.
 */
internal fun launchPromptCards(): List<AiPromptCardFixture> =
    AI_PROMPT_CARDS.map { card ->
        when {
            card.id == "marketplace" && !LaunchFeatures.marketplace ->
                AiPromptCardFixture("home", "Home", "What should I check around my home before winter?", PantopusIcon.Home)
            card.id == "tasks" && !LaunchFeatures.openGigs ->
                AiPromptCardFixture("nearby", "Nearby", "What's happening near my home?", PantopusIcon.MapPin)
            // Launch cut #10 (Mailbox): the question is about a paper letter, so it stays without the Mailbox label.
            card.id == "mailbox" && !LaunchFeatures.mailbox -> card.copy(category = "Letters", icon = PantopusIcon.Mail)
            else -> card
        }
    }

/**
 * What the assistant looks into and drafts, under the empty thread's headline. Mail is named only while the Mailbox is
 * on (launch cut #10). Mirrors iOS `aiWelcomeLine`.
 */
internal fun aiWelcomeLine(): String {
    val looks = if (LaunchFeatures.mailbox) "your mail, your wallet and the days ahead" else "your wallet and the days ahead"
    return "I can look in $looks, and draft ${aiDraftables()} for you."
}

/**
 * First-launch scope: what the assistant can draft (launch cut #4 hides open
 * tasks and #3 listings; the backend drops those draft tools too). Mirrors
 * iOS `aiDraftables`.
 */
internal fun aiDraftables(): String =
    when {
        LaunchFeatures.openGigs && LaunchFeatures.marketplace -> "tasks, listings, and posts"
        LaunchFeatures.openGigs -> "tasks and posts"
        LaunchFeatures.marketplace -> "listings and posts"
        else -> "posts"
    }

/** A15.3 `.prompt-grid .pc` — white prompt card with a colored icon square. */
@Composable
internal fun AiPromptCard(
    card: AiPromptCardFixture,
    onTap: (AiPromptCardFixture) -> Unit,
    modifier: Modifier = Modifier,
) {
    // Category tints mirror iOS: warning / primary / home / success.
    val accent =
        when (card.id) {
            "tasks" -> PantopusColors.warning
            "pulse" -> PantopusColors.primary600
            "mailbox" -> PantopusColors.home
            // Launch cut #3 (Marketplace): the Home card in its place keeps the success tint.
            "marketplace", "home" -> PantopusColors.success
            else -> PantopusColors.primary600
        }
    Column(
        modifier =
            modifier
                .shadow(elevation = 1.dp, shape = RoundedCornerShape(14.dp), clip = false)
                .clip(RoundedCornerShape(14.dp))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(14.dp))
                .clickable { onTap(card) }
                .padding(10.dp)
                .testTag("chatAIPromptCard_${card.id}"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(26.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(accent),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = card.icon,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appTextInverse,
            )
        }
        Text(
            text = card.category.uppercase(),
            fontSize = 9.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.appTextMuted,
        )
        Text(
            text = card.question,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            lineHeight = 16.sp,
            color = PantopusColors.appText,
        )
    }
}

/**
 * A15.3 `.ai-welcome` capability card — pinned at the top of the populated
 * AI thread (the empty frame uses the prompt grid instead).
 */
@Composable
internal fun AiWelcomeCard(
    prompts: List<ChatPromptChip>,
    onCapabilityTap: (ChatPromptChip) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.primary50)
                .border(1.dp, PantopusColors.primary200, RoundedCornerShape(Radii.xl))
                .padding(14.dp)
                .testTag("chatAIWelcomeCard"),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            ChatAiAvatar(size = 32.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    text = "Hi — I'm Pantopus AI",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                )
                // Launch cuts #3 (Marketplace) / #4 (Open Gigs): it names only what can still be drafted.
                Text(
                    text = "I can draft ${aiDraftables()}, and use your saved places to help.",
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            prompts.chunked(2).forEach { rowChips ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    rowChips.forEach { chip ->
                        AiCapabilityChip(
                            chip = chip,
                            onTap = onCapabilityTap,
                            modifier = Modifier.weight(1f),
                        )
                    }
                    if (rowChips.size == 1) Spacer(modifier = Modifier.weight(1f))
                }
            }
        }
    }
}

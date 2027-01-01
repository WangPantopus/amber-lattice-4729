@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun FanMembershipStripe(
    entitlement: ChatFanEntitlement,
    onManage: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(44.dp)
                .background(PantopusColors.appSurface)
                .padding(start = 14.dp, end = Spacing.s2)
                .testTag("chatFanMembershipStripe"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.warningBg)
                    .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(icon = PantopusIcon.Crown, contentDescription = null, size = 10.dp, tint = PantopusColors.warning)
            Text(
                text = entitlement.currentTier.uppercase(),
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.warning,
            )
        }
        PantopusIconImage(icon = PantopusIcon.Calendar, contentDescription = null, size = 11.dp, tint = PantopusColors.appTextMuted)
        Text(
            text = "renews ${entitlement.renewsOn}",
            fontSize = 11.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f),
        )
        Row(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(onClick = onManage)
                    .padding(horizontal = 6.dp)
                    .testTag("chatFanManageMembership"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                text = "Manage",
                fontSize = 10.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary600,
            )
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 11.dp, tint = PantopusColors.primary600)
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
}

@Composable
internal fun FanQuotaGate(
    entitlement: ChatFanEntitlement,
    onUpgrade: () -> Unit,
) {
    val gateColor = if (entitlement.canReply) PantopusColors.primary700 else PantopusColors.warning
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(50.dp)
                .background(if (entitlement.canReply) PantopusColors.appSurface else PantopusColors.warningBg)
                .padding(start = 14.dp, end = Spacing.s2)
                .testTag("chatFanQuotaGate"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(if (entitlement.canReply) PantopusColors.infoBg else PantopusColors.appSurface)
                    .border(
                        1.dp,
                        if (entitlement.canReply) PantopusColors.infoLight else PantopusColors.warningLight,
                        RoundedCornerShape(Radii.pill),
                    )
                    .padding(horizontal = 9.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(icon = PantopusIcon.MessageSquare, contentDescription = null, size = 11.dp, tint = gateColor)
            Text(
                text = "${entitlement.messagesLeft} of ${entitlement.messageLimit} left",
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = gateColor,
            )
        }
        Text(
            text = entitlement.requiredReplyTier?.let { "$it required" } ?: entitlement.resetCopy,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextSecondary,
            maxLines = 1,
            modifier = Modifier.weight(1f),
        )
        Row(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(onClick = onUpgrade)
                    .padding(horizontal = 6.dp)
                    .testTag("chatFanQuotaUpgrade"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                text = "Upgrade",
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary600,
            )
            PantopusIconImage(icon = PantopusIcon.ArrowUpRight, contentDescription = null, size = 11.dp, tint = PantopusColors.primary600)
        }
    }
}

/**
 * A15.5 empty fan thread. The design's "Auto-welcome · free" card is
 * intentionally absent: personas have no welcome-message field on the wire
 * (`backend/routes/personaDms.js` / `serializeMembershipForFan`), and the
 * design's literal fixture ("Welcome to the Diary, Maria." — "— Wynn")
 * would ship one creator's name to every fan.
 */
@Composable
internal fun FanEmptyFrame(
    counterparty: ChatCounterparty,
    entitlement: ChatFanEntitlement?,
    onOpenerTap: (String) -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(top = 14.dp, start = 14.dp, end = 14.dp, bottom = Spacing.s4)
                .testTag("chatConversationFanEmpty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text(
            text = "Start a conversation",
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        val name = counterparty.displayName.firstWord()
        Text(
            text =
                entitlement?.let {
                    "You can message $name directly. " +
                        "Each send uses one of your monthly ${it.currentTier} replies."
                } ?: "You can message $name directly.",
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
        )
        entitlement?.let { FanQuotaHero(it) }
        FanOpeners(onOpenerTap = onOpenerTap)
    }
}

@Composable
internal fun FanQuotaHero(entitlement: ChatFanEntitlement) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.infoBg)
                .border(1.dp, PantopusColors.infoLight, RoundedCornerShape(Radii.pill))
                .padding(horizontal = Spacing.s3, vertical = 6.dp)
                .testTag("chatFanQuotaHero"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.MessageSquare, contentDescription = null, size = 13.dp, tint = PantopusColors.primary700)
        Text(
            text = "${entitlement.messageLimit} messages this period",
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary700,
        )
        Text(text = "·", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary300)
        Text(text = entitlement.resetCopy, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = PantopusColors.primary600)
    }
}

@Composable
internal fun FanOpeners(onOpenerTap: (String) -> Unit) {
    // Persona-neutral openers. The design's copy is sourdough-specific
    // fixture text; there is no per-persona suggested-prompt payload on the
    // wire, so these stay generic rather than pretending to know what this
    // creator is about.
    val openers =
        listOf(
            FanOpener("question", PantopusIcon.HelpCircle, "Ask a question", "I have a question about"),
            FanOpener("photo", PantopusIcon.Image, "Share something", "Sending a photo for your feedback"),
            FanOpener("hello", PantopusIcon.MessageSquare, "Say hi", "Just joined — happy to be here!"),
        )
    Column(
        modifier = Modifier.fillMaxWidth().testTag("chatFanOpeners"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        openers.forEach { opener ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 50.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                        .clickable { onOpenerTap(opener.title) }
                        .padding(horizontal = Spacing.s3)
                        .testTag("chatFanOpener_${opener.id}"),
                verticalAlignment = Alignment.CenterVertically,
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
                    PantopusIconImage(icon = opener.icon, contentDescription = null, size = 14.dp, tint = PantopusColors.business)
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = opener.label.uppercase(),
                        fontSize = 9.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appTextMuted,
                    )
                    Text(
                        text = opener.title,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = PantopusColors.appText,
                    )
                }
                PantopusIconImage(
                    icon = PantopusIcon.ChevronRight,
                    contentDescription = null,
                    size = 14.dp,
                    tint = PantopusColors.appTextMuted,
                )
            }
        }
    }
}

@Composable
internal fun FanTierUpgradePromptSheet(entitlement: ChatFanEntitlement) {
    val targetTier = entitlement.requiredReplyTier ?: "Silver"
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(start = Spacing.s5, end = Spacing.s5, top = Spacing.s3, bottom = Spacing.s6)
                .testTag("chatFanUpgradePromptSheet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Box(
                modifier = Modifier.size(44.dp).clip(CircleShape).background(PantopusColors.primary50),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = Radii.xl2, tint = PantopusColors.primary600)
            }
            Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.weight(1f)) {
                Text(
                    text = "Upgrade to $targetTier",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                Text(
                    text = "Your ${entitlement.currentTier} support does not unlock this reply yet.",
                    fontSize = 12.5.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            FanUpgradeBenefit(icon = PantopusIcon.MessageSquare, title = "Read tier-locked replies")
            FanUpgradeBenefit(icon = PantopusIcon.ArrowUpRight, title = "Reply without the current tier gate")
            FanUpgradeBenefit(icon = PantopusIcon.Crown, title = "Keep supporting this creator")
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.primary600)
                    .clickable {}
                    .testTag("chatFanUpgradeConfirm"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Upgrade membership",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

@Composable
internal fun FanUpgradeBenefit(
    icon: PantopusIcon,
    title: String,
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(
            modifier = Modifier.size(28.dp).clip(CircleShape).background(PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 14.dp, tint = PantopusColors.primary600)
        }
        Text(
            text = title,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextStrong,
        )
    }
}

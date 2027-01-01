@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.settings.help

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withLink
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.guidance.GUIDANCE_TIPS_TITLE
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailShell
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * P8 / T6.2c — Settings → Help.
 *
 * Static FAQ + contact CTA, per Q7. Content is bundled in-source —
 * lift into the backend if it grows.
 */
@Composable
fun HelpCenterScreen(
    onBack: () -> Unit = {},
    onEmailSupport: () -> Unit = {},
    /** “Send feedback”: the in-app form (no email app), so a person can reach us without leaving the app; null hides it. */
    onSendFeedback: (() -> Unit)? = null,
    /** “Tips for each screen” (guidance cards, spec §4): the first row of “Getting started”; null hides it. */
    onOpenTips: (() -> Unit)? = null,
) {
    ContentDetailShell(
        title = "Help",
        onBack = onBack,
        header = {
            Column(
                modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Text(
                    text = "How can we help?",
                    style = PantopusTextStyle.h2,
                    color = PantopusColors.appText,
                )
                Text(
                    text = helpIntro(),
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
        },
        body = {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .testTag("helpCenter"),
                verticalArrangement = Arrangement.spacedBy(Spacing.s5),
            ) {
                // First on the screen, so nobody has to scroll past the answers to reach us.
                if (onSendFeedback != null) FeedbackRow(onSendFeedback)
                Sections.forEach { section ->
                    Column(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = Spacing.s4),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                    ) {
                        Text(
                            text = section.heading,
                            style = PantopusTextStyle.h3,
                            color = PantopusColors.appText,
                        )
                        if (section === Sections.first() && onOpenTips != null) TipsRow(onOpenTips)
                        section.items.forEach { item ->
                            Column(
                                modifier =
                                    Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(Radii.lg))
                                        .background(PantopusColors.appSurface)
                                        .padding(Spacing.s4),
                                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                            ) {
                                Text(
                                    text = item.question,
                                    style = PantopusTextStyle.body,
                                    color = PantopusColors.appText,
                                )
                                Text(
                                    text = item.answer,
                                    style = PantopusTextStyle.small,
                                    color = PantopusColors.appTextSecondary,
                                )
                            }
                        }
                    }
                }
                Column(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = Spacing.s4),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    Text(
                        text = "Still stuck?",
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextSecondary,
                    )
                    if (onSendFeedback != null) {
                        PrimaryButton(
                            title = "Send feedback",
                            onClick = onSendFeedback,
                            modifier = Modifier.testTag("helpCenterFeedbackCTA"),
                        )
                        GhostButton(
                            title = "Email support",
                            onClick = onEmailSupport,
                            modifier = Modifier.fillMaxWidth().testTag("helpCenterContactCTA"),
                        )
                    } else {
                        PrimaryButton(
                            title = "Email support",
                            onClick = onEmailSupport,
                            modifier = Modifier.testTag("helpCenterContactCTA"),
                        )
                    }
                }
            }
        },
    )
}

/** “Send feedback”: opens the in-app form (feedback, a problem, or a child safety concern). */
@Composable
private fun FeedbackRow(onOpen: () -> Unit) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .clickable(role = Role.Button, onClick = onOpen)
                .testTag("helpCenter.feedback")
                .padding(Spacing.s4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(text = "Send feedback", style = PantopusTextStyle.body, color = PantopusColors.appText)
            Text(
                text = "Share an idea, tell us what isn't working, or report a safety concern.",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = Spacing.s4, tint = PantopusColors.appTextMuted)
    }
}

/** “Tips for each screen”: opens the list of the tab cards, each shown again on a tap. */
@Composable
private fun TipsRow(onOpen: () -> Unit) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .clickable(role = Role.Button, onClick = onOpen)
                .testTag("helpCenter.tips")
                .padding(Spacing.s4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            text = GUIDANCE_TIPS_TITLE,
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = Spacing.s4, tint = PantopusColors.appTextMuted)
    }
}

private data class Section(val heading: String, val items: List<Item>)

private data class Item(val question: String, val answer: String)

/** What stands over the answers, with the way to the website's longer help. */
private fun helpIntro(): AnnotatedString =
    buildAnnotatedString {
        append("What people ask most. There is more, part by part, at ")
        withLink(LinkAnnotation.Url("https://pantopus.com/help", TextLinkStyles(SpanStyle(color = PantopusColors.primary600)))) {
            append("pantopus.com/help")
        }
        append(". If yours isn't there, write to us: we read every message.")
    }

private val Sections =
    listOf(
        Section(
            heading = "Getting started",
            items =
                listOf(
                    Item(
                        question = "Why do I confirm my email?",
                        answer =
                            "So that nobody signs up with your address, and so that we can send you a link if you forget your password.",
                    ),
                    Item(
                        question = "Who can see my address?",
                        answer =
                            "Your profile never shows your street address. People who can see your profile see your city and state, " +
                                "and whether your home is verified. A post, a task or a listing shows only the place you put on it.",
                    ),
                ),
        ),
        Section(
            // Launch cut #10 (Mailbox): without a mailbox there is no mail to tell apart from chats.
            heading = if (LaunchFeatures.mailbox) "Mail & messages" else "Messages",
            items =
                listOfNotNull(
                    Item(
                        question = "What's the difference between a letter and a chat?",
                        answer =
                            "A letter comes with the mail, once a day in the morning, and waits in your mailbox. " +
                                "A chat message is there at once. Chats open from the speech bubble at the top right.",
                    ).takeIf { LaunchFeatures.mailbox },
                    Item(
                        question = "Why can't I write to someone?",
                        answer =
                            "Some people take messages only from their connections, and anyone can block someone else. " +
                                "The chat then says “You can't message this person.”",
                    ),
                ),
        ),
        Section(
            heading = "Account & safety",
            items =
                listOf(
                    Item(
                        question = "How do I block someone?",
                        answer =
                            "Open their profile, tap ••• and choose Block. To undo it, open Settings, then Blocked users.",
                    ),
                    Item(
                        question = "How do I report a safety concern?",
                        answer =
                            "On a post or a profile, tap ••• and choose Report. For anything " +
                                "else, including a child safety concern, tap Send feedback below and pick what " +
                                "it's about. Pantopus has zero tolerance for child sexual abuse and exploitation.",
                    ),
                    Item(
                        question = "How do I delete my account?",
                        answer =
                            "Open the menu, tap Settings, then Delete account. We ask first that it's you; then the account and " +
                                "its data go. Finish or cancel tasks that are under way, and let open payments settle, before that. " +
                                "If you have paid or been paid on Pantopus, write to us and we close the account.",
                    ),
                ),
        ),
    )

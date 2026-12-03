@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.claim

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.businesses.ClaimProof
import app.pantopus.android.data.businesses.ClaimRefusal
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.businesses.create_business.steps.BusinessIdentityChip
import app.pantopus.android.ui.screens.shared.wizard.blocks.HeadlineBlock
import app.pantopus.android.ui.screens.shared.wizard.blocks.SubcopyBlock
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Refusals about time (a code ran out, today's codes are used): a clock beside them, as K5 draws. */
private val CLOCK_CODES = setOf(BusinessClaimViewModel.CODE_EXPIRED, BusinessClaimViewModel.CODE_TOO_MANY_CODES)

/** What the prove page can do, wired by the screen. */
internal data class ClaimProveActions(
    val onCode: (String) -> Unit,
    val onEmail: (String) -> Unit,
    val onSubmit: () -> Unit,
    val onResend: () -> Unit,
    val onCallMe: () -> Unit,
    val onTextMe: () -> Unit,
    val onTryAgain: () -> Unit,
    val onAnotherWay: () -> Unit,
    val onWriteToSupport: () -> Unit = {},
)

/** K3, Prove it, with K5's refusals said where they happen. */
@Composable
internal fun ClaimProvePage(
    state: ClaimUiState,
    actions: ClaimProveActions,
) {
    BusinessIdentityChip(isNew = state.existingBusinessId == null)
    when (state.proof) {
        ClaimProof.RegistryPhone, ClaimProof.CatalogPhone -> PhoneProof(state, actions)
        ClaimProof.DomainEmail -> EmailProof(state, actions)
        ClaimProof.DnsTxt -> DnsProof(state, actions)
        ClaimProof.MailCode -> MailProof(state, actions)
        ClaimProof.Document, null -> HeadlineBlock("Prove it another way")
    }
    state.refusal?.let { refusal ->
        RevealOnChange(refusal) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                RefusalNote(refusal, state)
                // Someone proved it first (a start, or a confirm that lost the race): the way to dispute it.
                if (refusal.code == BusinessClaimViewModel.CODE_RECORD_LINKED) {
                    GhostButton(
                        title = "Write to support",
                        onClick = actions.onWriteToSupport,
                        modifier = Modifier.fillMaxWidth().testTag("businessClaim.writeToSupport"),
                    )
                }
            }
        }
    }
}

@Composable
private fun RefusalNote(
    refusal: ClaimRefusal,
    state: ClaimUiState,
) {
    val wrong = refusal.code == BusinessClaimViewModel.CODE_WRONG
    if (wrong) {
        Column(
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        ) {
            Text(
                ClaimCopy.refusal(refusal, state),
                style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.error,
                modifier = Modifier.testTag("businessClaim.wrongCode"),
            )
            Text(
                "After the fifth wrong try this code stops working and you ask for a new one.",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
    } else {
        ClaimNote(
            text = ClaimCopy.refusal(refusal, state),
            tone =
                when (refusal.code) {
                    BusinessClaimViewModel.CODE_EXPIRED, BusinessClaimViewModel.CODE_TOO_MANY_CODES -> ClaimNoteTone.Warning
                    BusinessClaimViewModel.CODE_COULD_NOT_SEND, BusinessClaimViewModel.CODE_NOT_FOUND_YET -> ClaimNoteTone.Warning
                    else -> ClaimNoteTone.Error
                },
            icon = PantopusIcon.Clock.takeIf { refusal.code in CLOCK_CODES },
            testTag = "businessClaim.refusal",
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
}

@Composable
private fun PhoneProof(
    state: ClaimUiState,
    actions: ClaimProveActions,
) {
    val start = state.start
    val target = start?.targetHint ?: state.picked?.phoneDisplay ?: "the phone on record"
    val by = if (state.proof == ClaimProof.RegistryPhone) (state.picked?.sourceLabel ?: "the state") else "the business listing"
    val called = start?.channel == BusinessClaimViewModel.CHANNEL_CALL
    HeadlineBlock("Enter the code")
    Text(
        buildAnnotatedString {
            append(
                if (called) {
                    "We're calling "
                } else if (start != null) {
                    "We texted six digits to "
                } else {
                    "We'll text six digits to "
                },
            )
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(target) }
            append(", the phone $by has on record for ${state.picked?.name ?: "this business"}.")
        },
        style = PantopusTextStyle.body,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.testTag("businessClaim.sentTo"),
    )
    CodeEntry(state, actions)
    ClaimCard {
        ClaimResendRow(
            resendAtMillis = state.resendAtMillis,
            exhausted = state.sendsExhausted,
            sending = state.sending,
            onResend = if (state.refusal?.code == BusinessClaimViewModel.CODE_COULD_NOT_SEND) actions.onTryAgain else actions.onResend,
            title =
                when {
                    state.refusal?.code == BusinessClaimViewModel.CODE_COULD_NOT_SEND -> "Try again"
                    called -> "Call again"
                    else -> "Send it again"
                },
        )
        // With no sends left today another channel can't be tried either, so the row goes (as on the web).
        if (!state.sendsExhausted) {
            ClaimDivider()
            ClaimActionRow(
                title = if (called) "Text me instead" else "Call me instead",
                icon = if (called) PantopusIcon.Smartphone else PantopusIcon.Phone,
                onClick = (if (called) actions.onTextMe else actions.onCallMe).takeIf { !state.sending },
                testTag = "businessClaim.callMe",
            )
        }
        ClaimDivider()
        ClaimActionRow(
            title = "Try another way",
            icon = PantopusIcon.ArrowRightLeft,
            onClick = actions.onAnotherWay,
            testTag = "businessClaim.anotherWay",
        )
    }
    // A listing's phone is public and shown whole; only a record's phone is kept partly hidden.
    if (state.proof == ClaimProof.RegistryPhone) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.Top) {
            PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
            Text(
                "We never show the full number, so only someone who answers that phone can claim this business.",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
    Text(
        "5 tries. Nothing is claimed until the code matches.",
        style = PantopusTextStyle.caption,
        color = PantopusColors.appTextMuted,
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun CodeEntry(
    state: ClaimUiState,
    actions: ClaimProveActions,
) {
    if (state.start?.evidenceId.isNullOrBlank()) return
    ClaimCodeBoxes(
        code = state.code,
        enabled = !state.verifying,
        wrong = state.refusal?.code == BusinessClaimViewModel.CODE_WRONG,
        onChange = actions.onCode,
        onDone = actions.onSubmit,
    )
    if (state.proof != ClaimProof.MailCode) {
        Text("The code is good for 10 minutes.", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
    }
}

@Composable
private fun EmailProof(
    state: ClaimUiState,
    actions: ClaimProveActions,
) {
    val domain = state.picked?.websiteDomain ?: "your business's domain"
    val start = state.start
    HeadlineBlock(if (start == null) "Email at your domain" else "Enter the code")
    if (start == null) {
        SubcopyBlock("We send a code to an address at $domain. Free mail like Gmail doesn't count.")
        PantopusTextField(
            label = "Your email at $domain",
            value = state.email,
            onValueChange = actions.onEmail,
            placeholder = "you@$domain",
            keyboardType = KeyboardType.Email,
            fieldTestTag = "businessClaim.domainEmail",
        )
        AnotherWayCard(actions)
    } else {
        SubcopyBlock("We emailed six digits to ${start.targetHint ?: state.email}.")
        CodeEntry(state, actions)
        ClaimCard {
            ClaimResendRow(state.resendAtMillis, state.sendsExhausted, state.sending, actions.onResend)
            ClaimDivider()
            ClaimActionRow(title = "Try another way", icon = PantopusIcon.ArrowRightLeft, onClick = actions.onAnotherWay)
        }
    }
}

@Composable
private fun DnsProof(
    state: ClaimUiState,
    actions: ClaimProveActions,
) {
    val start = state.start
    val domain = start?.domain ?: state.picked?.websiteDomain ?: "your website"
    HeadlineBlock("Add a line to your website")
    SubcopyBlock(
        if (start == null) {
            "We'll give you a short line to add to $domain. Then we check it's there."
        } else {
            "Add one of these to $domain, then tap Check now. Either one proves it."
        },
    )
    if (start != null) {
        start.txtRecord?.let { CopyBlock(title = "A TXT record in your domain's DNS", value = it, testTag = "businessClaim.txtRecord") }
        start.metaTag?.let { CopyBlock(title = "Or this tag in your home page's <head>", value = it, testTag = "businessClaim.metaTag") }
        ClaimNote(
            text = "DNS changes can take a few minutes to show. You can leave and come back: the line keeps working for 7 days.",
            tone = ClaimNoteTone.Info,
        )
    }
    AnotherWayCard(actions)
}

@Composable
private fun AnotherWayCard(actions: ClaimProveActions) {
    ClaimCard {
        ClaimActionRow(
            title = "Try another way",
            icon = PantopusIcon.ArrowRightLeft,
            onClick = actions.onAnotherWay,
            testTag = "businessClaim.anotherWay",
        )
    }
}

@Composable
private fun CopyBlock(
    title: String,
    value: String,
    testTag: String,
) {
    val clipboard = LocalClipboardManager.current
    ClaimCard(modifier = Modifier.testTag(testTag)) {
        Text(title, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        Text(
            value,
            style = PantopusTextStyle.body.copy(fontFamily = FontFamily.Monospace),
            color = PantopusColors.appText,
            modifier = Modifier.padding(vertical = Spacing.s2),
        )
        ClaimActionRow(
            title = "Copy",
            icon = PantopusIcon.Copy,
            onClick = { clipboard.setText(AnnotatedString(value)) },
            testTag = "$testTag.copy",
        )
    }
}

@Composable
private fun MailProof(
    state: ClaimUiState,
    actions: ClaimProveActions,
) {
    val start = state.start
    HeadlineBlock(if (start == null) "A code in the mail" else "Enter the code from the postcard")
    if (start == null) {
        SubcopyBlock("We mail a postcard with a six-digit code to the business's address. It takes about a week.")
        listOfNotNull(
            state.picked?.street,
            listOfNotNull(state.picked?.city, state.picked?.state).joinToString(", ").takeIf { it.isNotBlank() },
        )
            .joinToString(", ")
            .takeIf { it.isNotBlank() }
            ?.let { ClaimCard { ClaimFactRow("Mailed to", it) } }
        AnotherWayCard(actions)
    } else {
        val expected = ClaimDates.long(start.expectedBy)
        SubcopyBlock(
            "A postcard is on its way to ${start.addressHint ?: "the business's address"}" +
                (expected?.let { ". Look for it by $it." } ?: ".") +
                " When it comes, enter its code here, or from the banner on your business's page.",
        )
        CodeEntry(state, actions)
    }
}

/** K6, Prove it another way. */
@Composable
internal fun ClaimOtherWaysPage(
    state: ClaimUiState,
    onChoose: (ClaimProof) -> Unit,
    onSkip: () -> Unit,
) {
    BusinessIdentityChip(isNew = state.existingBusinessId == null)
    HeadlineBlock("Prove it another way")
    SubcopyBlock("Pick the one that's easiest for ${state.picked?.name ?: "your business"}.")
    // The code page the owner came from is offered as "Back to …" in the footer, not again in the list (as on the web).
    val options = (state.proofs.filter { it != state.cameFrom } + ClaimProof.Document).distinct()
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("businessClaim.otherWays")) {
        options.forEach { proof ->
            OtherWayOption(
                proof = proof,
                detail = ClaimCopy.otherWayDetail(proof, state),
                selected = state.otherChoice == proof,
                onClick = { onChoose(proof) },
            )
        }
    }
    ClaimNote(text = ClaimCopy.OTHER_WAYS_NOTE, tone = ClaimNoteTone.Info)
    if (state.cameFrom != null) {
        Text(
            "Skip for now",
            style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
            color = PantopusColors.primary600,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button, onClick = onSkip)
                    .padding(vertical = Spacing.s3)
                    .testTag("businessClaim.skip"),
        )
    }
    Text(
        "Skip for now: fill in your page and save it, then prove it later from your business's page.",
        style = PantopusTextStyle.caption,
        color = PantopusColors.appTextMuted,
    )
}

@Composable
private fun OtherWayOption(
    proof: ClaimProof,
    detail: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(
                    if (selected) 2.dp else 1.dp,
                    if (selected) PantopusColors.business else PantopusColors.appBorder,
                    RoundedCornerShape(Radii.xl),
                )
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
                .padding(Spacing.s4)
                .testTag("businessClaim.way.${proof.wire}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ClaimWayIcon(proof)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                ClaimCopy.otherWayTitle(proof),
                style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                color = PantopusColors.appText,
            )
            Text(detail, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        }
        RadioButton(
            selected = selected,
            onClick = null,
            colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.business),
        )
    }
}

@Composable
private fun ClaimWayIcon(proof: ClaimProof) {
    val icon =
        when (proof) {
            ClaimProof.RegistryPhone, ClaimProof.CatalogPhone -> PantopusIcon.Phone
            ClaimProof.DomainEmail -> PantopusIcon.Mail
            ClaimProof.DnsTxt -> PantopusIcon.Globe
            ClaimProof.MailCode -> PantopusIcon.Mailbox
            ClaimProof.Document -> PantopusIcon.FileText
        }
    androidx.compose.foundation.layout.Box(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg)
                .padding(Spacing.s3),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, tint = PantopusColors.business)
    }
}

@file:Suppress("LongMethod", "MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.settings

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.components.DestructiveButton
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The literal a user must type to arm the CTA — RN uses the same word. */
const val ACCOUNT_DELETE_CONFIRM_WORD = "DELETE"

/** Records other people rely on stay with them, without the person's name. */
internal const val ACCOUNT_DELETE_RETAINED_NOTE =
    "Things other people rely on, like bills, tasks and documents in a shared home, stay with them without your name."

/**
 * What happens to the Support Trains the person organizes (migration 20260930134000):
 * each one with a co-organizer passes to them; the others are removed.
 */
internal fun accountDeleteOrganizerNotice(count: Int): String =
    if (count == 1) {
        "You organize an active Support Train. If it has a co-organizer, it passes to them. " +
            "If not, it's removed with your account, along with its schedule and signups. " +
            "To keep it going, add a co-organizer first."
    } else {
        "You organize $count active Support Trains. Each one with a co-organizer passes to them. " +
            "The others are removed with your account, along with their schedules and signups. " +
            "To keep a train going, add a co-organizer first."
    }

/** Personal data removed with the account, as on iPhone. */
private val ACCOUNT_DELETE_BULLETS =
    listOf(
        "Your profile and all personal data",
        "Your task history and reviews",
        "Your home memberships",
        "Your messages and connections",
        "Your upcoming bookings and waitlist requests, which are canceled",
    )

/**
 * T1 — the confirm gate in front of `DELETE /api/users/account`
 * (`backend/routes/users.js:3945`). Port of RN's
 * `src/components/profile/AccountDeleteSheet.tsx`, mirrored 1:1 with the
 * iOS `AccountDeleteSheet`.
 *
 * [onConfirm] does *not* delete on its own — the view-model runs a
 * device-credential re-auth first (RN's `useSensitiveActionGuard`) and
 * only then fires the request. Failures come back through [errorMessage]
 * and render in-sheet so a 409 ("finish your gigs first") stays readable
 * instead of flashing past in a toast.
 */
@Composable
fun AccountDeleteSheet(
    isDeleting: Boolean,
    errorMessage: String?,
    onCancel: () -> Unit,
    onConfirm: () -> Unit,
    modifier: Modifier = Modifier,
    organizedLiveTrainCount: Int = 0,
    /** What ends with the account today, in the server's sentences. */
    leavingNotices: List<String> = emptyList(),
    /** "Open your wallet" under the refusal; null when it isn't about the wallet. */
    onOpenWallet: (() -> Unit)? = null,
) {
    var confirmText by rememberSaveable { mutableStateOf("") }
    val isConfirmed = remember(confirmText) { confirmText.trim().uppercase() == ACCOUNT_DELETE_CONFIRM_WORD }

    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s6)
                .padding(bottom = Spacing.s6)
                .testTag("accountDeleteSheet"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        WarningDisc()
        Text(
            text = "Delete your account?",
            style = PantopusTextStyle.h2,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = Spacing.s4),
        )
        Text(
            text =
                "Transfer ownership or close any businesses you own before deleting your account. " +
                    "Account deletion permanently removes:",
            style = PantopusTextStyle.body,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = Spacing.s2),
        )
        Column(
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s3),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            ACCOUNT_DELETE_BULLETS.forEach { item -> BulletRow(item) }
        }
        Text(
            text = ACCOUNT_DELETE_RETAINED_NOTE,
            style = PantopusTextStyle.body,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = Spacing.s3),
        )
        val endings = leavingNotices + listOfNotNull(organizedLiveTrainCount.takeIf { it > 0 }?.let(::accountDeleteOrganizerNotice))
        endings.forEach { notice ->
            Text(
                text = notice,
                style = PantopusTextStyle.body,
                color = PantopusColors.appTextSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = Spacing.s3),
            )
        }
        Text(
            text = "This action cannot be undone.",
            style = PantopusTextStyle.body,
            color = PantopusColors.error,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = Spacing.s3),
        )
        if (errorMessage != null) {
            ErrorBanner(errorMessage, onOpenWallet)
        }
        Column(
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s5),
        ) {
            Text(
                text = "Type $ACCOUNT_DELETE_CONFIRM_WORD to confirm",
                style = PantopusTextStyle.body,
                color = PantopusColors.appTextStrong,
                modifier = Modifier.padding(bottom = Spacing.s2),
            )
            PantopusTextField(
                label = "Confirmation",
                value = confirmText,
                onValueChange = { if (!isDeleting) confirmText = it },
                placeholder = ACCOUNT_DELETE_CONFIRM_WORD,
                fieldTestTag = "accountDeleteConfirmField",
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s5),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            GhostButton(
                title = "Cancel",
                onClick = onCancel,
                isEnabled = !isDeleting,
                modifier = Modifier.weight(1f).testTag("accountDeleteCancel"),
            )
            DestructiveButton(
                title = "Delete My Account",
                onClick = onConfirm,
                isLoading = isDeleting,
                isEnabled = isConfirmed && !isDeleting,
                modifier = Modifier.weight(1f).testTag("accountDeleteConfirm"),
            )
        }
    }
}

@Composable
private fun WarningDisc() {
    Box(
        modifier =
            Modifier
                .padding(top = Spacing.s5)
                .size(Spacing.s16 - Spacing.s2)
                .clip(CircleShape)
                .background(PantopusColors.errorBg),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertTriangle,
            contentDescription = null,
            size = Spacing.s6 + Spacing.s1,
            tint = PantopusColors.error,
        )
    }
}

@Composable
private fun BulletRow(text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(text = "•", style = PantopusTextStyle.body, color = PantopusColors.error)
        Text(text = text, style = PantopusTextStyle.body, color = PantopusColors.appTextSecondary)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ErrorBanner(
    message: String,
    onOpenWallet: (() -> Unit)?,
) {
    // The refusal can be longer than the room above the buttons: the sheet moves to it.
    val place = remember { BringIntoViewRequester() }
    LaunchedEffect(message, onOpenWallet != null) {
        withFrameNanos { }
        place.bringIntoView()
    }
    Row(
        modifier =
            Modifier
                .bringIntoViewRequester(place)
                .fillMaxWidth()
                .padding(top = Spacing.s3)
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.errorBg)
                .padding(Spacing.s3)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("accountDeleteSheetError"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertCircle,
            contentDescription = null,
            size = Spacing.s4,
            tint = PantopusColors.error,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(text = message, style = PantopusTextStyle.small, color = PantopusColors.error)
            if (onOpenWallet != null) {
                Box(
                    modifier =
                        Modifier
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button, onClick = onOpenWallet)
                            .testTag("accountDeleteOpenWallet"),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(
                        text = "Open your wallet",
                        style = PantopusTextStyle.small,
                        fontWeight = FontWeight.SemiBold,
                        textDecoration = TextDecoration.Underline,
                        color = PantopusColors.error,
                    )
                }
            }
        }
    }
}

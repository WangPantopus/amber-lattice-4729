@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.homes.owner_notice

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.place.FullWidthShimmer
import app.pantopus.android.ui.screens.place.components.placeCard
import app.pantopus.android.ui.screens.place.verify.FastCheckBody
import app.pantopus.android.ui.screens.place.verify.FastCheckHeadline
import app.pantopus.android.ui.screens.place.verify.FastCheckPage
import app.pantopus.android.ui.theme.PantopusColors

/** No bar title: the notice's own headline is the page's title. */
private const val TITLE = ""

/**
 * The page behind "Someone confirmed they own your home" (VERIFY2, SPEC-2 3.5): the notice's own words, "That's fine",
 * and "This isn't right" with its three reasons.
 */
@Composable
fun OwnerNoticeScreen(
    onClose: () -> Unit,
    viewModel: OwnerNoticeViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler(enabled = state.stage == OwnerNoticeStage.REASONS, onBack = viewModel::closeReasons)
    when (state.stage) {
        OwnerNoticeStage.LOADING ->
            FastCheckPage(TITLE, onClose, footer = null, modifier = Modifier.testTag("ownerNotice.loading")) {
                FullWidthShimmer(height = 64.dp, cornerRadius = 12.dp)
                FullWidthShimmer(height = 88.dp, cornerRadius = 12.dp)
            }
        OwnerNoticeStage.WAITING -> WaitingPage(state, onClose, viewModel::openReasons)
        OwnerNoticeStage.REASONS -> ReasonsPage(state, viewModel)
        OwnerNoticeStage.THANKS -> WordsPage("Thank you. We stopped it, and a person at Pantopus will look.", "ownerNotice.thanks", onClose)
        OwnerNoticeStage.STOPPED -> WordsPage("A person at Pantopus is looking at this.", "ownerNotice.stopped", onClose)
        OwnerNoticeStage.CLOSED -> WordsPage("This is settled. There's nothing for you to do.", "ownerNotice.closed", onClose)
        OwnerNoticeStage.GONE -> WordsPage("This notice isn't available any more.", "ownerNotice.gone", onClose)
        OwnerNoticeStage.ERROR ->
            FastCheckPage(
                TITLE,
                onClose,
                modifier = Modifier.testTag("ownerNotice.error"),
                footer = {
                    PrimaryButton(
                        title = "Try again",
                        onClick = viewModel::load,
                        modifier = Modifier.fillMaxWidth().testTag("ownerNotice.retry"),
                    )
                },
            ) {
                FastCheckHeadline("Couldn't load this")
                FastCheckBody("Check your connection and try again.")
            }
    }
}

@Composable
private fun WaitingPage(
    state: OwnerNoticeUiState,
    onClose: () -> Unit,
    onNotRight: () -> Unit,
) {
    val address = state.address.ifBlank { "your home" }
    FastCheckPage(
        TITLE,
        onClose,
        modifier = Modifier.testTag("ownerNotice.waiting"),
        footer = {
            PrimaryButton(title = "That's fine", onClick = onClose, modifier = Modifier.fillMaxWidth().testTag("ownerNotice.fine"))
            GhostButton(
                title = "This isn't right",
                onClick = onNotRight,
                modifier = Modifier.fillMaxWidth().testTag("ownerNotice.notRight"),
            )
        },
    ) {
        FastCheckHeadline("Someone confirmed they own your home")
        val opens = state.opensOn?.let { " Their owner tools open on $it." }.orEmpty()
        FastCheckBody("Their ID matches the county's owner of record for $address.$opens Tell us if that isn't right.", address)
    }
}

@Composable
private fun ReasonsPage(
    state: OwnerNoticeUiState,
    viewModel: OwnerNoticeViewModel,
) {
    FastCheckPage(
        TITLE,
        onBack = viewModel::closeReasons,
        modifier = Modifier.testTag("ownerNotice.reasons"),
        footer = {
            PrimaryButton(
                title = "Send",
                onClick = viewModel::send,
                modifier = Modifier.fillMaxWidth().testTag("ownerNotice.send"),
                isLoading = state.sending,
                isEnabled = state.reason != null && !state.sending,
            )
        },
    ) {
        FastCheckHeadline("This isn't right")
        Column(modifier = Modifier.fillMaxWidth().placeCard().selectableGroup()) {
            OwnerObjection.entries.forEachIndexed { i, objection ->
                ReasonRow(objection, state.reason == objection) { viewModel.choose(objection) }
                if (i < OwnerObjection.entries.lastIndex) HorizontalDivider(color = PantopusColors.appBorderSubtle)
            }
        }
        if (state.reason == OwnerObjection.OTHER) {
            OutlinedTextField(
                value = state.note,
                onValueChange = viewModel::updateNote,
                label = { Text("Tell us more (optional)") },
                supportingText = { Text("${state.note.length}/${OwnerNoticeViewModel.MAX_NOTE}") },
                minLines = 3,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier.fillMaxWidth().testTag("ownerNotice.note"),
            )
        }
        state.error?.let {
            Text(
                it,
                fontSize = 13.5.sp,
                lineHeight = 19.sp,
                color = PantopusColors.error,
                modifier = Modifier.testTag("ownerNotice.sendError"),
            )
        }
    }
}

@Composable
private fun ReasonRow(
    objection: OwnerObjection,
    selected: Boolean,
    onSelect: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect)
                .heightIn(min = 56.dp)
                .padding(horizontal = 16.dp, vertical = 14.dp)
                .testTag("ownerNotice.reason.${objection.reason}"),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(objection.label, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
        Box(
            modifier =
                Modifier
                    .size(22.dp)
                    .clip(CircleShape)
                    .border(
                        if (selected) 7.dp else 2.dp,
                        if (selected) PantopusColors.primary600 else PantopusColors.appBorderStrong,
                        CircleShape,
                    ),
        )
    }
}

@Composable
private fun WordsPage(
    words: String,
    tag: String,
    onClose: () -> Unit,
) {
    FastCheckPage(
        TITLE,
        onClose,
        modifier = Modifier.testTag(tag),
        footer = { PrimaryButton(title = "Done", onClick = onClose, modifier = Modifier.fillMaxWidth().testTag("ownerNotice.done")) },
    ) {
        FastCheckHeadline(words)
    }
}

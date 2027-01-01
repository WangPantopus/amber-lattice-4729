package app.pantopus.android.ui.screens.homes.residencyreview

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import app.pantopus.android.data.homes.HomeResidencyCurrentReview
import app.pantopus.android.data.homes.HomeResidencyDecision
import app.pantopus.android.data.homes.HomeResidencyReviewRole
import app.pantopus.android.ui.components.PrimaryButton

@Composable
internal fun HomeResidencyReviewInputs(
    state: HomeResidencyReviewUiState,
    viewModel: HomeResidencyReviewViewModel,
) {
    val focus = LocalFocusManager.current
    val them = firstName(state.claimant) ?: "them"
    val letsIn = state.action == HomeResidencyDecision.Approve
    if (letsIn) {
        Text("Let $them in as", style = MaterialTheme.typography.titleMedium)
        ReviewChoice(
            "Role",
            state.role.title,
            "homeResidencyReview.role",
            state.canEdit,
            HomeResidencyReviewRole.entries.map { it.title to { viewModel.changeRole(it) } },
        )
        Text(
            "It doesn’t make them an owner. You can change the role or remove them later.",
            style = MaterialTheme.typography.bodySmall,
        )
    } else {
        Text(afterNo(state.review, firstName(state.claimant)), style = MaterialTheme.typography.bodySmall)
        OutlinedTextField(
            value = state.reason,
            onValueChange = viewModel::changeReason,
            enabled = state.canEdit,
            label = { Text("Why not? (optional)") },
            minLines = 3,
            modifier = Modifier.fillMaxWidth().testTag("homeResidencyReview.reason"),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
        )
        Text("${state.reason.length}/2000", style = MaterialTheme.typography.bodySmall)
    }
    PrimaryButton(
        title = if (letsIn) "Let $them in" else "Say no",
        onClick = {
            focus.clearFocus()
            viewModel.submit()
        },
        isEnabled = state.canSubmit,
        modifier = Modifier.fillMaxWidth().testTag("homeResidencyReview.submit"),
    )
    TextButton(
        onClick = { viewModel.changeAction(if (letsIn) HomeResidencyDecision.Reject else HomeResidencyDecision.Approve) },
        enabled = state.canEdit,
        modifier = Modifier.fillMaxWidth().testTag("homeResidencyReview.action"),
    ) { Text(if (letsIn) "Say no instead" else "Let $them in instead") }
}

/** What a no does to this person, before it is said. */
private fun afterNo(
    review: HomeResidencyCurrentReview?,
    name: String?,
): String =
    when {
        review?.onProbation == true ->
            "Saying no also ends their probation, and they can’t ask again. If they prove the address by mail, Pantopus reviews it."
        review?.provedByMail == true ->
            "They proved this address by mail, so Pantopus then reviews their proof and decides. They have no access until then."
        review?.isMember == true -> "This declines the request. It doesn’t change the access they have now."
        else -> "${name ?: "They"} still won’t see anything in this home."
    }

@Composable
private fun ReviewChoice(
    label: String,
    selected: String,
    tag: String,
    enabled: Boolean,
    choices: List<Pair<String, () -> Unit>>,
) {
    var expanded by remember { mutableStateOf(false) }
    Column {
        TextButton(onClick = { expanded = true }, enabled = enabled, modifier = Modifier.testTag(tag)) { Text("$label: $selected") }
        DropdownMenu(expanded = expanded && enabled, onDismissRequest = { expanded = false }) {
            choices.forEach { (title, action) ->
                DropdownMenuItem(text = { Text(title) }, onClick = {
                    action()
                    expanded = false
                })
            }
        }
    }
}

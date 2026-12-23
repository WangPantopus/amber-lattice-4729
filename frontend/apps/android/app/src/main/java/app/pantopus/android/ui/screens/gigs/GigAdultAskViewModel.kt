package app.pantopus.android.ui.screens.gigs

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.gigs.GigAdultAsk
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

@HiltViewModel
class GigAdultAskViewModel
    @Inject
    constructor(
        private val ask: GigAdultAsk,
    ) : ViewModel() {
        val question = ask.question

        fun answer(adult: Boolean) = ask.answer(adult)
    }

/** "Are you 18 or older?" over whatever is on screen, while a task's post, bid or acceptance waits for it. */
@Composable
fun GigAdultAskHost(viewModel: GigAdultAskViewModel = hiltViewModel()) {
    val question by viewModel.question.collectAsStateWithLifecycle()
    val asked = question ?: return
    AlertDialog(
        onDismissRequest = { viewModel.answer(false) },
        title = { Text("Are you 18 or older?") },
        text = { Text(asked.message) },
        confirmButton = {
            TextButton(onClick = { viewModel.answer(true) }, modifier = Modifier.testTag("gigAdultAsk.yes")) { Text("I'm 18 or older") }
        },
        dismissButton = {
            TextButton(onClick = { viewModel.answer(false) }, modifier = Modifier.testTag("gigAdultAsk.no")) { Text("Not now") }
        },
        modifier = Modifier.testTag("gigAdultAsk"),
    )
}

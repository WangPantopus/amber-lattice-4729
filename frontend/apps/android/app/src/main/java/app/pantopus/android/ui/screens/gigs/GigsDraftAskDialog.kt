package app.pantopus.android.ui.screens.gigs

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag

/** Before a draft goes out again that may be a task already. "My tasks" shows whether it is there. */
@Composable
internal fun GigsDraftAskDialog(
    onPost: () -> Unit,
    onClose: () -> Unit,
    onOpenMyTasks: (() -> Unit)?,
) {
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("This task may already be posted") },
        text = { Text("It was sent before, and no answer came back. If you post it again, it may be there twice.") },
        confirmButton = {
            TextButton(onClick = onPost, modifier = Modifier.testTag("gigsFeed.draftAsk.post")) { Text("Post again") }
        },
        dismissButton = {
            onOpenMyTasks?.let { open ->
                TextButton(
                    onClick = {
                        onClose()
                        open()
                    },
                    modifier = Modifier.testTag("gigsFeed.draftAsk.myTasks"),
                ) { Text("Check My tasks") }
            }
            TextButton(onClick = onClose, modifier = Modifier.testTag("gigsFeed.draftAsk.notNow")) { Text("Not now") }
        },
        modifier = Modifier.testTag("gigsFeed.draftAsk"),
    )
}

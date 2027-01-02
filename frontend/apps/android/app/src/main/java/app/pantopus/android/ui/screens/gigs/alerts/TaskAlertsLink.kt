package app.pantopus.android.ui.screens.gigs.alerts

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import app.pantopus.android.ui.screens.root.openOnce

/** From the tasks to "Task alerts", and what was saved there. */
class TaskAlertsLink(
    val onOpen: () -> Unit,
    val said: TaskAlertSaid?,
    val onRead: () -> Unit,
)

/** Registers "Task alerts". Call inside the root `NavHost`. */
internal fun NavGraphBuilder.taskAlertsRoute(nav: NavHostController) {
    composable(ROUTE) {
        TaskAlertsScreen(
            onClose = { said ->
                said?.let { nav.previousBackStackEntry?.savedStateHandle?.set(SAID, arrayListOf(it.text, it.isError)) }
                nav.popBackStack()
            },
        )
    }
}

/** The link for the tasks on [page]. */
@Composable
internal fun rememberTaskAlertsLink(
    nav: NavHostController,
    page: NavBackStackEntry,
): TaskAlertsLink {
    val kept by page.savedStateHandle.getStateFlow<ArrayList<Any>?>(SAID, null).collectAsStateWithLifecycle()
    return TaskAlertsLink(
        onOpen = { nav.openOnce(ROUTE) },
        said = kept?.let { (text, isError) -> TaskAlertSaid(text as String, isError as Boolean) },
        onRead = { page.savedStateHandle[SAID] = null },
    )
}

private const val ROUTE = "task-alerts"
private const val SAID = "taskAlertSaid"

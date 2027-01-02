package app.pantopus.android.ui.screens.crewday.crew

import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.core.net.toUri
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.crewday.CrewCalendarDto
import app.pantopus.android.data.api.models.crewday.CrewCalendarsDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.loaded

/** The web callback finishes the connection in the browser. Only a new read tells us what was connected. */
@Composable
internal fun CrewCalendarsScreen(
    onBack: () -> Unit,
    viewModel: CrewCalendarsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    CrewDayRefreshing(SLOW_REFRESH_MS) { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(viewModel) { viewModel.done.collect { it.notice?.let(toast::success) } }
    CalendarBrowser(viewModel)
    CrewDayPage("Calendars", onBack, state, viewModel::load, "crewDay.calendars", toast, crew = true) { page ->
        CrewDayColumn {
            if (!page.on) {
                CrewDayCard { CrewDayQuiet("Calendars aren't available here.") }
                return@CrewDayColumn
            }
            CrewDayProblem(problem)
            CrewDayCard(title = "Connect a calendar") {
                CrewDayQuiet(page.privacyText)
                ConnectCalendar(page, busy == null, viewModel::connect)
            }
            page.calendars.filter { it.mine || page.canEdit }.forEach { one ->
                ConnectedCalendar(one, page.mayReconnect(one), busy == null, viewModel)
            }
        }
    }
}

@Composable
private fun CalendarBrowser(viewModel: CrewCalendarsViewModel) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(viewModel, lifecycle) {
        viewModel.browser.collect { link ->
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return@collect
            runCatching {
                val uri = link.toUri()
                val local = BuildConfig.DEBUG && uri.scheme == "http" && uri.host in setOf("localhost", "127.0.0.1", "10.0.2.2")
                require(uri.userInfo == null && !uri.host.isNullOrBlank() && (uri.scheme == "https" || local))
                CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, uri)
            }.onFailure { viewModel.browserUnavailable() }
        }
    }
}

@Composable
private fun ConnectCalendar(
    page: CrewCalendarsDto,
    enabled: Boolean,
    onConnect: (String, String?) -> Unit,
) {
    var team by remember(page.mayConnect) { mutableStateOf<String?>(null) }
    val teams = page.mayConnect.teams.takeIf { page.canEdit }.orEmpty()
    if (page.mayConnect.myself && teams.isNotEmpty()) {
        CrewDayChoice(team == null, { team = null }, "My calendar", enabled = enabled)
    }
    teams.forEach { option ->
        CrewDayChoice(team == option.id, { team = option.id }, option.name, enabled = enabled)
    }
    page.providers.forEach { provider ->
        if (page.mayStart(provider.key)) {
            CrewDayButton(
                provider.text,
                { onConnect(provider.key, team) },
                Modifier.testTag("crewDay.calendar.connect"),
                enabled = enabled && (team != null || page.mayConnect.myself),
            )
        } else {
            CrewDayQuiet(provider.text)
        }
    }
}

@Composable
private fun ConnectedCalendar(
    one: CrewCalendarDto,
    reconnect: Boolean,
    enabled: Boolean,
    viewModel: CrewCalendarsViewModel,
) {
    var removing by remember(one.id) { mutableStateOf(false) }
    val title = "${one.label} for ${one.target.name}"
    CrewDayCard(title = title) {
        CrewDayQuiet(one.title)
        CrewDayQuiet(one.text)
        one.readText?.let { CrewDayQuiet(it) }
        if (one.state == "stale" && one.can.refresh) {
            CrewDayButton("Try again", { viewModel.retry(one) }, enabled = enabled)
        }
        if (reconnect) {
            CrewDayButton("Connect again", { viewModel.reconnect(one) }, enabled = enabled)
        }
        if (one.can.disconnect) {
            CrewDayButton("Disconnect", { removing = true }, style = CrewDayButtonStyle.Quiet, enabled = enabled)
        }
    }
    if (removing) {
        AlertDialog(
            onDismissRequest = { removing = false },
            title = { Text("Disconnect $title?") },
            text = { Text("Pantopus will forget the busy times from this calendar. Reserved visits stay as they are.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        removing = false
                        viewModel.disconnect(one)
                    },
                    enabled = enabled,
                ) { Text("Disconnect") }
            },
            dismissButton = { TextButton(onClick = { removing = false }) { Text("Cancel") } },
        )
    }
}

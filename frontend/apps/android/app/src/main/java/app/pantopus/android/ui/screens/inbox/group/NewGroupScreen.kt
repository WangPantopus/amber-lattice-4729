@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.inbox.group

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** Starting a group chat: its name and who is in it. [onStarted] opens the group in this page's place. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NewGroupScreen(
    onCancel: () -> Unit,
    onStarted: (roomId: String, name: String) -> Unit,
    onInvite: () -> Unit,
    viewModel: NewGroupViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(state.started) {
        state.started?.let {
            viewModel.consumeStarted()
            onStarted(it.roomId, it.name)
        }
    }
    // The tab bar below this page already covers the bottom of the screen, and part of what the keyboard takes.
    val density = LocalDensity.current
    val window = LocalView.current.rootView
    var below by remember { mutableStateOf(0.dp) }
    var searching by remember { mutableStateOf(false) }
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .onGloballyPositioned { at ->
                    below = with(density) { (window.height - at.boundsInWindow().bottom).coerceAtLeast(0f).toDp() }
                }
                .consumeWindowInsets(PaddingValues(bottom = below))
                .background(PantopusColors.appSurface)
                .imePadding()
                .testTag("newGroup"),
    ) {
        GroupTopBar(title = "New group", action = "Cancel", onAction = onCancel)
        // With nobody to add there is nothing to name or start.
        val nobody = (state.people as? GroupPeopleState.Loaded)?.people?.isEmpty() == true
        if (!nobody) {
            PantopusTextField(
                label = "Group name",
                value = state.name,
                onValueChange = viewModel::rename,
                placeholder = "Block party, Book club…",
                enabled = !state.starting,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                fieldTestTag = "groupName",
                modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s4),
            )
        }
        GroupPeoplePicker(
            state = state.people,
            chosen = state.chosen,
            search = state.search,
            room = ((state.people as? GroupPeopleState.Loaded)?.limit ?: 1) - 1,
            enabled = !state.starting,
            onSearch = viewModel::search,
            onToggle = viewModel::toggle,
            onRetry = viewModel::load,
            modifier = Modifier.weight(1f),
            onInvite = onInvite,
            onSearching = { searching = it },
        )
        // While searching, the names have the room.
        if (nobody || (searching && WindowInsets.isImeVisible)) return@Column
        GroupFooter(
            error = state.error,
            title =
                when {
                    state.chosen.isEmpty() -> "Choose who's in it"
                    state.name.isBlank() -> "Give it a name"
                    else -> "Start group with ${named(state.chosen.map { it.name })}"
                },
            enabled = state.ready,
            loading = state.starting,
            onClick = viewModel::start,
            testTag = "groupStart",
        )
    }
}

/** "Priya", or "3 people". */
internal fun named(names: List<String>): String = names.singleOrNull() ?: peopleCount(names.size)

/** A title with one way out on its left, as New message has. */
@Composable
internal fun GroupTopBar(
    title: String,
    action: String,
    onAction: () -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().height(52.dp).background(PantopusColors.appSurface)) {
        Text(
            text = action,
            fontSize = 15.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.primary600,
            modifier =
                Modifier
                    .align(Alignment.CenterStart)
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button, onClick = onAction)
                    .padding(horizontal = Spacing.s4)
                    .wrapContentHeight()
                    .testTag("groupBack"),
        )
        Text(
            text = title,
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.align(Alignment.Center).semantics { heading() },
        )
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder).align(Alignment.BottomCenter))
    }
}

/** The page's one button, with what went wrong or [note] above it. */
@Composable
internal fun GroupFooter(
    title: String,
    enabled: Boolean,
    loading: Boolean,
    onClick: () -> Unit,
    testTag: String,
    error: String? = null,
    note: String? = null,
) {
    Column(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).navigationBarsPadding()) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        (error ?: note)?.let {
            Text(
                text = it,
                fontSize = 13.sp,
                color = if (error != null) PantopusColors.error else PantopusColors.appTextSecondary,
                modifier =
                    Modifier
                        .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)
                        .semantics { if (error != null) liveRegion = LiveRegionMode.Assertive },
            )
        }
        PrimaryButton(
            title = title,
            onClick = onClick,
            isLoading = loading,
            isEnabled = enabled,
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s3).testTag(testTag),
        )
    }
}

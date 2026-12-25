package app.pantopus.android.ui.screens.autopilot.ideas

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.rememberTyped
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.place.today.hasLocationPermission
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

private const val LEAST_TYPED = 2

/** Asks the phone for the location, only from a tap; once it is allowed, one reading is taken for this answer. */
@Composable
internal fun rememberLocate(ideas: IdeasViewModel): () -> Unit {
    val context = LocalContext.current
    val question =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) ideas.locate() else ideas.locationRefused()
        }
    return remember(context, ideas, question) {
        {
            if (hasLocationPermission(context)) {
                ideas.locate()
            } else {
                question.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }
        }
    }
}

/** "Where are you?" or "Which Springfield?", over whatever is on the screen. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlaceQuestionSheet(
    ideas: IdeasViewModel,
    state: IdeasState,
    onLocate: () -> Unit,
    onStartPlan: (() -> Unit)?,
    onClose: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules().testTag("firstVisit.where"),
    ) {
        PlaceQuestion(
            ideas,
            state,
            onLocate,
            onStartPlan,
            Modifier
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .imePadding()
                .padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
        )
    }
}

/**
 * The server's question, in its words. [kept]: in Ask Pantopus the question itself stays in the conversation, so nothing
 * there says it is forgotten (contract, section 5).
 */
@Composable
internal fun PlaceQuestion(
    ideas: IdeasViewModel,
    state: IdeasState,
    onLocate: () -> Unit,
    /** Needs no place, so it is offered once they said no to the location and there is no town to type. */
    onStartPlan: (() -> Unit)?,
    modifier: Modifier = Modifier,
    kept: Boolean = false,
) {
    val question = state.question ?: return
    Column(
        modifier = modifier.fillMaxWidth().testTag("ideas.question"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp).semantics { liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                question.message?.title ?: "Where are you?",
                fontSize = 22.sp,
                lineHeight = 28.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.4).sp,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            question.message?.line?.let { Text(it, fontSize = 16.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary) }
        }
        when {
            state.busy && state.slow -> IdeaLooking(ideas::stop)
            state.trouble != null && !state.busy -> IdeaTroubleLine(state.trouble, Modifier.fillMaxWidth())
        }
        if (question.state == "which") {
            WhichTown(ideas, state, question)
        } else {
            WhereWays(ideas, state, onLocate, onStartPlan)
        }
        question.message?.note?.takeUnless { kept }?.let {
            Text(
                it,
                fontSize = 14.sp,
                lineHeight = 19.sp,
                color = PantopusColors.appTextSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 8.dp),
            )
        }
    }
}

/** "Use my location", and a town or ZIP code where the answer can do with one. */
@Composable
private fun WhereWays(
    ideas: IdeasViewModel,
    state: IdeasState,
    onLocate: () -> Unit,
    onStartPlan: (() -> Unit)?,
) {
    val actions = state.question?.actions.orEmpty()
    val type = actions.firstOrNull { it.kind == "type_place" }?.label
    if (state.denied) {
        Text(
            if (type == null) IdeaWords.DENIED_FRIENDS else IdeaWords.DENIED,
            fontSize = 15.sp,
            lineHeight = 21.sp,
            color = PantopusColors.appText,
            modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("ideas.denied"),
        )
    }
    if (state.denied && !locationAllowed()) {
        // The phone may not ask again, so another tap on "Use my location" could do nothing.
        val context = LocalContext.current
        CareButton(
            "Open Settings",
            { context.openAppSettings() },
            Modifier.fillMaxWidth().testTag("firstVisit.where.openSettings"),
            kind = CareButtonKind.Filled,
            icon = PantopusIcon.Settings,
        )
    } else {
        CareButton(
            if (state.locating) "Finding you…" else actions.firstOrNull { it.kind == "use_location" }?.label ?: "Use my location",
            onLocate,
            Modifier.fillMaxWidth().testTag("firstVisit.where.useLocation"),
            kind = CareButtonKind.Filled,
            enabled = !state.busy,
            busy = state.locating,
            icon = PantopusIcon.Navigation,
        )
    }
    if (type == null) {
        if (state.denied && onStartPlan != null) {
            CareButton(
                "Start a plan",
                onStartPlan,
                Modifier.fillMaxWidth().testTag("firstVisit.where.startPlan"),
                kind = CareButtonKind.Outlined,
            )
        }
        return
    }
    val words = state.typed ?: "".takeIf { state.denied }
    if (words == null) {
        CareButton(
            type,
            { ideas.typing("") },
            Modifier.fillMaxWidth().testTag("firstVisit.where.typePlace"),
            kind = CareButtonKind.Outlined,
            enabled = !state.busy,
        )
    } else {
        TownField(
            words,
            busy = state.busy,
            takesKeyboard = state.typed != null,
            onChange = ideas::typing,
            onGo = ideas::lookInTyped,
        )
    }
}

/** Several towns have that name; when theirs isn't among them, what to do is under the list. */
@Composable
private fun WhichTown(
    ideas: IdeasViewModel,
    state: IdeasState,
    question: IdeaAnswerDto,
) {
    var typesAgain by rememberSaveable(question.places.map { it.id }.toString()) { mutableStateOf(false) }
    CareRows(question.places, startsAtWords = false) { town ->
        CareRow(null, CareTone.Muted, town.label, null, { if (!state.busy) ideas.picked(town.id) }, Modifier.testTag("ideas.town"))
    }
    question.placesLine?.let {
        Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.fillMaxWidth())
    }
    val type = question.actions.firstOrNull { it.kind == "type_place" }?.label ?: return
    if (typesAgain) {
        // What was typed is still there: the state goes behind it.
        TownField(state.typed.orEmpty(), busy = state.busy, takesKeyboard = true, onChange = ideas::typing, onGo = ideas::lookInTyped)
    } else {
        CareButton(
            type,
            { typesAgain = true },
            Modifier.fillMaxWidth().testTag("ideas.town.typeAgain"),
            kind = CareButtonKind.Outlined,
            enabled = !state.busy,
        )
    }
}

/** Read again when the person comes back from the phone's settings. */
@Composable
private fun locationAllowed(): Boolean {
    val context = LocalContext.current
    var allowed by remember { mutableStateOf(hasLocationPermission(context)) }
    LifecycleResumeEffect(Unit) {
        allowed = hasLocationPermission(context)
        onPauseOrDispose {}
    }
    return allowed
}

private fun Context.openAppSettings() {
    runCatching { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) }
}

@Composable
private fun TownField(
    words: String,
    busy: Boolean,
    takesKeyboard: Boolean,
    onChange: (String) -> Unit,
    onGo: () -> Unit,
) {
    val ready = words.trim().length >= LEAST_TYPED && !busy
    val focus = remember { FocusRequester() }
    // After "Springfield", kept from before, so that the state can be typed at once.
    val (typed, onType) = rememberTyped(words, cursorAtEnd = true, onChange)
    // The person asked to type: the keyboard comes up with the field.
    LaunchedEffect(Unit) { if (takesKeyboard) runCatching { focus.requestFocus() } }
    OutlinedTextField(
        value = typed,
        onValueChange = onType,
        singleLine = true,
        label = { Text(IdeaWords.FIELD) },
        keyboardOptions =
            KeyboardOptions(
                capitalization = KeyboardCapitalization.Words,
                autoCorrectEnabled = false,
                imeAction = ImeAction.Search,
            ),
        keyboardActions = KeyboardActions(onSearch = { if (ready) onGo() }),
        modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("ideas.town.field"),
    )
    CareButton(
        "Find something",
        onGo,
        Modifier.fillMaxWidth().testTag("ideas.town.go"),
        kind = CareButtonKind.Outlined,
        enabled = ready,
        busy = busy,
    )
}

/** It takes more than a moment: what it is doing, and the way to end it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun LookingSheet(
    title: String,
    onStop: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onStop,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag("ideas.lookingSheet"),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                title,
                fontSize = 22.sp,
                lineHeight = 28.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            IdeaLooking(onStop)
        }
    }
}

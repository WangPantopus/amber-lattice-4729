package app.pantopus.android.ui.screens.autopilot.ideas

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.ideas.IdeaActionDto
import app.pantopus.android.data.api.models.ideas.IdeaDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.AskLooking
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.IdeaUi
import app.pantopus.android.ui.screens.autopilot.KnownFacts
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import kotlinx.coroutines.delay
import java.time.LocalTime

/** The words the app holds itself (11-finding-things-contract.md, sections 4.4, 8 and 9). Every other word is the server's. */
internal object IdeaWords {
    const val LOOKING = "Looking nearby…"
    const val ANOTHER = "Another idea"
    const val ELSEWHERE = "Use another place"
    const val CHANGE_PLACE = "Change"
    const val TRY_AGAIN = "Try again"
    const val NOT_TODAY = "Not today"
    const val FIELD = "Town or ZIP code"
    const val DENIED = "We can't see where you are. Type a town or ZIP code instead."
    const val DENIED_FRIENDS = "We can't see where you are, so we can't look for plans near you."
    const val UNAVAILABLE = "We couldn't look just now"
    const val UNAVAILABLE_LINE = "It may be your connection, or it may be us."
    const val LIMITED = "That's a lot of ideas for now. Try again in a little while."
    const val ANOTHER_ORDER = "Show me something else"
    const val OFFLINE_ORDER = "You're offline, so you can't order right now."
    const val ORDER_PASSED = "The price and times may have changed"
    const val ORDER_PASSED_LINE = "We can look again."
    const val LOOK_AGAIN = "Look again"
    const val PASSED = "This idea has passed"
    const val PASSED_LINE = "It may have closed or started by now."
    const val OFFLINE = "You're offline"
    const val OFFLINE_LINE = "We can't look for something nearby right now."

    /** "Lunch nearby", by the hour here (section 6). */
    fun eat(now: LocalTime): String =
        when {
            now >= BREAKFAST && now < LUNCH -> "Breakfast nearby"
            now >= LUNCH && now < AFTERNOON -> "Lunch nearby"
            now >= DINNER && now < LATE -> "Dinner nearby"
            else -> "Something to eat nearby"
        }

    private val BREAKFAST = LocalTime.of(5, 0)
    private val LUNCH = LocalTime.of(10, 30)
    private val AFTERNOON = LocalTime.of(15, 0)
    private val DINNER = LocalTime.of(17, 0)
    private val LATE = LocalTime.of(21, 30)
}

private val NEAR_LINE_SPARE = 26.dp

/** "Near Camas, WA · Change": where the answer is for, and the way to another place, in one line. */
@Composable
internal fun NearLine(
    label: String?,
    enabled: Boolean,
    onChange: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (label == null) return
    // The button keeps its room for a finger; the line itself takes no more room on the page than its words.
    val slim =
        Modifier.layout { measurable, constraints ->
            val line = measurable.measure(constraints)
            val spare = (NEAR_LINE_SPARE.roundToPx()).coerceAtMost(line.height / 2)
            layout(line.width, line.height - spare) { line.place(0, -spare / 2) }
        }
    Row(modifier = modifier.then(slim), verticalAlignment = Alignment.CenterVertically) {
        Text(
            "$label ·",
            fontSize = 14.sp,
            lineHeight = 19.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f, fill = false),
        )
        CareTextAction(IdeaWords.CHANGE_PLACE, onChange, Modifier.testTag("ideas.elsewhere"), enabled = enabled)
    }
}

/** Why there is no answer, in a title and a line. */
internal val IdeaTrouble.words: Pair<String, String?>
    get() =
        when (this) {
            IdeaTrouble.Offline -> IdeaWords.OFFLINE to IdeaWords.OFFLINE_LINE
            IdeaTrouble.Unavailable -> IdeaWords.UNAVAILABLE to IdeaWords.UNAVAILABLE_LINE
            is IdeaTrouble.Limited -> IdeaWords.LIMITED to null
        }

/** What a kind of thing looks like; one this build doesn't know gets the pin. */
internal fun ideaLook(look: String?): Pair<PantopusIcon, CareTone> =
    when (look) {
        "food" -> PantopusIcon.Utensils to CareTone.Amber
        "coffee" -> PantopusIcon.Coffee to CareTone.Amber
        "park" -> PantopusIcon.Trees to CareTone.Home
        "trail" -> PantopusIcon.Footprints to CareTone.Home
        "library" -> PantopusIcon.BookOpen to CareTone.Sky
        "event" -> PantopusIcon.CalendarDays to CareTone.Sky
        "people" -> PantopusIcon.Users to CareTone.Sky
        "home" -> PantopusIcon.Home to CareTone.Home
        else -> PantopusIcon.MapPin to CareTone.Sky
    }

/** What a button of an idea does, for the screen it is on. A kind the screen has no way for is left out. */
internal class IdeaWays(
    private val context: Context,
    private val onOpenLink: (String) -> Unit,
    private val onStartPlan: (() -> Unit)? = null,
    private val onAsk: ((String?) -> Unit)? = null,
    private val onChange: (() -> Unit)? = null,
    private val onAgain: (() -> Unit)? = null,
    private val onLocate: (() -> Unit)? = null,
    private val onType: (() -> Unit)? = null,
) {
    fun way(action: IdeaActionDto): (() -> Unit)? =
        when (action.kind) {
            "directions" -> destination(action)?.let { to -> { context.openMaps(to) } }
            // The shop's own page, with the bag filled: nothing is ordered before the person's own tap in it.
            "open", "checkout", "choose", "order_from" ->
                action.link?.takeIf(DeepLinkRouter::canRoute)?.let { link -> { onOpenLink(link) } }
            "web" -> webPage(action.url)?.let { page -> { context.view(page) } }
            "start_plan" -> onStartPlan
            "ask" -> onAsk?.let { ask -> { ask(action.text) } }
            "change" -> onChange
            "try_again" -> onAgain
            "use_location" -> onLocate
            "type_place" -> onType
            else -> null
        }

    fun buttons(actions: List<IdeaActionDto>): List<IdeaButton> =
        actions.mapNotNull {
                action ->
            way(action)?.let { IdeaButton(DecisionButton(action.label, action.kind), action.style == "filled", it) }
        }

    fun known(idea: IdeaDto): KnownFacts =
        KnownFacts(
            facts = idea.facts,
            source = idea.source?.line,
            credit = idea.source?.credit,
            onSource = webPage(idea.source?.url)?.let { page -> { context.view(page) } },
        )

    fun opens(idea: IdeaDto): (() -> Unit)? = idea.link?.takeIf(DeepLinkRouter::canRoute)?.let { link -> { onOpenLink(link) } }

    /** One idea as the card draws it: its first button, and [second] beside it. */
    fun card(
        idea: IdeaDto,
        second: DecisionButton?,
    ): IdeaUi {
        val (icon, tone) = ideaLook(idea.look)
        return IdeaUi(
            icon = icon,
            tone = tone,
            title = idea.title,
            lines = listOfNotNull(idea.line),
            primary = buttons(idea.actions).firstOrNull()?.button,
            second = second,
            known = known(idea),
            onOpen = opens(idea),
        )
    }
}

internal data class IdeaButton(
    val button: DecisionButton,
    val filled: Boolean,
    val onClick: () -> Unit,
)

/** The place itself, never where the person is: the phone's own maps app works the way there out. */
private class Destination(
    val app: Uri,
    val web: Uri,
)

private fun destination(action: IdeaActionDto): Destination? {
    val point = if (action.latitude != null && action.longitude != null) "${action.latitude},${action.longitude}" else null
    val words = listOfNotNull(action.name, action.address).joinToString(", ")
    if (point == null && words.isBlank()) return null
    val pin = if (point == null) Uri.encode(words) else "$point(${Uri.encode(action.name.orEmpty())})"
    return Destination(
        Uri.parse("geo:0,0?q=$pin"),
        Uri.parse("https://www.google.com/maps/dir/?api=1&destination=" + Uri.encode(point ?: words)),
    )
}

private fun Context.openMaps(to: Destination) {
    if (!view(to.app)) view(to.web)
}

private fun webPage(url: String?): Uri? = url?.let(Uri::parse)?.takeIf { it.scheme == "https" || it.scheme == "http" }

private fun Context.view(uri: Uri): Boolean =
    try {
        startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

@Composable
internal fun rememberIdeaWays(
    ideas: IdeasViewModel,
    onOpenLink: (String) -> Unit,
    onStartPlan: (() -> Unit)? = null,
    onAsk: ((String?) -> Unit)? = null,
    onChange: (() -> Unit)? = null,
    onLocate: (() -> Unit)? = null,
): IdeaWays {
    val context = LocalContext.current
    return remember(context, ideas, onOpenLink, onStartPlan, onAsk, onChange, onLocate) {
        IdeaWays(context, onOpenLink, onStartPlan, onAsk, onChange, ideas::again, onLocate, ideas::askWhere)
    }
}

/** For an idea the screen already has: only what opens something. */
@Composable
internal fun rememberPlainWays(routes: IdeaRoutes): IdeaWays {
    val context = LocalContext.current
    return remember(context, routes) { IdeaWays(context, routes.onOpenLink) }
}

/** "Looking nearby…", with the way to end it. */
@Composable
internal fun IdeaLooking(
    onStop: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        AskLooking(IdeaWords.LOOKING, Modifier.weight(1f))
        CareTextAction("Stop", onStop, Modifier.testTag("ideas.stop"))
    }
}

/** The last try got no answer, said beside what is still on the screen. */
@Composable
internal fun IdeaTroubleLine(
    trouble: IdeaTrouble,
    modifier: Modifier = Modifier,
) {
    val (title, line) = trouble.words
    Text(
        if (line == null) title else "$title. $line",
        fontSize = 15.sp,
        lineHeight = 21.sp,
        color = PantopusColors.appText,
        modifier = modifier.padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite }.testTag("ideas.trouble"),
    )
}

/** What stands between an idea and its buttons while the next one is looked for, or when it didn't come. */
internal fun IdeasState.status(onStop: () -> Unit): (@Composable () -> Unit)? =
    when {
        question != null -> null
        busy && slow -> ({ IdeaLooking(onStop) })
        // Offline is said over the page, with the time the idea is from.
        trouble != null && trouble != IdeaTrouble.Offline && !busy -> ({ IdeaTroubleLine(trouble) })
        else -> null
    }

/** A wait stands still while the phone sleeps, so it looks at the time in between. */
private const val WAIT_STEP_MS = 5_000L

/** False until [until] (ms): asked before, it would only be refused again. */
@Composable
internal fun hasCome(until: Long): Boolean {
    var now by remember(until) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(until) {
        while (now < until) {
            delay((until - now + 1).coerceAtMost(WAIT_STEP_MS))
            now = System.currentTimeMillis()
        }
    }
    return now >= until
}

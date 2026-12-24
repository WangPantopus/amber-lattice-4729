package app.pantopus.android.gallery

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.RegularOrderNotice
import app.pantopus.android.ui.screens.autopilot.RegularOrderNoticeUi
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTheme

/**
 * The drawn screens that have no server yet, with made-up content (debug builds only: this source set isn't in a release).
 * Nothing in the app opens it. From a computer:
 *
 * `adb shell am start -n com.pantopus.app.debug/app.pantopus.android.gallery.DrawnScreensActivity --es at idea/buy --ef text 1.0`
 */
class DrawnScreensActivity : ComponentActivity() {
    /** A screen asked for from outside, while the gallery is open too. */
    private var asked by mutableStateOf<Pair<String, Float?>?>(null)

    /** The gallery's own text size, set on the whole activity: a sheet opens a window of its own and reads it from there. */
    override fun attachBaseContext(base: Context) {
        val scale = textScale ?: return super.attachBaseContext(base)
        super.attachBaseContext(base.createConfigurationContext(Configuration(base.resources.configuration).apply { fontScale = scale }))
    }

    private fun useText(scale: Float?) {
        if (scale == textScale) return
        textScale = scale
        recreate()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) asked = intent.asked()
        setContent { PantopusTheme { Gallery(asked, textScale, ::useText, onTaken = { asked = null }) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        asked = intent.asked()
    }

    private fun Intent.asked(): Pair<String, Float?>? =
        getStringExtra(
            AT,
        )?.let { it to if (hasExtra(TEXT)) getFloatExtra(TEXT, 1f) else null }

    companion object {
        const val AT = "at"
        const val TEXT = "text"

        private var textScale: Float? = null

        /** The gallery at [at], for a notification's button. */
        fun open(
            context: Context,
            at: String,
        ): PendingIntent =
            PendingIntent.getActivity(
                context,
                at.hashCode(),
                Intent(context, DrawnScreensActivity::class.java).putExtra(AT, at).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
    }
}

/** Where the person is in the gallery: each screen over the one it was opened from, so Back goes the way they came. */
internal class GalleryPath(
    val stack: List<String>,
    private val set: (List<String>) -> Unit,
) {
    val at: String? get() = stack.lastOrNull()

    fun go(to: String) = set(stack + to)

    /** [to] in this screen's place: a sheet that moves on, or closes. */
    fun replace(to: String) = set(stack.dropLast(1) + to)

    fun back() = set(stack.dropLast(1))
}

private val PATH = listSaver<List<String>, String>(save = { it }, restore = { it })

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun Gallery(
    asked: Pair<String, Float?>?,
    scale: Float?,
    onScale: (Float?) -> Unit,
    onTaken: () -> Unit,
) {
    var stack by rememberSaveable(stateSaver = PATH) { mutableStateOf(emptyList()) }
    LaunchedEffect(asked) {
        asked?.let { (at, text) ->
            stack = listOf(at)
            onTaken()
            onScale(text)
        }
    }
    val path = GalleryPath(stack) { stack = it }
    BackHandler(enabled = stack.isNotEmpty()) { path.back() }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).semantics { testTagsAsResourceId = true }) {
        val at = path.at
        if (at == null) {
            GalleryList(scale, onScale) { screen ->
                path.go(screen.at)
                screen.textScale?.let(onScale)
            }
        } else {
            DrawnAt(at, path)
        }
    }
}

@Composable
private fun GalleryList(
    scale: Float?,
    onScale: (Float?) -> Unit,
    onOpen: (DrawnScreen) -> Unit,
) {
    val context = LocalContext.current
    Column(
        modifier = Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp).testTag("gallery.list"),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("Drawn screens", fontSize = 24.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            listOf("Phone's text" to null, "Normal" to 1f, "Larger" to LARGER, "Largest" to LARGEST).forEach { (label, value) ->
                CareTextAction(if (scale == value) "● $label" else label, { onScale(value) })
            }
        }
        DRAWN.groupBy { it.group }.forEach { (group, screens) ->
            Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                CareSectionTitle(group)
                CareRows(screens, startsAtWords = false) { screen ->
                    CareRow(null, CareTone.Muted, screen.caption, null, {
                        if (screen.at.startsWith("notice.")) postNotice(context, screen.at) else onOpen(screen)
                    })
                }
            }
        }
    }
}

private const val COFFEE_NOTICE = 7420

/** The lock screen's three, as real notifications: the second takes the first one's place. */
internal fun postNotice(
    context: Context,
    at: String,
) {
    val ui =
        when (at) {
            "notice.first" ->
                RegularOrderNoticeUi(
                    "We'll order your coffee at 7:30",
                    "Oat cortado, Mill Café, pickup 7:42. Skip by 7:25 if you don't want it.",
                    listOf(
                        "Skip today" to DrawnScreensActivity.open(context, "today.skipped"),
                        "Change" to DrawnScreensActivity.open(context, "today/change"),
                    ),
                )
            "notice.ready" -> RegularOrderNoticeUi("Your coffee is ready", "Mill Café. Your first meeting is at 9:00.")
            else -> RegularOrderNoticeUi("No coffee this morning", "Mill Café couldn't take your order. You weren't charged.")
        }
    RegularOrderNotice.post(context, COFFEE_NOTICE, ui, DrawnScreensActivity.open(context, "today"))
}

/** Kept clear of the system's bars, as every page of the app is. */
@Composable
internal fun Framed(content: @Composable () -> Unit) = Box(modifier = Modifier.fillMaxSize().systemBarsPadding()) { content() }

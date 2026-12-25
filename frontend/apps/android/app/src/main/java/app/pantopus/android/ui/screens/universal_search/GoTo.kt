@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.universal_search

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.universalsearch.GoToPlaceDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.ideas.AskWords
import app.pantopus.android.data.universalsearch.UniversalSearchRepository
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

// Search takes people to Pantopus's own screens: "my receipts", "when is garbage day?", "invite my wife". The server reads
// the words and answers only with what this person may open (`backend/services/goTo`); the screen opens over the search, so
// Back is the results. In the search across everything and in "Order, book & shop", as on the web and the iPhone.

/** The places found, and the words they answer: null while they are asked, so nothing says too early that there are none. */
data class GoToFound(
    val places: List<GoToPlaceDto> = emptyList(),
    val answered: String? = null,
)

/** Where a place opens. [opens]: whether this build has a way to it, so that a feature it was built without never shows. */
class GoToRoutes(
    val opens: (GoToPlaceDto) -> Boolean,
    val onOpen: (GoToPlaceDto) -> Unit,
    /** Pantopus AI, with the words waiting in its box. */
    val onAsk: () -> Unit,
)

@HiltViewModel
class GoToViewModel
    @Inject
    constructor(
        private val repo: UniversalSearchRepository,
        private val askWords: AskWords,
    ) : ViewModel() {
        private val _found = MutableStateFlow(GoToFound())
        val found: StateFlow<GoToFound> = _found.asStateFlow()
        private var asking: Job? = null

        /** The last places stay while the next letter's are on their way. */
        fun find(text: String) {
            val words = text.trim()
            if (words == _found.value.answered) return
            asking?.cancel()
            if (words.length < UniversalSearchViewModel.MIN_QUERY_LENGTH) {
                _found.value = GoToFound()
                return
            }
            _found.value = _found.value.copy(answered = null)
            asking =
                viewModelScope.launch {
                    delay(DEBOUNCE_MS)
                    // A server without it, or no connection: the search is whole without these.
                    _found.value =
                        when (val result = repo.goTo(words)) {
                            is NetworkResult.Success -> GoToFound(result.data.goTo, answered = words)
                            is NetworkResult.Failure -> GoToFound()
                        }
                }
        }

        fun handWords(words: String) = askWords.hand(words)

        private companion object {
            const val DEBOUNCE_MS = 200L
        }
    }

/** What [words] ask for that [routes] can open. */
@Composable
fun rememberGoTo(
    words: String,
    routes: GoToRoutes?,
    viewModel: GoToViewModel = hiltViewModel(),
): GoToFound {
    LaunchedEffect(words, routes != null) { if (routes != null) viewModel.find(words) }
    val found by viewModel.found.collectAsStateWithLifecycle()
    return if (routes == null) GoToFound() else found.copy(places = found.places.filter(routes.opens))
}

/** "Go to": a row for each, over whatever else the words find. */
@Composable
fun GoToRows(
    places: List<GoToPlaceDto>,
    onOpen: (GoToPlaceDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (places.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth().testTag("goTo"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            text = "Go to".uppercase(),
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextStrong,
            modifier = Modifier.semantics { heading() },
        )
        Column(modifier = Modifier.goToCard()) {
            places.forEachIndexed { index, place ->
                if (index > 0) {
                    HorizontalDivider(color = PantopusColors.appBorderSubtle, modifier = Modifier.padding(start = Spacing.s12 + Spacing.s3))
                }
                GoToRow(
                    icon = GO_TO_ICONS[place.icon] ?: PantopusIcon.ChevronRight,
                    title = place.title,
                    detail = place.detail,
                    tag = "goTo.${place.key}",
                    onTap = { onOpen(place) },
                )
            }
        }
    }
}

/** The last row of a search that asked for none of our screens: Pantopus AI, with the same words in its box, not sent. */
@Composable
fun SearchAsksPantopusRow(
    words: String,
    onAsk: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.goToCard()) {
        GoToRow(
            icon = PantopusIcon.Sparkles,
            title = "Ask Pantopus AI",
            detail = "“$words”",
            tag = "goTo.ask",
            onTap = onAsk,
            tint = PantopusColors.magic,
            fill = PantopusColors.magicBg,
        )
    }
}

@Composable
private fun GoToRow(
    icon: PantopusIcon,
    title: String,
    detail: String,
    tag: String,
    onTap: () -> Unit,
    tint: Color = PantopusColors.primary600,
    fill: Color = PantopusColors.primary50,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onTap)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(modifier = Modifier.size(36.dp).clip(CircleShape).background(fill), contentAlignment = Alignment.Center) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = tint)
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            if (detail.isNotEmpty()) {
                Text(
                    detail,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

/** The card around the rows, as the results' own. */
private fun Modifier.goToCard(): Modifier =
    fillMaxWidth()
        .clip(RoundedCornerShape(Radii.xl))
        .background(PantopusColors.appSurface)
        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))

private val GO_TO_ICONS: Map<String, PantopusIcon> =
    mapOf(
        "alert" to PantopusIcon.Siren,
        "bag" to PantopusIcon.ShoppingBag,
        "bell" to PantopusIcon.Bell,
        "bookmark" to PantopusIcon.Bookmark,
        "calendar" to PantopusIcon.CalendarDays,
        "camera" to PantopusIcon.Camera,
        "card" to PantopusIcon.CreditCard,
        "chart" to PantopusIcon.BarChart3,
        "chat" to PantopusIcon.MessageCircle,
        "check" to PantopusIcon.ListChecks,
        "civic" to PantopusIcon.Landmark,
        "file" to PantopusIcon.FileText,
        "gear" to PantopusIcon.Settings,
        "gift" to PantopusIcon.Gift,
        "hammer" to PantopusIcon.Hammer,
        "heart" to PantopusIcon.Heart,
        "help" to PantopusIcon.HelpCircle,
        "home" to PantopusIcon.Home,
        "key" to PantopusIcon.KeyRound,
        "lock" to PantopusIcon.Lock,
        "mail" to PantopusIcon.Mail,
        "pay" to PantopusIcon.HandCoins,
        "pen" to PantopusIcon.Pencil,
        "people" to PantopusIcon.Users,
        "person" to PantopusIcon.User,
        "pet" to PantopusIcon.PawPrint,
        "pin" to PantopusIcon.MapPin,
        "plans" to PantopusIcon.PartyPopper,
        "pulse" to PantopusIcon.Activity,
        "qr" to PantopusIcon.QrCode,
        "receipt" to PantopusIcon.ReceiptText,
        "shield" to PantopusIcon.ShieldCheck,
        "sparkles" to PantopusIcon.Sparkles,
        "star" to PantopusIcon.Star,
        "store" to PantopusIcon.Store,
        "tag" to PantopusIcon.Tag,
        "tax" to PantopusIcon.Scale,
        "today" to PantopusIcon.CloudSun,
        "trash" to PantopusIcon.Trash2,
        "wallet" to PantopusIcon.Wallet,
    )

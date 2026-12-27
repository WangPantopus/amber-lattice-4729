@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.feed.reinvented

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.search.PlaceWords
import app.pantopus.android.core.search.searchFailure
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.living.LivingAskAnswerCardDto
import app.pantopus.android.data.living.LivingAskCitationDto
import app.pantopus.android.data.living.LivingFollowedPlaceDto
import app.pantopus.android.data.living.LivingRepository
import app.pantopus.android.data.living.LivingSuggestBusinessDto
import app.pantopus.android.data.living.LivingSuggestPersonDto
import app.pantopus.android.data.living.LivingSuggestPlaceDto
import app.pantopus.android.data.living.LivingSuggestPlanDto
import app.pantopus.android.data.living.LivingSuggestPostDto
import app.pantopus.android.data.living.LivingSuggestResponse
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.screens.businessmap.metresBetween
import app.pantopus.android.ui.screens.businessmap.milesWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import javax.inject.Inject

/** A quick starter chip shown when the Pulse lens opens empty. */
internal data class PulseStarterPrompt(
    val id: String,
    val label: String,
    val query: String,
    val icon: PantopusIcon,
)

internal val PULSE_STARTER_PROMPTS =
    listOf(
        PulseStarterPrompt("whats-around", "What's around", "What's around", PantopusIcon.Sparkles),
        PulseStarterPrompt("this-weekend", "This weekend", "What's happening this weekend?", PantopusIcon.Calendar),
        PulseStarterPrompt("food-coffee", "Food & coffee", "Best coffee and food nearby", PantopusIcon.Store),
        PulseStarterPrompt("lost-found", "Lost and found", "Lost and found", PantopusIcon.Search),
    )

/** Callbacks for picking rows from unified Pulse autocomplete. */
internal data class ReinventedPulseLensPickers(
    val onPickPlace: ((ReinventedSearchedPlace) -> Unit)? = null,
    val onPickBusiness: ((LivingSuggestBusinessDto) -> Unit)? = null,
    val onPickPost: ((LivingSuggestPostDto) -> Unit)? = null,
    val onPickPlan: ((LivingSuggestPlanDto) -> Unit)? = null,
    val onPickPerson: ((LivingSuggestPersonDto) -> Unit)? = null,
)

/** Live state of unified Pulse autocomplete + recent asks. */
data class ReinventedPulseSuggestState(
    val query: String = "",
    val response: LivingSuggestResponse? = null,
    val loading: Boolean = false,
    /** Why the suggestions for these words couldn't be read; null when they were. */
    val problem: String? = null,
    val recents: List<String> = emptyList(),
)

/** Debounced unified 5-type autocomplete for the Pulse search lens (`POST /api/reinvented/suggest`). */
@HiltViewModel
class ReinventedPulseSuggestViewModel
    @Inject
    constructor(
        private val repository: LivingRepository,
        private val auth: AuthRepository,
        @ApplicationContext private val context: Context,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ReinventedPulseSuggestState(recents = readRecents()))
        val state: StateFlow<ReinventedPulseSuggestState> = _state.asStateFlow()
        private var job: Job? = null
        private var again: (() -> Unit)? = null

        /** Asks for the same suggestions again after a read that failed. */
        fun retry() = again?.invoke() ?: Unit

        fun update(
            query: String,
            box: ReinventedBox?,
            time: String,
        ) {
            val q = query.trim().take(MAX_QUERY)
            if (q == _state.value.query && (_state.value.response != null || _state.value.loading)) return
            job?.cancel()
            if (q.length < MIN_QUERY) {
                _state.update { it.copy(query = q, response = null, loading = false, problem = null, recents = readRecents()) }
                return
            }
            again = { update(query, box, time) }
            // What the letters before found stays until these words are answered, so the list doesn't blink.
            _state.update { it.copy(query = q, loading = true, problem = null) }
            job =
                viewModelScope.launch {
                    delay(DEBOUNCE_MS)
                    when (val res = repository.suggest(q, box, time)) {
                        is NetworkResult.Success -> {
                            if (_state.value.query == q) {
                                _state.update { it.copy(response = res.data, loading = false) }
                            }
                        }
                        is NetworkResult.Failure -> {
                            if (_state.value.query == q) {
                                _state.update { it.copy(response = null, loading = false, problem = res.error.searchFailure()) }
                            }
                        }
                    }
                }
        }

        fun recordRecent(query: String) {
            val clean = query.trim()
            if (clean.length < MIN_QUERY) return
            val next = (listOf(clean) + readRecents().filterNot { it.equals(clean, ignoreCase = true) }).take(MAX_RECENTS)
            saveRecents(next)
            _state.update { it.copy(recents = next) }
        }

        fun clearRecents() {
            saveRecents(emptyList())
            _state.update { it.copy(recents = emptyList()) }
        }

        fun reset() {
            job?.cancel()
            _state.update { it.copy(query = "", response = null, loading = false, problem = null) }
        }

        private fun prefs() = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        /** Where the signed-in person's recent asks are kept: never another account's. */
        private fun recentsKey(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id?.let { "$KEY_RECENTS:$it" }

        private fun readRecents(): List<String> {
            val raw = recentsKey()?.let { prefs().getString(it, null) } ?: return emptyList()
            return runCatching {
                val arr = JSONArray(raw)
                (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.length >= MIN_QUERY } }.take(MAX_RECENTS)
            }.getOrDefault(emptyList())
        }

        private fun saveRecents(items: List<String>) {
            val key = recentsKey() ?: return
            val arr = JSONArray()
            items.take(MAX_RECENTS).forEach { arr.put(it) }
            prefs().edit().putString(key, arr.toString()).apply()
        }

        companion object {
            /** Sign-out: nothing the last account asked stays on the phone. */
            fun forgetAccounts(context: Context) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply()
            }

            private const val PREFS_NAME = "pantopus_pulse_suggest"
            private const val KEY_RECENTS = "recent_asks"
            private const val MAX_RECENTS = 4
            private const val MAX_QUERY = 100
            private const val MIN_QUERY = 2
            private const val DEBOUNCE_MS = 180L
        }
    }

/** Grounded neighborhood answer card rendered at the top of the Pulse sheet. */
@Composable
@Suppress("LongMethod")
internal fun ReinventedPulseAnswerCard(
    answer: LivingAskAnswerCardDto,
    fallbackTime: String?,
    fallbackCount: Int,
    onCitation: (LivingAskCitationDto) -> Unit,
    onSwitchAllTime: (() -> Unit)?,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .clip(shape)
                .background(PantopusColors.primary600.copy(alpha = 0.08f))
                .border(1.dp, PantopusColors.primary600.copy(alpha = 0.25f), shape)
                .padding(Spacing.s3)
                .testTag("reinventedPulse.answerCard"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        AnswerCardHeader(answer.aiGenerated, onClear)
        if (answer.headline.isNotBlank()) {
            Text(
                answer.headline,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
        }
        if (answer.summary.isNotBlank()) {
            Text(
                answer.summary,
                fontSize = 13.5.sp,
                lineHeight = 19.sp,
                color = PantopusColors.appText,
            )
        }
        if (answer.citations.isNotEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                answer.citations.forEach { citation ->
                    CitationChip(citation, onClick = { onCitation(citation) })
                }
            }
        }
        if (fallbackTime == "all" && fallbackCount > 0 && onSwitchAllTime != null) {
            val label = "Show $fallbackCount earlier ${if (fallbackCount == 1) "match" else "matches"} in All time"
            Box(
                modifier =
                    Modifier
                        .clip(CircleShape)
                        .border(1.dp, PantopusColors.primary600, CircleShape)
                        .clickable(role = Role.Button, onClick = onSwitchAllTime)
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                        .testTag("reinventedPulse.answer.allTime"),
            ) {
                Text(label, fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary600)
            }
        }
    }
}

@Composable
private fun AnswerCardHeader(
    aiGenerated: Boolean,
    onClear: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(
            modifier =
                Modifier
                    .clip(CircleShape)
                    .background(PantopusColors.primary600.copy(alpha = 0.14f))
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            PantopusIconImage(PantopusIcon.Sparkles, contentDescription = null, size = 12.dp, tint = PantopusColors.primary600)
            Text(
                if (aiGenerated) "Pantopus AI" else "In view",
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary600,
            )
        }
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                Modifier
                    .size(32.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onClear)
                    .semantics { contentDescription = "Clear map answer" }
                    .testTag("reinventedPulse.answer.clear"),
        ) {
            PantopusIconImage(PantopusIcon.X, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextSecondary)
        }
    }
}

@Composable
private fun CitationChip(
    citation: LivingAskCitationDto,
    onClick: () -> Unit,
) {
    val icon =
        when (citation.kind) {
            "plan" -> PantopusIcon.Calendar
            "business", "listing" -> PantopusIcon.Store
            "moment" -> PantopusIcon.MapPin
            else -> PantopusIcon.FileText
        }
    Row(
        modifier =
            Modifier
                .clip(CircleShape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CircleShape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 10.dp, vertical = 6.dp)
                .testTag("reinventedPulse.answer.citation.${citation.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        PantopusIconImage(icon, contentDescription = null, size = 12.dp, tint = PantopusColors.primary600)
        Text(
            citation.title,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 180.dp),
        )
    }
}

/** Starter chips + persisted recent asks shown when the Pulse lens is focused and empty. */
@Composable
internal fun ReinventedPulseStarterChips(
    recents: List<String>,
    onPickQuery: (String) -> Unit,
    onClearRecents: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            PULSE_STARTER_PROMPTS.forEach { starter ->
                Row(
                    modifier =
                        Modifier
                            .clip(CircleShape)
                            .background(PantopusColors.appSurface)
                            .border(1.dp, PantopusColors.appBorder, CircleShape)
                            .clickable(role = Role.Button) { onPickQuery(starter.query) }
                            .padding(horizontal = 12.dp, vertical = 8.dp)
                            .testTag("reinventedPulse.starter.${starter.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    PantopusIconImage(starter.icon, contentDescription = null, size = 13.dp, tint = PantopusColors.primary600)
                    Text(starter.label, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                }
            }
        }
        if (recents.isNotEmpty()) {
            val shape = RoundedCornerShape(16.dp)
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(shape)
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, shape)
                        .padding(vertical = 4.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("RECENT", fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextMuted)
                    Text(
                        "Clear",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.primary600,
                        modifier = Modifier.clickable(role = Role.Button, onClick = onClearRecents),
                    )
                }
                recents.forEach { recent ->
                    SuggestItemRow(
                        icon = PantopusIcon.Clock,
                        title = recent,
                        subtitle = null,
                        trailing = null,
                        tag = "reinventedPulse.lens.recent",
                        onClick = { onPickQuery(recent) },
                    )
                }
            }
        }
    }
}

/** Grouped unified autocomplete rows (Places & Addresses, Businesses, Plans, Posts & Moments, People). */
@Composable
@Suppress("LongMethod")
internal fun ReinventedPulseSuggestGroups(
    response: LivingSuggestResponse,
    pickers: ReinventedPulseLensPickers,
    follow: PulsePlaceFollow,
) {
    if (response.places.isNotEmpty()) {
        PlacesSuggestGroup(response.places, pickers.onPickPlace, follow)
    }
    if (response.businesses.isNotEmpty()) {
        GroupHeading("BUSINESSES NEARBY")
        response.businesses.forEach { biz ->
            val sub =
                listOfNotNull(
                    biz.subtitle ?: biz.category,
                    if (biz.openNow == true) "Open" else null,
                ).joinToString(" · ").takeIf { it.isNotBlank() }
            SuggestItemRow(
                icon = PantopusIcon.Store,
                title = biz.title,
                subtitle = sub,
                trailing = biz.distanceM?.let { milesWords(it) },
                tag = "reinventedPulse.lens.biz.${biz.id}",
                onClick = { pickers.onPickBusiness?.invoke(biz) },
            )
        }
        HorizontalDivider(color = PantopusColors.appBorder.copy(alpha = 0.6f))
    }
    if (response.plans.isNotEmpty()) {
        GroupHeading("PLANS & EVENTS")
        response.plans.forEach { plan ->
            SuggestItemRow(
                icon = PantopusIcon.Calendar,
                title = plan.title,
                subtitle = plan.subtitle ?: "Upcoming plan",
                trailing = null,
                tag = "reinventedPulse.lens.plan.${plan.id}",
                onClick = { pickers.onPickPlan?.invoke(plan) },
            )
        }
        HorizontalDivider(color = PantopusColors.appBorder.copy(alpha = 0.6f))
    }
    if (response.posts.isNotEmpty()) {
        GroupHeading("POSTS & MOMENTS")
        response.posts.forEach { post ->
            SuggestItemRow(
                icon = if (post.kind == "moment") PantopusIcon.MapPin else PantopusIcon.FileText,
                title = post.title,
                subtitle = post.subtitle ?: "In view",
                trailing = null,
                tag = "reinventedPulse.lens.post.${post.id}",
                onClick = { pickers.onPickPost?.invoke(post) },
            )
        }
        HorizontalDivider(color = PantopusColors.appBorder.copy(alpha = 0.6f))
    }
    if (response.people.isNotEmpty()) {
        GroupHeading("PEOPLE")
        response.people.forEach { person ->
            SuggestItemRow(
                icon = PantopusIcon.User,
                title = person.title,
                subtitle = person.subtitle ?: "@${person.username}",
                trailing = null,
                tag = "reinventedPulse.lens.person.${person.id}",
                onClick = { pickers.onPickPerson?.invoke(person) },
            )
        }
        HorizontalDivider(color = PantopusColors.appBorder.copy(alpha = 0.6f))
    }
}

/** The place as the lens searches it; null for one the server sent no point for. */
internal fun LivingSuggestPlaceDto.searched(): ReinventedSearchedPlace? {
    val latitude = lat ?: return null
    val longitude = lng ?: return null
    return ReinventedSearchedPlace(label.ifBlank { title }, latitude, longitude, isAddress = isAddress)
}

/** The place among these suggestions that [words] name: an address, a ZIP code or a town ([PlaceWords]). */
internal fun LivingSuggestResponse.placeNamed(words: String): ReinventedSearchedPlace? =
    PlaceWords.find(
        words,
        places.filter { it.lat != null && it.lng != null },
        isStreet = { it.isAddress },
        names = { listOf(it.title, it.label, "${it.title}, ${it.subtitle.orEmpty()}") },
    )?.searched()

/** What a town's row needs for its Follow: the places followed already, and what a tap does. */
internal class PulsePlaceFollow(
    private val followed: List<LivingFollowedPlaceDto>,
    val saving: Boolean,
    /** What went wrong with the last one, for under the rows. */
    val error: String?,
    val onFollow: (String, Double, Double) -> Unit,
) {
    /** Followed when one of that name is where this one is: there is a Vancouver on each side of the border. */
    fun follows(place: LivingSuggestPlaceDto): Boolean {
        val here = ReinventedPoint(place.lat ?: return false, place.lng ?: return false)
        val names = setOf(place.title.take(MAX_PLACE_NAME), place.label.take(MAX_PLACE_NAME))
        return followed.any { it.label in names && metresBetween(ReinventedPoint(it.latitude, it.longitude), here) < SAME_PLACE_M }
    }
}

/** The longest name a followed place may have (CONTRACT 9c). */
internal const val MAX_PLACE_NAME = 60

/** A followed place's point is rounded to about a kilometre. */
private const val SAME_PLACE_M = 5_000.0

/** Towns, places and street addresses. A town or a place can be followed from its row; a street address never. */
@Composable
private fun PlacesSuggestGroup(
    places: List<LivingSuggestPlaceDto>,
    onPickPlace: ((ReinventedSearchedPlace) -> Unit)?,
    follow: PulsePlaceFollow,
) {
    GroupHeading("PLACES & ADDRESSES")
    places.forEach { place ->
        place.searched()?.let { found ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                SuggestItemRow(
                    icon = if (place.isAddress) PantopusIcon.Navigation else PantopusIcon.MapPin,
                    title = place.title,
                    subtitle = place.subtitle,
                    trailing = place.distanceM?.let { milesWords(it) },
                    tag = "reinventedPulse.lens.place",
                    onClick = { onPickPlace?.invoke(found) },
                    modifier = Modifier.weight(1f),
                )
                if (!place.isAddress) {
                    FollowChip(place.title, followed = follow.follows(place), enabled = !follow.saving) {
                        follow.onFollow(place.title, found.latitude, found.longitude)
                    }
                }
            }
        }
    }
    follow.error?.let {
        Text(
            it,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.error,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
        )
    }
    HorizontalDivider(color = PantopusColors.appBorder.copy(alpha = 0.6f))
}

/** Follow on a town's row: what people there share with everyone comes into Explore. */
@Composable
private fun FollowChip(
    name: String,
    followed: Boolean,
    enabled: Boolean,
    onFollow: () -> Unit,
) {
    val words = if (followed) "Following" else "Follow"
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, enabled = enabled && !followed, onClick = onFollow)
                .padding(end = 14.dp)
                .semantics { contentDescription = "$words $name" }
                .testTag("reinventedPulse.lens.follow"),
    ) {
        Text(
            words,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            color = if (enabled && !followed) PantopusColors.primary600 else PantopusColors.appTextSecondary,
            modifier = Modifier.border(1.dp, PantopusColors.appBorder, CircleShape).padding(horizontal = 10.dp, vertical = 6.dp),
        )
    }
}

/** A listing's card, on the business map: the one address it has on every app (`DeepLinkRouter`, `discover`). */
internal fun openPulseListing(
    id: String,
    lat: Double?,
    lng: Double?,
) {
    val there = if (lat != null && lng != null) "&at=$lat,$lng" else ""
    DeepLinkRouter.handle("/app/discover?view=map&place=${Uri.encode(id)}$there")
}

@Composable
private fun GroupHeading(title: String) {
    Text(
        title,
        fontSize = 10.5.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appTextMuted,
        modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = 8.dp, bottom = 2.dp),
    )
}

@Composable
@Suppress("LongParameterList")
private fun SuggestItemRow(
    icon: PantopusIcon,
    title: String,
    subtitle: String?,
    trailing: String?,
    tag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 14.dp, vertical = 6.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                title,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    subtitle,
                    fontSize = 12.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (!trailing.isNullOrBlank()) {
            Text(trailing, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextMuted)
        }
    }
}

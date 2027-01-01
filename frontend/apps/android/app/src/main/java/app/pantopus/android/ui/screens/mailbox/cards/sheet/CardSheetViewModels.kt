@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import android.content.Context
import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.ui.screens.mailbox.cards.saidName
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The sheet's list and its search, wherever they are drawn: the sheet itself, Mail's stamps, and a search across Pantopus. */
@HiltViewModel
class CardSheetViewModel
    @Inject
    constructor(
        private val cards: HolidayCardsRepository,
    ) : ViewModel() {
        /** As the server last sent it, kept on this phone per account, so it opens at once and offline. */
        val search: StateFlow<CardSheetSearch?> =
            cards.sheet
                .map { sheet -> sheet?.let(::CardSheetSearch) }
                .flowOn(Dispatchers.Default)
                .stateIn(viewModelScope, SharingStarted.Eagerly, null)

        /** How many cards were made on this phone by link: only it has their links. */
        val made: StateFlow<Int> = cards.cardsMade.stateIn(viewModelScope, SharingStarted.Eagerly, 0)

        private val _failed = MutableStateFlow(false)

        /** It was asked for and isn't here. */
        val failed: StateFlow<Boolean> = _failed.asStateFlow()

        private val told = mutableSetOf<String>()

        fun load() {
            viewModelScope.launch {
                _failed.value = false
                if (cards.sheetNow() == null) cards.load() else cards.refreshIfStale()
                _failed.value = cards.sheetNow() == null
            }
        }

        /** An occasion looked for with no card of its own yet: counted once, without saying who looked. */
        fun wanted(kind: String) {
            if (told.add(kind)) viewModelScope.launch { cards.wanted(kind) }
        }
    }

/** What goes along to the next card's page: handed over in memory, so the words are in no route and in no saved state. */
object CardGoings {
    private var next: Pair<String, CardGoing>? = null

    fun put(
        slug: String,
        going: CardGoing,
    ) {
        next = slug to going
    }

    fun take(slug: String): CardGoing = next?.takeIf { it.first == slug }?.second.also { next = null } ?: CardGoing()
}

@HiltViewModel
class CardPageViewModel
    @Inject
    constructor(
        private val cards: HolidayCardsRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val slug: String = saved.get<String>(SLUG_KEY).orEmpty()
        private val going = CardGoings.take(slug)
        private val site = BuildConfig.PANTOPUS_WEB_BASE_URL.trimEnd('/')
        private val home = Uri.parse(site)

        /** Its name on the sheet; the one for any occasion says what to do, which fits a hard day too. */
        val title: StateFlow<String> =
            cards.sheet.map(::titleFrom).stateIn(viewModelScope, SharingStarted.Eagerly, titleFrom(cards.sheetNow()))

        private fun titleFrom(sheet: CardSheetList?): String {
            if (slug == CARDS_MADE_SLUG) return "Cards you made"
            return sheet?.kinds?.firstOrNull { it.slug == slug && it.kind != CardSheetList.ANY_OCCASION }?.name ?: "Write a card"
        }

        private val _page = MutableStateFlow<CardPage?>(null)

        /** The page, from the first screen it stands on until this one is left for good, however often that is rebuilt. */
        internal val page: StateFlow<CardPage?> = _page.asStateFlow()

        /** Signing out ends it first, so it can't write a card half written back after what the pages kept is emptied. */
        private val end: () -> Unit = {
            _page.value?.end()
            _page.value = null
        }

        init {
            HolidayCardsRepository.pagesOpen += end
        }

        /** It stands on [screen]: the page that was there, or a new one. */
        fun show(screen: Context) {
            val page = _page.value ?: CardPage(screen, ::isCard, cards::noteCardsMade).also(::open)
            page.standOn(screen)
            _page.value = page
        }

        fun hide(screen: Context) {
            _page.value?.standOff(screen)
        }

        /** After trouble: a page of its own, with nothing behind it, since the last one may be past saving. */
        fun again(screen: Context) {
            end()
            show(screen)
        }

        fun chosen(picture: Uri?) {
            _page.value?.chosen(picture)
        }

        override fun onCleared() {
            HolidayCardsRepository.pagesOpen -= end
            end()
        }

        private fun open(page: CardPage) {
            val picture = going.picture?.takeIf(SLUG::matches)?.let { "?picture=$it" }.orEmpty()
            val door = CardPageScript.door("$site/cards/$slug$picture", cards.account().orEmpty(), going, saidName(cards.accountName()))
            page.view.loadDataWithBaseURL("$site/cards/", door, "text/html", "utf-8", null)
        }

        private fun isOurs(uri: Uri): Boolean = uri.scheme == home.scheme && uri.host == home.host && uri.port == home.port

        /** One of the cards' own pages, on the website this build uses; not the door before it ([CardPageScript.door]). */
        private fun isCard(uri: Uri): Boolean =
            isOurs(uri) && uri.path.orEmpty().removePrefix("/cards/").let { it.isNotEmpty() && it != uri.path }

        /** All the cards: the app has its own sheet. */
        fun isSheet(uri: Uri): Boolean = isOurs(uri) && uri.path == "/cards"

        companion object {
            const val SLUG_KEY = "slug"

            /** A page's name as it may stand in an address. */
            val SLUG = Regex("^[a-z0-9][a-z0-9-]{0,63}$")
        }
    }

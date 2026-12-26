@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.AudienceBlockedDto
import app.pantopus.android.data.api.models.deals.AudiencesDto
import app.pantopus.android.data.api.models.deals.ControlSendDto
import app.pantopus.android.data.api.models.deals.PrivatePreviewDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.models.listings.ListingCategory
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.BidDraftStore
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.isNo
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.ReadBack
import app.pantopus.android.ui.screens.deals.ReadingOf
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject

/** "Who can see it" on the form of something new (docs/product/deal-agent/08-private-matches-contract.md, section 7). */
data class ListingPrivate(
    /** What can be chosen; null: the row isn't there, and the listing is a public one as it always was. */
    val audiences: AudiencesDto? = null,
    /** What can be chosen couldn't be read; private matches were switched off meanwhile. */
    val unread: Boolean = false,
    val off: Boolean = false,
    /** "Private match" was chosen. It stays chosen while it can't be had: nothing becomes public by itself. */
    val chosen: Boolean = false,
    /** "Minimum after fees", as typed. */
    val least: String = "",
    /** How they get it: [PORCH] or [PERSON]. */
    val access: String = PORCH,
    /** Somebody nearby may collect it for the buyer. Off at first. */
    val runner: Boolean = false,
    /** The thing as the server reads the form. */
    val reading: ReadingOf<PrivatePreviewDto> = ReadingOf(),
    /** Its photos are being added, or some couldn't be. */
    val adding: Boolean = false,
    val unadded: Int = 0,
    /** The app was away and the phone let go of the photos: only choosing them again helps. */
    val photosGone: Boolean = false,
    /** A press nobody could confirm is looked up, or couldn't be: until its end is known nothing else goes up. */
    val checking: Boolean = false,
    val unsure: Boolean = false,
    /** What that press was about, by its name, where it isn't the thing on this form. */
    val unsureOf: String? = null,
    /** Another thing than the one on this form, whose press nobody had confirmed: it is up, and this form stays open. */
    val alsoUp: String? = null,
) {
    /** Chosen, and not possible: why, and what helps. */
    val blocked: AudienceBlockedDto? get() = audiences?.privateOne?.takeIf { chosen && !it.offered }?.blocked

    /** Its price step is done: it can be had, and there is a time people can come by. */
    fun isPriced(form: ListingComposeFormState): Boolean = !off && audiences != null && blocked == null && form.item.comeByProblem == null

    /** A read of exactly what is on the form, with nothing wrong. */
    val isReady: Boolean
        get() = isKnown && !adding && unadded == 0 && !off && reading.settled && reading.read?.steps?.isNotEmpty() == true

    /** Nothing that was begun before is still open. */
    val isKnown: Boolean get() = !checking && !unsure

    /** "Put it up privately" */
    val button: String get() = reading.understood?.button?.takeIf { it.isNotBlank() } ?: "Put it up privately"

    override fun toString(): String = "ListingPrivate"

    companion object {
        const val PORCH = "porch_pickup"
        const val PERSON = "person_present"
    }
}

/** Only something sold or given away can be a private match. */
internal val ListingComposeCategory.canBePrivate: Boolean
    get() = this == ListingComposeCategory.Goods || this == ListingComposeCategory.Free

/** Nothing is on it yet, or the thing that was called [title]. */
private fun ListingComposeFormState.isStillAbout(title: String): Boolean =
    this == ListingComposeFormState.EMPTY || title.isBlank() || this.title.trim() == title

/** A free thing without a kind is filed under "Free Stuff" for everybody; for a private match that is no kind of thing. */
private fun ListingComposeFormState.privateCategory(category: ListingComposeCategory): String =
    submittedCategory(category).takeIf { it != ListingCategory.FreeStuff.key } ?: ListingCategory.Other.key

/**
 * What was chosen, sent with every listing where a private match could be had too: the address for public listings refuses
 * "private", so that one can never go up for everybody. Null where there is no choice, as it always was.
 */
internal val ListingComposeUiState.sentAudience: String?
    get() =
        when {
            isPrivate -> ThingRefDto.PRIVATE
            privately.audiences != null -> "public"
            else -> null
        }

/** How much of a description is kept, for whoever can see it. */
internal val ListingComposeUiState.descriptionMost: Int
    get() = if (isPrivate) ListingComposeFormState.PRIVATE_DESCRIPTION_MAX_LENGTH else ListingComposeFormState.DESCRIPTION_MAX_LENGTH

/** The form's last step goes to a review of its own instead of a public listing. */
internal val ListingComposeUiState.isPrivate: Boolean get() = privately.chosen

/**
 * Something put up as a private match from the listing's form (38, 39). The server reads the form and says what it comes to; its
 * button does the server's own steps. What it leaves out, the least they would take first of all, is in no log and no address.
 */
internal class ListingComposePrivate(
    private val items: ItemsRepository,
    private val files: FilesRepository,
    on: StateFlow<Boolean>,
    private val state: MutableStateFlow<ListingComposeUiState>,
    private val scope: CoroutineScope,
    private val saved: SavedStateHandle,
    private val kept: BidDraftStore,
    /** The thing with this id is up. */
    private val onUp: (id: String) -> Unit,
) {
    private val readBack = ReadBack<RawJson, PrivatePreviewDto>(scope) { items.previewPrivate(it) }

    /** By a photo's own id: the file it was added as. */
    private val added = mutableMapOf<String, String>()
    private var adding: Job? = null
    private var looking: Job? = null

    /** The steps that were read are used up: the same request would only answer with the thing that is gone. */
    private var usedUp = false

    /** One look at a time at what was begun; what it found up is opened, and this form sends nothing after it. */
    private val oneLook = Mutex()
    private var opened = false

    /**
     * A press of the button until its end is known: what it began is looked up before a new one. It is kept for the account, not
     * with the form, so that closing the form or the app doesn't lead to a second one.
     */
    private var begun: Begun?
        get() = Begun.fromJson(kept.read(BEGUN))
        set(value) = if (value == null) kept.remove(BEGUN) else kept.save(BEGUN, value.toJson())

    init {
        change {
            it.copy(
                chosen = saved[CHOSEN] ?: false,
                least = saved[LEAST] ?: "",
                access = saved[ACCESS] ?: ListingPrivate.PORCH,
                runner = saved[RUNNER] ?: false,
            )
        }
        scope.launch {
            combine(on, state.map { it.askedOf() }) { isOn, asked -> asked.takeIf { isOn } }
                .distinctUntilChanged()
                .collect { asked -> if (asked == null) change { it.copy(audiences = null, unread = false) } else readAudiences(asked) }
        }
        scope.launch { on.collect { isOn -> change { it.copy(off = !isOn) } } }
        scope.launch { readBack.reading.collect { now -> change { it.copy(reading = now) } } }
    }

    private data class Asked(
        val category: String,
        val free: Boolean,
    )

    /** Only something offered that can be carried away has the choice. */
    private fun ListingComposeUiState.askedOf(): Asked? {
        val category = form.category?.takeIf { asksItem } ?: return null
        return Asked(form.privateCategory(category), form.isFree)
    }

    private suspend fun readAudiences(asked: Asked) {
        when (val answer = items.audiences(asked.category, asked.free)) {
            is NetworkResult.Success -> change { it.copy(audiences = answer.data, unread = false) }
            // Chosen already it stays, and says that it can't be read.
            is NetworkResult.Failure -> change { it.copy(audiences = null, unread = true) }
        }
    }

    /** They came back from verifying their home or setting up payouts. */
    fun lookAgain() {
        val asked = state.value.askedOf() ?: return
        if (!state.value.privately.off) scope.launch { readAudiences(asked) }
    }

    private fun change(edit: (ListingPrivate) -> ListingPrivate) = state.update { it.copy(privately = edit(it.privately)) }

    /** "Start over": the next thing has nothing of this one, neither its least nor who may collect it. */
    fun startOver() {
        FORM.forEach { saved.remove<Any>(it) }
        val fresh = ListingPrivate()
        change { it.copy(chosen = fresh.chosen, least = fresh.least, access = fresh.access, runner = fresh.runner) }
        follow()
    }

    /** [access]: from a draft that was put aside, the way it is handed over. */
    fun choose(
        isPrivate: Boolean,
        access: String? = null,
    ) {
        saved[CHOSEN] = isPrivate
        change { it.copy(chosen = isPrivate) }
        if (access != null) setAccess(access) else follow()
    }

    fun setLeast(typed: String) {
        saved[LEAST] = typed
        change { it.copy(least = typed) }
        follow()
    }

    fun setAccess(kind: String) {
        saved[ACCESS] = kind
        change { it.copy(access = kind) }
        follow()
    }

    fun setRunner(allowed: Boolean) {
        saved[RUNNER] = allowed
        change { it.copy(runner = allowed) }
        follow()
    }

    fun readAgain() = readBack.again()

    /** The form opens: how an earlier press ended is looked up now, before the same thing is written once more. */
    fun lookUp() {
        if (begun == null || looking?.isActive == true) return
        looking = scope.launch { known() }
    }

    /** The review is drawn: its photos are added, and the form is read once they are. */
    fun review() {
        if (adding?.isActive == true) return
        adding =
            scope.launch {
                looking?.join()
                if (known() != Before.CLEAR) return@launch
                val photos = state.value.form.photos.take(MOST_PHOTOS)
                change { it.copy(adding = photos.any { photo -> photo.id !in added }, unadded = 0) }
                photos.filter { it.id !in added }.forEach { photo ->
                    val bytes = photo.localImageData ?: return@forEach
                    val sent = files.uploadFile("photo-${added.size + 1}.jpg", "image/jpeg", bytes, DispatchRepository.PHOTO_FILE_TYPE)
                    (sent as? NetworkResult.Success)?.let { added[photo.id] = it.data.file.id }
                }
                val missing = photos.filter { it.id !in added }
                val gone = missing.any { it.localImageData == null }
                change { it.copy(adding = false, unadded = missing.size, photosGone = gone) }
                follow(anew = usedUp)
                usedUp = false
            }
    }

    /**
     * Before the same form goes up for everybody: false while an earlier press may still have put it up as a private match, or did.
     * It is never both. Where the server has no such thing to show, nobody can see one, and nothing stands in the way.
     */
    suspend fun leavesRoom(): Boolean {
        looking?.join()
        return known() in setOf(Before.CLEAR, Before.NOT_THERE)
    }

    /** How what was begun ended. What turns out to be up is opened, and nothing else is sent. */
    private suspend fun known(): Before = oneLook.withLock { if (opened) Before.UP else look() }

    private suspend fun look(): Before {
        val before = begun ?: return Before.CLEAR
        change { it.copy(checking = true, unsure = false) }
        val end = items.endOf(before.first, before.id)
        val up = (end as? NetworkResult.Success)?.data
        // Something else is on the form by now: it stays as it is, and what went up is only said. What was pressed here is this
        // thing, whatever it is called by now.
        val isThis = saved.get<Boolean>(PRESSED) == true || state.value.form.isStillAbout(before.title)
        val another = up != null && !isThis
        when {
            another -> begun = null
            up != null -> {
                opened = true
                forget()
            }
            end is NetworkResult.Success -> {
                begun = null
                usedUp = true
            }
        }
        change {
            it.copy(
                checking = false,
                unsure = end is NetworkResult.Failure,
                unsureOf = before.title.takeUnless { isThis },
                alsoUp = before.title.takeIf { another } ?: it.alsoUp,
            )
        }
        // It is known now: what was said while nobody knew goes with it. A refusal's own words stay.
        if (end is NetworkResult.Success) {
            state.update { it.copy(errorMessage = it.errorMessage.takeUnless { said -> said == DealWords.UNHEARD }) }
        }
        if (!another) up?.let(onUp)
        return when {
            end is NetworkResult.Failure -> if (end.error.isOff) Before.NOT_THERE else Before.UNSURE
            up == null || another -> Before.CLEAR
            else -> Before.UP
        }
    }

    private fun forget() {
        begun = null
        FORM.forEach { saved.remove<Any>(it) }
    }

    /** The form as it stands is read, also while they type: the sums under an amount are the server's. */
    fun follow(anew: Boolean = false) {
        val now = state.value
        readBack.follow(if (now.privately.chosen) RawJson(formOf(now)) else null, atOnce = anew)
    }

    private fun formOf(now: ListingComposeUiState): String {
        val form = now.form
        val category = form.category?.let { form.privateCategory(it) } ?: ListingCategory.Other.key
        val windows = form.item.pickupTimes.takeIf { form.item.comeByProblem == null }.orEmpty()
        return JSONObject()
            .put("title", form.title.trim())
            .put("description", form.bodyText.trim())
            .put("category", category)
            .put("condition", form.condition?.key ?: JSONObject.NULL)
            .put("free", form.isFree)
            .put("price_cents", dollarsToCents(form.priceAmount).takeUnless { form.isFree } ?: JSONObject.NULL)
            .put("min_net_cents", dollarsToCents(now.privately.least)?.takeIf { it > 0 && !form.isFree } ?: JSONObject.NULL)
            .put("photo_file_ids", JSONArray(form.photos.take(MOST_PHOTOS).mapNotNull { added[it.id] }))
            .put("item", form.item.factsBody(now.factList)?.let { JSONObject(it.json) } ?: JSONObject.NULL)
            .put(
                "pickup_windows",
                JSONArray(windows.map { JSONObject().put("days", JSONArray(it.days)).put("from", it.from).put("to", it.to) }),
            ).put("allow_runner", now.privately.runner)
            .put("access_kind", now.privately.access)
            .toString()
    }

    /** "Put it up privately": up only once the server said so. Null when it is, or why not. */
    suspend fun putUp(): String? {
        val steps = state.value.privately.takeIf { it.isReady }?.reading?.read?.steps ?: return DealWords.NOT_CHECKED
        val first = steps.first()
        begun = Begun(first)
        saved[PRESSED] = true
        return when (val answer = items.putUp(steps) { id -> begun = Begun(first, id) }) {
            is NetworkResult.Success -> {
                opened = true
                forget()
                onUp(answer.data)
                null
            }
            is NetworkResult.Failure ->
                if (answer.error.isNo) {
                    // A clear no: what it had begun is taken away, and the form is read once more.
                    if (begun?.id == null) begun = null
                    usedUp = true
                    review()
                    answer.error.message
                } else {
                    change { it.copy(unsure = true, unsureOf = null) }
                    DealWords.UNHEARD
                }
        }
    }

    /** How a press before this one ended. [NOT_THERE]: the server has nothing of it to show, which may change again. */
    private enum class Before { CLEAR, UP, UNSURE, NOT_THERE }

    /** What the button began: its first step as it was sent, and the id of the thing once it is known. The least isn't in it. */
    private data class Begun(
        val first: ControlSendDto,
        val id: String? = null,
    ) {
        /** What it was about, as it was sent. */
        val title: String
            get() = runCatching { JSONObject(first.body?.json.orEmpty()).getJSONObject("item_specs").getString("title") }.getOrDefault("")

        fun toJson(): String =
            JSONObject()
                .put("id", id ?: JSONObject.NULL)
                .put("method", first.method)
                .put("path", first.path)
                .put("body", first.body?.json ?: "{}")
                .toString()

        override fun toString(): String = "Begun"

        companion object {
            fun fromJson(kept: String?): Begun? =
                kept?.let {
                    runCatching {
                        val said = JSONObject(it)
                        val first = ControlSendDto(said.getString("method"), said.getString("path"), RawJson(said.getString("body")))
                        Begun(first, if (said.isNull("id")) null else said.getString("id"))
                    }.getOrNull()
                }
        }
    }

    internal companion object {
        const val MOST_PHOTOS = 6
        private const val BEGUN = "listing.privateBegun"
        private const val CHOSEN = "listingCompose.private"
        private const val LEAST = "listingCompose.privateLeast"
        private const val ACCESS = "listingCompose.privateAccess"
        private const val RUNNER = "listingCompose.privateRunner"
        private const val PRESSED = "listingCompose.privatePressed"
        private val FORM = listOf(CHOSEN, LEAST, ACCESS, RUNNER, PRESSED)
    }
}

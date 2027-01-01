@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.ui.screens.deals.ReadBack
import app.pantopus.android.ui.screens.deals.items.SellDraft
import app.pantopus.android.ui.screens.deals.items.SellForm
import app.pantopus.android.ui.screens.deals.items.SellHandOver
import app.pantopus.android.ui.screens.deals.items.offeredLevels
import app.pantopus.android.ui.screens.deals.permission
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject

/** What was just taken, or the address of one that is there already. */
private val ListingComposeFormState.firstPhoto: Any?
    get() = photos.firstOrNull()?.let { photo -> photo.localImageData ?: photo.token.takeIf { photo.isRemote } }

/** "Sell with Pantopus" over the form of a listing that isn't posted yet. */
data class ListingSell(
    /** It can be chosen: something with a price, while `deal_agent` is on beside `deal_items`. */
    val isOffered: Boolean = false,
    /** Its page stands over the form. */
    val isOpen: Boolean = false,
    val form: SellForm = SellForm(),
    /** What was read and chosen, to turn on once the listing is there. */
    val chosen: ItemPreviewResponse? = null,
    /** The listing changed since, and what was chosen means something else now, or nothing: it has to be looked at again. */
    val stale: String? = null,
    /** What became of it with the post: on, or to be looked at once more. */
    val started: SellStart? = null,
) {
    override fun toString(): String = "ListingSell"
}

/**
 * The seller's instructions, written with the listing (04A): nothing is posted and nothing is turned on before "List it", and
 * then only if the server reads the very same permission for the listing as it is posted. The least isn't kept with the
 * listing's draft; what is typed only survives the app being put away.
 */
internal class ListingComposeSell(
    private val items: ItemsRepository,
    private val deals: DealsRepository,
    on: StateFlow<Boolean>,
    private val state: MutableStateFlow<ListingComposeUiState>,
    private val scope: CoroutineScope,
    private val saved: SavedStateHandle,
) {
    /** The form as it is, and the terms over it. */
    private data class Asked(
        val listing: String,
        val terms: RawJson,
        val level: String,
    )

    private var offered: Set<String> = SellDraft.LEVELS
    private val readBack =
        ReadBack<Asked, ItemPreviewResponse>(scope, { it.level }) { items.previewSellDraft(JSONObject(it.listing), it.terms) }

    /** The permission that was read and chosen, after the app was put away: the same one counts again once it is read. */
    private var agreed: List<String>? = saved.get<ArrayList<String>>(AGREED)

    init {
        SellDraft.fromJson(saved[DRAFT])?.let { kept -> change { it.copy(form = it.form.copy(draft = kept)) } }
        scope.launch {
            combine(on, state) { isOn, now -> isOn && now.asksItem && !now.form.isFree }
                .distinctUntilChanged()
                .collect { offered ->
                    change { it.copy(isOffered = offered, isOpen = it.isOpen && offered, chosen = it.chosen.takeIf { offered }) }
                    if (offered && agreed != null) follow()
                }
        }
        scope.launch {
            readBack.reading.collect { now ->
                now.read?.let { offered = it.offeredLevels }
                change { it.copy(form = it.form.copy(reading = now)) }
                if (now.settled) now.read?.let(::keepChosen)
                // Only on the open sheet: what was chosen already stays as it was read.
                val open = state.value.sell.takeIf { it.isOpen }?.form?.draft
                open?.withFirst(now)?.takeIf { it != open }?.let(::edit)
            }
        }
    }

    /**
     * Chosen before, the terms follow the listing: the same permission stands with the listing's newest numbers. Another one, or
     * terms that don't fit the listing any more, are said and looked at again; nothing takes their place without a word.
     */
    private fun keepChosen(read: ItemPreviewResponse) {
        val before = state.value.sell.chosen?.permission ?: agreed ?: return
        val problem = read.problems.firstOrNull()?.line
        change {
            when {
                problem != null -> it.copy(chosen = it.chosen ?: read, stale = problem)
                read.permission != before -> it.copy(chosen = it.chosen ?: read, stale = CHANGED)
                else -> it.copy(chosen = read, stale = null)
            }
        }
    }

    private fun change(edit: (ListingSell) -> ListingSell) = state.update { it.copy(sell = edit(it.sell)) }

    fun open() {
        val form = state.value.form
        change {
            // Who loads was said on the form already.
            val now = it.form.draft
            val draft = if (now.loading == null && !now.loadingSaid) now.copy(loading = form.item.loading) else now
            it.copy(
                isOpen = true,
                form = it.form.copy(title = form.title.trim(), photo = form.firstPhoto, draft = draft, tries = 0),
            )
        }
        follow()
    }

    fun close() = change { it.copy(isOpen = false) }

    /** They sell it by themselves after all. */
    fun drop() {
        agree(null)
        change { it.copy(isOpen = false, chosen = null, stale = null) }
    }

    fun edit(draft: SellDraft) {
        agree(null)
        saved[DRAFT] = draft.toJson()
        change { it.copy(form = it.form.copy(draft = draft), chosen = null, stale = null) }
        follow()
    }

    private fun agree(permission: List<String>?) {
        agreed = permission
        saved[AGREED] = permission?.let(::ArrayList)
    }

    fun readAgain() = readBack.again()

    /** The form's last step is drawn: the listing may have changed since the terms were chosen. */
    fun reviewed() {
        if (state.value.sell.chosen != null) follow()
    }

    private fun follow() {
        val draft = state.value.sell.form.draft
        readBack.follow(if (draft.isReadable) Asked(listingJson(), draft.terms(offered), draft.level) else null)
    }

    /** "Review listing": back to the form's last step, which shows both what everyone sees and what only the seller does. */
    fun choose() {
        val form = state.value.sell.form
        val read = form.read
        if (form.isReady && read != null) {
            agree(read.permission)
            change { it.copy(isOpen = false, chosen = read, stale = null) }
        } else {
            change { it.copy(form = form.copy(tries = form.tries + 1)) }
        }
    }

    /** The listing as its form has it. */
    private fun listingJson(): String {
        val form = state.value.form
        val category = form.category?.let(form::submittedCategory) ?: "other"
        val list = state.value.factList
        return JSONObject()
            .put("title", form.title.trim())
            .put("category", category)
            .put("kind", list?.kind ?: JSONObject.NULL)
            .put("price", form.priceAmount.toDoubleOrNull() ?: JSONObject.NULL)
            .put("handoff", form.item.handoffBody(list, form.isFree)?.let { JSONObject(it.json) } ?: JSONObject.NULL)
            .toString()
    }

    /** With the same tap that posted it, and only for exactly what was read. Anything else waits on the listing's own page. */
    suspend fun start(listingId: String) {
        val shown = state.value.sell.chosen ?: return
        val draft = state.value.sell.form.draft
        val now = (items.previewSell(ThingRefDto.listing(listingId), draft.terms(offered), null) as? NetworkResult.Success)?.data
        val card = now?.cardId?.takeIf { state.value.sell.stale == null && now.permission == shown.permission }
        val answer = card?.let { deals.save(it) }
        val lost = (answer as? NetworkResult.Failure)?.error?.isUnheard == true
        val started =
            when {
                answer is NetworkResult.Success -> SellStart.On
                // Only the answer may be missing: it isn't said to be off either.
                lost -> SellStart.Unheard
                else -> SellStart.Not
            }
        if (started == SellStart.Not) SellHandOver.give(listingId, draft)
        agree(null)
        saved.remove<String>(DRAFT)
        change { it.copy(started = started) }
    }

    private companion object {
        const val DRAFT = "listingCompose.sell"
        const val AGREED = "listingCompose.sellAgreed"
        const val CHANGED = "You changed the listing, and what I may do has changed with it."
    }
}

/** What became of the instructions with the post. */
enum class SellStart { On, Not, Unheard }

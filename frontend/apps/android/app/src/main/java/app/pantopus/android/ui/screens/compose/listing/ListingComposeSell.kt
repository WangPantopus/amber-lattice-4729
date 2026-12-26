@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.ItemsRepository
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
    /** What became of it with the post: on, or to be looked at once more. */
    val started: Boolean? = null,
) {
    override fun toString(): String = "ListingSell"
}

/**
 * The seller's instructions, written with the listing (04A): nothing is posted and nothing is turned on before "List it", and
 * then only if the server reads the very same permission for the listing as it is posted. The least isn't kept with the
 * listing's form.
 */
internal class ListingComposeSell(
    private val items: ItemsRepository,
    private val deals: DealsRepository,
    on: StateFlow<Boolean>,
    private val state: MutableStateFlow<ListingComposeUiState>,
    private val scope: CoroutineScope,
) {
    /** The form as it is, and the terms over it. */
    private data class Asked(
        val listing: String,
        val terms: RawJson,
    )

    private var offered: Set<String> = SellDraft.LEVELS
    private val readBack =
        ReadBack<Asked, ItemPreviewResponse>(scope) { items.previewSellDraft(JSONObject(it.listing), it.terms) }

    init {
        scope.launch {
            combine(on, state) { isOn, now -> isOn && now.asksItem && !now.form.isFree }
                .distinctUntilChanged()
                .collect { offered ->
                    change { it.copy(isOffered = offered, isOpen = it.isOpen && offered, chosen = it.chosen.takeIf { offered }) }
                }
        }
        scope.launch {
            readBack.reading.collect { now ->
                now.read?.let { offered = it.offeredLevels }
                // Chosen before, the terms follow the listing: what is turned on is what its last step shows.
                val again = now.read?.takeIf { now.settled && it.problems.isEmpty() }
                change {
                    it.copy(
                        form = it.form.copy(reading = now),
                        chosen = if (it.chosen == null || !now.settled) it.chosen else again,
                    )
                }
                // Only on the open sheet: what was chosen already stays as it was read.
                val open = state.value.sell.takeIf { it.isOpen }?.form?.draft
                open?.withFirst(now)?.takeIf { it != open }?.let(::edit)
            }
        }
    }

    private fun change(edit: (ListingSell) -> ListingSell) = state.update { it.copy(sell = edit(it.sell)) }

    fun open() {
        val form = state.value.form
        change {
            // Who loads was said on the form already.
            val draft = it.form.draft.let { now -> if (now.loading == null) now.copy(loading = form.item.loading) else now }
            it.copy(
                isOpen = true,
                form = it.form.copy(title = form.title.trim(), photo = form.firstPhoto, draft = draft, tried = false),
            )
        }
        follow()
    }

    fun close() = change { it.copy(isOpen = false) }

    /** They sell it by themselves after all. */
    fun drop() = change { it.copy(isOpen = false, chosen = null) }

    fun edit(draft: SellDraft) {
        change { it.copy(form = it.form.copy(draft = draft), chosen = null) }
        follow()
    }

    fun readAgain() = readBack.again()

    /** The form's last step is drawn: the listing may have changed since the terms were chosen. */
    fun reviewed() {
        if (state.value.sell.chosen != null) follow()
    }

    private fun follow() {
        val draft = state.value.sell.form.draft
        readBack.follow(if (draft.isReadable) Asked(listingJson(), draft.terms(offered)) else null)
    }

    /** "Review listing": back to the form's last step, which shows both what everyone sees and what only the seller does. */
    fun choose() {
        val form = state.value.sell.form
        if (form.isReady) change { it.copy(isOpen = false, chosen = form.read) } else change { it.copy(form = form.copy(tried = true)) }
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
        val now = (items.previewSell(listingId, draft.terms(offered), null) as? NetworkResult.Success)?.data
        val card = now?.cardId?.takeIf { now.permission == shown.permission }
        val isOn = card != null && deals.save(card) is NetworkResult.Success
        if (!isOn) SellHandOver.give(listingId, draft)
        change { it.copy(started = isOn) }
    }
}

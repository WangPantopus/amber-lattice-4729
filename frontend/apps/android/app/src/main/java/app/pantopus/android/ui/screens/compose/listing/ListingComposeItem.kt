@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.items.ItemChange
import app.pantopus.android.ui.screens.deals.items.ItemDraft
import app.pantopus.android.ui.screens.deals.items.SellerSum
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** An item as the server had it when the form was opened: a change goes out over this, and over nothing newer. */
data class ItemRead(
    val version: Int,
    val category: String?,
    val draft: ItemDraft,
)

/**
 * The item's own part of the form (docs/product/deal-agent/07-items-contract.md, sections 3 and 4), while `deal_items` is on and
 * for goods that are offered: which questions there are, and what is saved. With the switch off nothing here does anything.
 */
internal class ListingComposeItem(
    private val items: ItemsRepository,
    private val on: StateFlow<Boolean>,
    private val state: MutableStateFlow<ListingComposeUiState>,
    private val scope: CoroutineScope,
    private val isEdit: Boolean,
    private val persist: () -> Unit,
) {
    /** What the list depends on. */
    private data class Asked(
        val category: String,
        val kind: String?,
        val text: String,
        val again: Int,
    )

    private val again = MutableStateFlow(0)
    private var last: Asked? = null

    init {
        scope.launch {
            combine(on, state, again) { isOn, now, count -> if (isOn) askedOf(now.form, count) else null }
                .distinctUntilChanged()
                .collectLatest(::readFor)
        }
        // For something small the fee is a lot: it is read before the listing is up, not after the sale.
        val sum = SellerSum(scope, items::youReceive)
        scope.launch {
            combine(on, state) { isOn, now ->
                dollarsToCents(now.form.priceAmount)?.takeIf { isOn && now.asksItem && !now.form.isFree && it > 0 }
            }.distinctUntilChanged()
                .collect { cents -> sum.of(cents) { line -> state.update { it.copy(leaves = line) } } }
        }
    }

    /** Only something offered that can be carried away; a listing that was opened without these parts stays without them. */
    private fun askedOf(
        form: ListingComposeFormState,
        count: Int,
    ): Asked? {
        val category = form.category?.takeIf { it == ListingComposeCategory.Goods || it == ListingComposeCategory.Free } ?: return null
        if (isEdit && form.itemRead == null) return null
        return Asked(form.submittedCategory(category), form.item.kind, "${form.title}\n${form.bodyText}".trim(), count)
    }

    private suspend fun readFor(asked: Asked?) {
        val before = last
        last = asked
        if (asked == null) {
            state.update { it.copy(asksItem = false, factList = null, factListFailed = false) }
            return
        }
        val sameCategory = before?.category == asked.category
        state.update { it.copy(asksItem = true, factList = it.factList.takeIf { sameCategory }) }
        // While somebody types, the list isn't read for every letter.
        if (sameCategory && before?.kind == asked.kind && before?.again == asked.again) delay(CALM_MS)
        when (val answer = items.factList(asked.category, asked.kind, asked.text)) {
            is NetworkResult.Success -> state.update { it.copy(factList = answer.data, factListFailed = false) }
            is NetworkResult.Failure -> state.update { it.copy(factListFailed = it.factList == null) }
        }
    }

    fun readAgain() = again.update { it + 1 }

    /** The form of a listing that is edited, with what it says now. */
    fun opened(
        form: ListingComposeFormState,
        listing: ListingDto,
    ): ListingComposeFormState = listing.item?.let { form.withItem(it, listing.category) } ?: form

    private fun ListingComposeFormState.withItem(
        block: ItemBlockDto,
        category: String?,
    ): ListingComposeFormState = ItemDraft.of(block).let { copy(item = it, itemRead = ItemRead(block.factsVersion, category, it)) }

    /** What goes out with a new listing. */
    fun facts(): RawJson? = state.value.run { if (asksItem) form.item.factsBody(factList) else null }

    fun handoff(): RawJson? = state.value.run { if (asksItem) form.item.handoffBody(factList, form.isFree) else null }

    /** What became of the item's part of an edit. */
    sealed interface Saved {
        /** Saved, or there was nothing to save. */
        data object Done : Saved

        /** Another kind of thing: its facts can only be saved together with the category. */
        class WithTheRest(val change: ItemChange) : Saved

        class Refused(val words: String) : Saved
    }

    suspend fun save(
        listingId: String,
        category: String,
    ): Saved {
        val now = state.value
        val read = now.form.itemRead?.takeIf { now.asksItem }
        val change = read?.let { now.form.item.changeFrom(it.draft, now.factList, now.form.isFree) } ?: return Saved.Done
        val alone = category == read.category
        val answer =
            if (alone) {
                items.saveItem(
                    ThingRefDto.listing(listingId),
                    change.over(read.version),
                )
            } else {
                items.item(ThingRefDto.listing(listingId))
            }
        return when (answer) {
            is NetworkResult.Failure ->
                if (answer.error.serverCode == ItemsRepository.LISTING_CHANGED) {
                    changedMeanwhile(listingId, null)
                } else {
                    Saved.Refused(answer.error.message)
                }
            is NetworkResult.Success ->
                when {
                    alone -> {
                        keep(answer.data, read.category)
                        Saved.Done
                    }
                    answer.data.factsVersion != read.version -> changedMeanwhile(listingId, answer.data)
                    else -> Saved.WithTheRest(change)
                }
        }
    }

    /** A correction made elsewhere is never undone without a word: the form shows what is said now. */
    private suspend fun changedMeanwhile(
        listingId: String,
        newest: ItemBlockDto?,
    ): Saved {
        val now = newest ?: (items.item(ThingRefDto.listing(listingId)) as? NetworkResult.Success)?.data
        now?.let { keep(it, state.value.form.itemRead?.category) }
        return Saved.Refused(CHANGED)
    }

    private fun keep(
        block: ItemBlockDto,
        category: String?,
    ) {
        state.update { it.copy(form = it.form.withItem(block, category)) }
        persist()
    }

    private companion object {
        const val CALM_MS = 700L
        const val CHANGED = "The facts or hours were changed somewhere else. They show as they are now: make your change again."
    }
}

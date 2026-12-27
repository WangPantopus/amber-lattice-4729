@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.talk

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.deals.TalkAskDto
import app.pantopus.android.data.api.models.deals.TalkDto
import app.pantopus.android.data.api.models.deals.TalkFormDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.TalkStep
import app.pantopus.android.data.deals.TalkTap
import app.pantopus.android.data.deals.TalksRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/**
 * The first step of a discussion, from a page outside it: "Suggest terms first" on a task, "Suggest a change" on a bid, "Look at
 * it" on a deal's page. Once it is there, [onOpen] goes to it. When the answer got lost, [find] looks for the one it may have
 * begun, by its id.
 */
internal class TalkBeginner(
    private val gigId: () -> String,
    private val talks: TalksRepository,
    saved: SavedStateHandle,
    scope: CoroutineScope,
    private val find: suspend (bidId: String?) -> NetworkResult<String?>,
    onOpen: (talkId: String) -> Unit,
    onStale: (words: String) -> Unit,
) {
    private val tap = TalkTap()

    val writer =
        TalkWriter(
            gigId,
            talks,
            saved,
            scope,
            send = ::begin,
            onSent = { _, went -> (went.talk?.id ?: went.other)?.let(onOpen) },
            onStale = onStale,
        )

    private suspend fun begin(
        writing: Writing,
        step: TalkStep,
    ) = withContext(NonCancellable) {
        val bidId = (writing as? Writing.Offer)?.bidId ?: (writing as? Writing.Ask)?.bidId
        talks.begin(tap, gigId(), bidId, (step as? TalkStep.Offer)?.terms, (step as? TalkStep.Ask)?.about) { lookUp(bidId) }
    }

    private suspend fun lookUp(bidId: String?): NetworkResult<TalkDto?> =
        when (val found = find(bidId)) {
            is NetworkResult.Failure -> found
            is NetworkResult.Success -> found.data?.let { talks.page(gigId(), it) } ?: NetworkResult.Success(null)
        }

    /** A poster's offer on a bid that waits. */
    fun offer(
        bidId: String,
        name: String,
        form: TalkFormDto,
        table: String?,
    ) = writer.open(
        Writing.Offer(
            OFFER + bidId,
            "Suggest a change to $name",
            form,
            poster = true,
            bidId = bidId,
            table = table,
            tableIs = "$name’s bid",
        ),
    )

    /** A question about a bid: only what it leaves open. */
    fun ask(
        bidId: String,
        name: String,
        price: String,
        items: List<TalkAskDto>,
    ) = writer.open(
        Writing.Ask(ASK + bidId, name, "$name’s $price bid doesn’t say ${if (items.size == 1) "this" else "these"} yet.", items, bidId),
    )

    /** A helper's own terms, before there is a bid. */
    fun terms(
        title: String,
        form: TalkFormDto,
    ) = writer.open(Writing.Offer(TERMS, title, form, poster = false))

    companion object {
        const val OFFER = "offer:"
        const val ASK = "ask:"
        const val TERMS = "terms"
    }
}

@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals

import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.ReadPermission
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.dealId
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.gigs.GigAdultAsk
import app.pantopus.android.ui.screens.deals.handle.TermsProblem

/** What became of saving somebody's instructions. */
sealed interface DealSaved {
    data class Done(val dealId: String) : DealSaved

    /** The server can't work with these yet: what to change. */
    data class Problems(val list: List<TermsProblem>) : DealSaved

    /** They have this search already. */
    data class Exists(val dealId: String, val words: String) : DealSaved

    /** Refused, or not heard: the words to show. [changed]: read it again first; [elsewhere]: it was changed on another device. */
    data class Refused(
        val words: String,
        val changed: Boolean = false,
        val elsewhere: Boolean = false,
        val off: Boolean = false,
    ) : DealSaved
}

/** Whether a task has instructions. */
sealed interface LiveDeal {
    data class On(val id: String) : LiveDeal

    data object None : LiveDeal

    data object Unread : LiveDeal
}

/**
 * Reads the terms back from the server and turns on exactly what came back (contract sections 8.1 and 8.2). When no answer
 * comes, the same card is sent on the next try, so two taps can never make two.
 */
class DealSaver(
    private val deals: DealsRepository,
) {
    private var waiting: Triple<DealTermsDto, DealFields?, String>? = null

    suspend fun save(
        role: DealRole,
        terms: DealTermsDto,
        gigId: String? = null,
        ruleId: String? = null,
        revision: Int? = null,
        /** What Pantopus may do, as it was read before: nothing else is ever turned on. */
        agreed: List<String>? = null,
        /** "Repeat this", beside the terms. */
        repeat: DealFields? = null,
    ): DealSaved {
        val again = waiting?.takeIf { it.first == terms && it.second == repeat }?.third
        val card =
            again ?: when (val preview = deals.preview(role, terms, gigId, ruleId, revision, repeat = repeat)) {
                is NetworkResult.Failure -> return refused(preview.error)
                is NetworkResult.Success -> {
                    if (agreed != null && agreed != preview.data.permission) return DealSaved.Refused(PERMISSION_CHANGED, changed = true)
                    preview.data.cardId ?: return DealSaved.Problems(preview.data.found())
                }
            }
        return turnOn(card, terms, repeat)
    }

    /** Exactly what was read on the screen: by its card, or after they said that they are 18. */
    suspend fun turnOn(
        role: DealRole,
        read: DealPreviewResponse,
        terms: DealTermsDto,
        gigId: String? = null,
        ruleId: String? = null,
        revision: Int? = null,
        repeat: DealFields? = null,
    ): DealSaved {
        val card = read.cardId ?: return save(role, terms, gigId, ruleId, revision, agreed = read.permission, repeat = repeat)
        return turnOn(card, terms, repeat)
    }

    /** The instructions a task has now; ones that are over are given anew. */
    suspend fun liveOn(gigId: String): LiveDeal =
        when (val page = deals.compare(gigId)) {
            is NetworkResult.Failure -> LiveDeal.Unread
            is NetworkResult.Success -> page.data.deal?.takeUnless { it.state == "over" }?.let { LiveDeal.On(it.id) } ?: LiveDeal.None
        }

    suspend fun turnOn(
        card: String,
        terms: DealTermsDto = DealTermsDto(),
        repeat: DealFields? = null,
    ): DealSaved =
        when (val saved = deals.save(card)) {
            is NetworkResult.Success -> {
                waiting = null
                DealSaved.Done(saved.data.rule.id)
            }
            is NetworkResult.Failure -> {
                waiting = Triple(terms, repeat, card).takeIf { saved.error.isUnheard }
                refused(saved.error)
            }
        }

    private fun refused(error: NetworkError): DealSaved {
        val existing = error.dealId.takeIf { error.dealCode == "DEAL_EXISTS" }
        return when {
            existing != null -> DealSaved.Exists(existing, error.message)
            error.isUnheard -> DealSaved.Refused(DealWords.UNHEARD)
            else ->
                DealSaved.Refused(
                    error.message,
                    changed = error.dealCode in CHANGED,
                    elsewhere = error.dealCode == ELSEWHERE,
                    off = error == NetworkError.NotFound,
                )
        }
    }

    internal companion object {
        const val ELSEWHERE = "DEAL_CHANGED"
        val CHANGED = setOf(ELSEWHERE, "CARD_EXPIRED", "TERMS_CHANGED")
    }
}

/** The card doesn't hold any more, or something was changed on another device: only another reading helps. */
internal val NetworkError.asksToReadAgain: Boolean get() = dealCode in DealSaver.CHANGED

private const val PERMISSION_CHANGED = "What I may do has changed. Read it once more."

/** What Pantopus may do, never does and shows others, word for word, and what goes first at the same price: a preference can decide it. */
internal val ReadPermission.permission: List<String>
    get() = allowed + never + listOfNotNull(othersSee) + summary.filter { it.label == AT_THE_SAME_PRICE }.map { "${it.label}: ${it.value}" }

/** The summary's row, and the sheets' own. */
internal const val AT_THE_SAME_PRICE = "At the same price"

/** "Morning first", from what was read and agreed to; null: nothing goes first. */
internal fun List<String>.goesFirst(): String? = firstOrNull { it.startsWith("$AT_THE_SAME_PRICE: ") }?.removePrefix("$AT_THE_SAME_PRICE: ")

/** Everything is right but that they haven't said yet that they are 18: that is asked with the tap that turns it on. */
internal val DealPreviewResponse.asksOnlyAge: Boolean
    get() = problems.isNotEmpty() && problems.all { it.code == GigAdultAsk.ADULT_CONFIRM_NEEDED }

internal fun DealPreviewResponse.found(): List<TermsProblem> = problems.map { TermsProblem(it.field, it.line) }

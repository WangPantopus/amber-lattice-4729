@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals

import app.pantopus.android.data.api.models.deals.AskedTaskDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.ItemGoalTermsDto

/**
 * What a card of the assistant's was filled with, on its way to the sheet or the composer it opens. A limit is only theirs, so
 * it is handed over here and never in an address, and only to the page this tap opens.
 */
object AskedInChat {
    /** Terms for a task or for work; [said] are the names of those that came from their words. */
    class Work(
        val terms: DealTermsDto,
        val said: List<String>,
        /** The time in [terms] was picked by hand: it stays, though nobody said it in the chat. */
        val keepsUntil: Boolean = false,
    )

    class Item(val terms: ItemGoalTermsDto, val said: List<String>)

    /** A task that isn't posted yet, with its instructions as the card showed them. */
    class Task(
        val task: AskedTaskDto,
        val terms: DealTermsDto,
        /** What Pantopus may do, as it was read on the card: nothing else is turned on without another look. */
        val agreed: List<String>,
        /** "Adjust preferences": the short sheet opens over the composer. */
        val opensSheet: Boolean,
        val said: List<String> = emptyList(),
    )

    private class Waiting(val page: String, val what: Any, val since: Long)

    private var waiting: Waiting? = null

    const val FIND_ITEM = "find-item"
    const val FIND_WORK = "find-work"
    const val COMPOSER = "composer"

    fun handleIt(gigId: String) = "handle:$gigId"

    fun give(
        page: String,
        what: Any,
    ) {
        waiting = Waiting(page, what, System.currentTimeMillis())
    }

    /** Whatever waits is gone after this: another page never finds it. */
    private fun take(page: String): Any? =
        waiting?.also { waiting = null }?.takeIf { it.page == page && System.currentTimeMillis() - it.since < SOON }?.what

    fun item(): Item? = take(FIND_ITEM) as? Item

    fun work(page: String): Work? = take(page) as? Work

    fun task(): Task? = take(COMPOSER) as? Task

    private const val SOON = 15_000L
}

/**
 * "You said so", beside a field that their words in the chat filled in, until it is changed (19-short-sheet-contract.md, section 1).
 * The names that are left also go with the next preview.
 */
internal const val YOU_SAID_SO = "You said so"

internal fun List<String>.from(field: String): String? = YOU_SAID_SO.takeIf { field in this }

/** Without the fields that have another value now. */
internal fun List<String>.without(vararg changed: Pair<String, Boolean>): List<String> {
    val gone = changed.filter { it.second }.map { it.first }
    return filterNot { it in gone }
}

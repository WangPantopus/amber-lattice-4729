@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.runtime.Immutable
import app.pantopus.android.data.api.models.deals.AskedTaskDto
import app.pantopus.android.data.api.models.deals.DealProblemDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.data.api.models.deals.ReadPermission

/**
 * What a `deal_start` card has beside an action card's envelope (docs/product/deal-agent/19-short-sheet-contract.md, section 3):
 * what Pantopus would do for one of the four roles, with the whole permission. Nothing of it starts from the chat's words.
 */
@Immutable
data class ChatAIDealCard(
    /** `buyer`, `helper`, `poster` or `seller`. */
    val role: String,
    /** "Here's what I'll do." */
    val lead: String,
    override val allowed: List<String>,
    override val never: List<String>,
    override val othersSee: String?,
    /** "This includes private matches near you." */
    val privateLine: String?,
    val endsLine: String?,
    /** "Adjust preferences" */
    val adjustLabel: String,
    /** Help for something that isn't posted yet: the card has no button of its own then, but leads to the composer. */
    val task: Task? = null,
    /** The card's own lines: what was understood, with what goes first at the same price. */
    override val summary: List<LabeledValueDto> = emptyList(),
) : ReadPermission {
    /** The composer's start, and what was said for the instructions that go with it. */
    @Immutable
    data class Task(
        /** "Review task" */
        val label: String,
        val task: AskedTaskDto,
        val terms: DealTermsDto,
        val said: List<String>,
    ) {
        override fun toString(): String = "Task"
    }

    /** The preview's own card is in the button's request. */
    override val cardId: String? get() = null
    override val problems: List<DealProblemDto> get() = emptyList()

    override fun toString(): String = "ChatAIDealCard($role)"
}

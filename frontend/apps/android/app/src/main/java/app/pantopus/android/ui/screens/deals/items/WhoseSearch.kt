@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.HomeSearchThereDto
import app.pantopus.android.data.api.models.deals.HouseholdDto
import app.pantopus.android.ui.screens.compose.listing.ComesIntoView
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone

/*
 * A search of the whole home (docs/product/deal-agent/11-household-search-contract.md; drawings 46 to 48). It is drawn only from
 * what the server sent: for somebody who lives alone there is nothing here, and no empty place says so.
 */

/** "Whose search is it?" On its owner's own page a tap does it at once. */
@Composable
internal fun WhoseSearch(
    household: HouseholdDto,
    /** What became of a tap here. */
    said: String? = null,
    /** `null` while nobody can tap: it is being sent, or the phone is offline. */
    onShare: ((shared: Boolean) -> Unit)?,
) {
    if (household.options.isEmpty()) return
    DealGroup(Modifier.testTag("home.whose")) {
        DealLabel("Whose search is it?")
        household.options.forEach { one ->
            DealChoice(
                one.title,
                one.line,
                chosen = one.id == household.choice,
                onChoose = { if (one.id != household.choice) onShare?.invoke(one.id == HouseholdDto.HOME) },
                modifier = Modifier.testTag("home.whose.${one.id}").grayUnless(one.offered),
                enabled = one.offered && onShare != null,
                radio = true,
            )
            if (!one.offered) one.why?.let { DealNote(it, Modifier.testTag("home.whose.why")) }
        }
        said?.let { HomeSaid(it) }
        household.joinedLine?.let { DealNote(it, Modifier.testTag("home.joined")) }
    }
}

/** What became of the choice, where it can be seen: it is theirs alone again, or why it stands as it does. */
@Composable
internal fun HomeSaid(words: String) =
    ComesIntoView(there = true) {
        val place = Modifier.testTag("home.said")
        if (words == JUST_YOURS) DealCard(words, null, place, tone = DealTone.Good, live = true) else DealSaid(words, place)
    }

/** They follow a shared one already (47B): it is said over the terms, and nothing is asked. */
@Composable
internal fun FollowedAlready(
    there: HomeSearchThereDto,
    onOpen: (id: String) -> Unit,
) = DealCard(
    there.title,
    listOfNotNull(there.line, there.open?.label?.let { "$it ›" }).joinToString(" "),
    Modifier.testTag("home.followed"),
    tone = DealTone.Info,
    onClick = { onOpen(there.id) },
)

/** Somebody at home shared a search for the same kind of thing (47A): a step of its own before the terms. Neither way is chosen. */
@Composable
internal fun SomebodyIsLooking(
    there: HomeSearchThereDto,
    chosen: String?,
    working: Boolean,
    problem: String?,
    onChoose: (String) -> Unit,
    onContinue: () -> Unit,
    onNotNow: () -> Unit,
) {
    DealHeading(there.title, Modifier.testTag("home.there"))
    DealCard(there.name, there.line)
    DealGroup {
        there.options.forEach { way ->
            DealChoice(
                way.title,
                way.line,
                chosen = way.id == chosen,
                onChoose = { onChoose(way.id) },
                modifier = Modifier.testTag("home.there.${way.id}"),
                enabled = !working,
                radio = true,
            )
        }
        there.note?.let { DealNote(it) }
    }
    problem?.let { DealSaid(it, Modifier.testTag("home.there.problem")) }
    DealButtons(
        DealAction("Continue", onContinue, enabled = chosen != null, busy = working, tag = "home.there.continue"),
        quiet = DealAction("Not now", onNotNow, enabled = !working, tag = "home.there.notNow"),
        why = "Choose one first.".takeIf { chosen == null },
    )
}

/** A choice that can't be made now looks like it; its reason stands under it at full strength. */
internal fun Modifier.grayUnless(offered: Boolean): Modifier = if (offered) this else alpha(GRAY)

private const val GRAY = 0.5f

/** What a page says when somebody could see this no longer, whatever the reason. */
internal const val NOT_HERE_ANY_MORE = "This isn’t here any more."

/** After "Just mine". */
internal const val JUST_YOURS = "Just yours now. Nobody at home sees it any more."

/** The search runs, but it couldn't be shared: whoever else lived there moved out meanwhile. */
internal const val ONLY_YOURS = "This is just yours. Nobody else lives at this home on Pantopus."

/** What the page of a search opens with once its form is closed: said there once. */
internal object GoalSaid {
    private var words: Pair<String, String>? = null

    fun handOver(
        dealId: String,
        said: String,
    ) {
        words = dealId to said
    }

    fun take(dealId: String): String? = words?.also { words = null }?.takeIf { it.first == dealId }?.second
}

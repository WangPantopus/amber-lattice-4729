@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.gig

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.deals.RequirementOfferDto
import app.pantopus.android.data.api.models.deals.RequirementPickDto
import app.pantopus.android.data.api.models.deals.SuggestionDto
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.handle.MustRow
import app.pantopus.android.ui.screens.deals.learning.FromMemory
import app.pantopus.android.ui.screens.deals.learning.LocalPreferenceLink
import app.pantopus.android.ui.screens.deals.learning.rememberPreferenceTrip

/*
 * "What must the job include?" (docs/product/deal-agent/02-pilot-contract.md, section 3; drawing 11), for both ways to write
 * a task. The rows are the server's list for the category; a tap decides, and nothing typed can add one.
 */

/** Who brings or does each thing that was picked, by its key: "helper" or "poster". In the list's own order. */
typealias Includes = Map<String, String>

data class IncludesUi(
    /** The category's list; null while it is read. */
    val offers: List<RequirementOfferDto>? = null,
    val most: Int = MOST_INCLUDES,
    val failed: Boolean = false,
    /** What may be remembered for the next one of this kind (`deal_learning`). */
    val suggestion: SuggestionDto? = null,
) {
    /** There is a list to choose from, or there may be one. */
    val applies: Boolean get() = offers == null || offers.isNotEmpty()

    /** Rows the task's words named. */
    val named: Includes get() = offers.orEmpty().filter { it.picked }.associate { it.key to RequirementPickDto.BY_HELPER }

    /** What stands over the list: whose doing the ticked rows are. */
    val lead: String
        get() {
            val ticked = offers?.filter { it.picked }
            return when {
                ticked == null || ticked.any { it.fromMemory == null } -> "I ticked what your description names. Tap to change it."
                ticked.isNotEmpty() -> "I ticked what you let me remember. Tap to change it."
                else -> "Tap what the job needs."
            }
        }

    /** What the helper is asked for, as the one sheet lists it. */
    fun asked(picks: Includes?): List<MustRow> =
        offers.orEmpty().filter {
            picks?.get(it.key) == RequirementPickDto.BY_HELPER
        }.map { MustRow(it.key, it.label, it.short, it.core, supply = it.kind == "supply") }

    /** How a picked row reads for everyone. */
    fun labels(picks: Includes?): List<String> =
        offers.orEmpty().filter { picks?.containsKey(it.key) == true }.map { offer ->
            if (picks?.get(offer.key) == RequirementPickDto.BY_POSTER) "You have: ${offer.posterLabel ?: offer.label}" else offer.label
        }

    companion object {
        const val MOST_INCLUDES = 6
    }
}

/** The rows that a tap changed. */
internal fun Includes.changedFrom(before: Includes): Set<String> = (keys + before.keys).filter { this[it] != before[it] }.toSet()

/**
 * Rows they tapped ([own]) are theirs, ticked or not. The others follow the task's words and what is remembered now, as far as there
 * is room: a row that was ticked from memory goes when its preference does, or when the words decline it.
 */
internal fun Includes.following(
    list: IncludesUi,
    own: Set<String>,
): Includes {
    val offers = list.offers.orEmpty()
    val mine = offers.map { it.key }.filter { it in own && it in this }
    val named = list.named.keys.filter { it !in own }.take((list.most - mine.size).coerceAtLeast(0))
    return offers.map { it.key }.filter { it in mine || it in named }
        .associateWith { this[it] ?: RequirementPickDto.BY_HELPER }
}

internal fun Includes.toggled(offer: RequirementOfferDto): Includes =
    if (offer.key in this) this - offer.key else this + (offer.key to RequirementPickDto.BY_HELPER)

/** "I have them": the poster has it themself, or the helper brings it after all. */
internal fun Includes.supplierChanged(offer: RequirementOfferDto): Includes {
    val now = this[offer.key] ?: return this
    return this + (offer.key to if (now == RequirementPickDto.BY_POSTER) RequirementPickDto.BY_HELPER else RequirementPickDto.BY_POSTER)
}

/** What goes out with the task; null while the switch is off, so an answer never carries a field it doesn't know. */
internal fun Includes?.toPicks(): List<RequirementPickDto>? =
    this?.takeIf { DealSwitches.isScopeOn }?.map { (key, by) -> RequirementPickDto(key, by) }

/** "key:by", for the form's own copy of itself. */
internal fun Includes.toWords(): ArrayList<String> = ArrayList(map { (key, by) -> "$key:$by" })

internal fun includesFrom(words: List<String>): Includes = words.associate { it.substringBefore(':') to it.substringAfter(':') }

/** One card for each thing a job of this kind can include. */
@Composable
internal fun IncludesFields(
    ui: IncludesUi,
    picks: Includes,
    onChange: (Includes) -> Unit,
    onRetry: () -> Unit,
) {
    val offers = ui.offers
    val onPreference = rememberPreferenceTrip(LocalPreferenceLink.current, onReturn = onRetry)
    when {
        ui.failed -> DealCouldntLoad(onRetry)
        offers == null -> CareRowsPlaceholder(rows = 5)
        else ->
            DealGroup {
                val full = picks.size >= ui.most
                offers.forEach { offer ->
                    val by = picks[offer.key]
                    val owned = by == RequirementPickDto.BY_POSTER
                    DealChoice(
                        if (owned) offer.posterLabel ?: offer.label else offer.label,
                        null,
                        chosen = by != null,
                        onChoose = { onChange(picks.toggled(offer)) },
                        modifier = Modifier.testTag("gigIncludes.${offer.key}"),
                        kind = ChoiceKind.Toggle,
                        enabled = by != null || !full,
                        below = offer.below(by, owned, onPreference) { onChange(picks.supplierChanged(offer)) },
                    )
                }
                if (full && offers.size > ui.most) DealNote("Choose up to ${DealWords.number(ui.most)}.")
                DealCard(
                    "Helpers answer each one",
                    "They say included, not included or unsure. Notes don’t count as a yes.",
                    Modifier.testTag("gigIncludes.note"),
                    tone = DealTone.Info,
                )
            }
    }
}

/** Who brings it, and that a remembered preference ticked it (68B). */
private fun RequirementOfferDto.below(
    by: String?,
    owned: Boolean,
    onPreference: ((memoryId: String) -> Unit)?,
    onSupplier: () -> Unit,
): (@Composable () -> Unit)? {
    val memory = fromMemory
    if (by == null || (posterLabel == null && memory == null)) return null
    return {
        Column {
            if (posterLabel != null) SupplierLine(this@below, owned, onSupplier)
            memory?.let {
                val place = Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp)
                FromMemory(it.line, it.memoryId, onPreference, place.testTag("gigIncludes.$key.memory"))
            }
        }
    }
}

/** Several things ("a rake and bags") are "them". */
private val SEVERAL = Regex("""\band\b|\b[a-z]{3,}s\b""")

/** Who brings it, and the way to say it is the other. */
@Composable
private fun SupplierLine(
    offer: RequirementOfferDto,
    owned: Boolean,
    onChange: () -> Unit,
) {
    val it = if (SEVERAL.containsMatchIn(offer.label.lowercase().substringAfter(' '))) "them" else "it"
    val now = if (owned) "You have $it." else "The helper brings $it."
    val other = if (owned) "The helper brings $it" else "I have $it"
    Row(modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp)) {
        DealNoteAction(now, other, onChange, Modifier.testTag("gigIncludes.${offer.key}.by"), saidAs = "$now Change to: $other")
    }
}

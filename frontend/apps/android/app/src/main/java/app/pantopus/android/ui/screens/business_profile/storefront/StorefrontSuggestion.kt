@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.PriceMove
import app.pantopus.android.data.orders.StorefrontBag
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.theme.PantopusColors

/**
 * What a link of Pantopus's own suggestion adds (`source=assistant`; docs/product/autopilot-v2/14-ordering-contract.md,
 * section 5): the shop's place it was for, and the price it said.
 */
data class SuggestedOrder(
    val placeId: String? = null,
    val seenCents: Int? = null,
)

/** Where such a link leads on the shop's page as it sells now. */
sealed interface SuggestedStep {
    /** What couldn't be had as it was suggested, in a sentence; null when all of it can. */
    val missing: String?

    /** The thing needs a choice first. */
    data class Choose(
        val item: StorefrontItem,
        override val missing: String? = null,
    ) : SuggestedStep

    data class Bag(
        val lines: List<BagLine>,
        /** Null with only a part of it: the price was for all of it. */
        val seenCents: Int?,
        override val missing: String?,
        /** Of an earlier order: what costs something else by now. */
        val priceMove: PriceMove? = null,
    ) : SuggestedStep

    /** Nothing of it can be ordered: the menu. */
    data class Menu(
        override val missing: String?,
    ) : SuggestedStep
}

/** The ids of the things [this] is about. */
internal fun StorefrontOpening.wantedIds(): List<String> =
    again?.map { it.itemId } ?: if (prefill == null) listOfNotNull(itemId) else StorefrontPrefill.ids(prefill)

internal fun StorefrontContent.suggestedStep(opening: StorefrontOpening): SuggestedStep =
    if (opening.prefill == null && opening.again == null) stepForOne(opening) else stepForBag(opening)

private fun StorefrontContent.named(id: String): StorefrontItem? = items.firstOrNull { it.id.equals(id, ignoreCase = true) }

private fun StorefrontContent.stepForOne(opening: StorefrontOpening): SuggestedStep {
    val wanted = opening.wantedIds().firstOrNull() ?: return SuggestedStep.Menu(null)
    val item = named(wanted)
    // Sold out, its own sheet says so, and what can be done.
    return if (item != null && (item.canAdd || item.isSoldOut)) SuggestedStep.Choose(item) else SuggestedStep.Menu(notAvailable(item))
}

private fun StorefrontContent.stepForBag(opening: StorefrontOpening): SuggestedStep {
    // A list that can't be read asks for nothing, and the page opens as it would without.
    val wanted = opening.wantedIds().distinct().ifEmpty { return SuggestedStep.Menu(null) }
    val lines = opening.again?.mapNotNull(::asSoldNow) ?: StorefrontPrefill.lines(opening.prefill, items)
    val gone = wanted.filter { id -> lines.none { it.itemId.equals(id, ignoreCase = true) } }
    val lost = gone.singleOrNull()?.let(::named)
    // Still sold, only its choices changed: the person chooses, and what they had in the bag stays. Sold out, and all of it was this: its own
    // sheet says so and what can be done, not a word that fades.
    val opens = lost != null && (lost.isSoldOut || (lost.canAdd && lost.choices.isNotEmpty()))
    if (lines.isEmpty() && lost != null && opens) return SuggestedStep.Choose(lost)
    val missing = if (gone.isEmpty()) null else missingWords(gone, opening.again.orEmpty())
    if (lines.isEmpty()) return SuggestedStep.Menu(missing)
    return SuggestedStep.Bag(lines, opening.suggested?.seenCents.takeIf { gone.isEmpty() }, missing, movedSince(opening.again.orEmpty()))
}

private fun StorefrontItem.offers(optionIds: List<String>): Boolean =
    choices.flatMap { it.options.orEmpty() }.map { it.id }.containsAll(optionIds)

/** An earlier order's thing as it is sold now; null when it isn't. Choices it has no more stay: the bag offers "Choose again". */
private fun StorefrontContent.asSoldNow(line: BagLine): BagLine? {
    val item = named(line.itemId)?.takeIf { it.canAdd } ?: return null
    if (item.offers(line.optionIds)) return item.line(line.optionIds.toSet(), line.note.orEmpty(), line.quantity)
    return line.copy(name = item.name, unitCents = item.priceCents ?: line.unitCents, imageUrl = item.imageUrl)
}

/** Which of an earlier order's things have another price by now, options included; null when none has. */
private fun StorefrontContent.movedSince(then: List<BagLine>): PriceMove? {
    val moved =
        then.mapNotNull { was ->
            val now = asSoldNow(was)?.takeIf { named(was.itemId)?.offers(was.optionIds) == true } ?: return@mapNotNull null
            val before = was.unitCents + was.modifiersCents
            val cents = now.unitCents + now.modifiersCents
            if (cents == before) null else "${now.name} is ${MoneyText.money(cents)}" to MoneyText.money(before)
        }
    val (first, before) = moved.firstOrNull() ?: return null
    if (moved.size == 1) return PriceMove("$first now", "It was $before when you ordered it.")
    return PriceMove("${moved.size} prices changed since you ordered", moved.joinToString(" ") { (now, was) -> "$now, it was $was." })
}

/** What can't go in the bag as the link asks, by name where the shop still shows it, or where the earlier order ([then]) had one. */
private fun StorefrontContent.missingWords(
    gone: List<String>,
    then: List<BagLine>,
): String {
    val changed = gone.mapNotNull(::named).filter { it.canAdd }.map { it.name }
    val (over, out) = gone.mapNotNull(::named).filter { it.isSoldOut }.partition { it.batch?.isOpen == false }
    val off =
        gone.mapNotNull { id ->
            val item = named(id)
            if (item?.canAdd == true || item?.isSoldOut == true) null else item?.name ?: then.firstOrNull { it.itemId == id }?.name
        }
    val unnamed = gone.size - changed.size - over.size - out.size - off.size
    val soldOut = if (out.isEmpty()) null else "${listed(out.map { it.name })} ${if (out.size > 1) "are" else "is"} sold out right now."
    // A batch whose orders closed, or were stopped, didn't run out.
    val closed = if (over.isEmpty()) null else "${listed(over.map { it.name })} can't be ordered right now."
    val lost =
        when {
            off.isNotEmpty() -> "${listed(off, unnamed)} ${if (off.size + unnamed > 1) "aren't" else "isn't"} available any more."
            unnamed > 1 -> "$unnamed of those things aren't available any more."
            unnamed == 1 && gone.size > 1 -> "One of those things isn't available any more."
            unnamed == 1 -> notAvailable(null)
            else -> null
        }
    val other =
        when (changed.size) {
            0 -> null
            1 -> "${changed.single()} has other choices now. Add it from the menu."
            else -> "${listed(changed)} have other choices now. Add them from the menu."
        }
    return listOfNotNull(soldOut, closed, lost, other).joinToString(" ")
}

/** "Jam", "Jam and eggs", "Jam, eggs and 2 more": the first three by name, the rest counted. */
private fun listed(
    things: List<String>,
    unnamed: Int = 0,
): String {
    val rest = (things.size - NAMED).coerceAtLeast(0) + unnamed
    val shown = things.take(NAMED) + listOfNotNull("$rest more".takeIf { rest > 0 })
    return if (shown.size > 1) "${shown.dropLast(1).joinToString(", ")} and ${shown.last()}" else shown.single()
}

private const val NAMED = 3

/** Sold out it still has its name; off the menu it can't be read any more. */
private fun notAvailable(item: StorefrontItem?): String = "${item?.name ?: "That"} isn't available any more."

/** The place it was found at, while the shop still offers it for pickup. */
internal fun StorefrontContent.placeOf(suggested: SuggestedOrder?): String? = places.places.firstOrNull { it.id == suggested?.placeId }?.id

/**
 * The place [thing] goes into the bag with: the one the suggestion was about, for what it named, and for anything when it
 * named nothing ("Order from them"). Null: the shop's own first place.
 */
internal fun StorefrontContent.placeFor(
    thing: StorefrontItem,
    opening: StorefrontOpening,
): String? {
    val wanted = opening.wantedIds()
    return placeOf(opening.suggested).takeIf { wanted.isEmpty() || wanted.any { it.equals(thing.id, ignoreCase = true) } }
}

/** What they had in the bag stays unless they say so. */
@Composable
internal fun ReplaceBagDialog(
    bag: StorefrontBag,
    businessName: String,
    onReplace: () -> Unit,
    onKeep: () -> Unit,
) = AlertDialog(
    onDismissRequest = onKeep,
    containerColor = PantopusColors.appSurface,
    modifier = Modifier.testTag("bag.replace"),
    title = { Text("Replace your bag?") },
    text = { Text("You have ${bag.count} ${if (bag.count == 1) "thing" else "things"} from $businessName in it.") },
    confirmButton = {
        TextButton(onClick = onReplace, modifier = Modifier.testTag("bag.replace.yes")) {
            Text("Replace", color = PantopusColors.primary700)
        }
    },
    dismissButton = {
        TextButton(onClick = onKeep, modifier = Modifier.testTag("bag.replace.no")) { Text("Keep mine", color = PantopusColors.appText) }
    },
)

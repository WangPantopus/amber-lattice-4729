@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.mailbox.cards

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailbox.CardFreeAllowance
import app.pantopus.android.data.api.models.mailbox.HolidayCardsResponse
import app.pantopus.android.data.api.models.mailbox.StampBalance
import app.pantopus.android.ui.theme.Spacing

/**
 * What Write on the back says about a photo or voice greeting and the stamps it needs. [buyStamp]: the buttons open the
 * stamp books, and [needsStampLine] says why; [freeHint]: one quiet line under them while free photo cards are left.
 */
internal data class CardMediaWords(
    val buyStamp: Boolean,
    val needsStampLine: String = MEDIA_NEEDS_BOUGHT_STAMP,
    val freeHint: String? = null,
    /** The same for the photo alone: false while the card may go by link, where a photo needs no stamp. */
    val photoBuysStamp: Boolean = buyStamp,
)

/** What a card by link costs its sender (`link_free`): the same words on the web and iPhone. */
internal const val LINK_IS_FREE = "A card you send by link is free."

/** With no stamp left: what still goes (`link_free`). */
internal const val OUT_BUT_BY_LINK = "You’re out of stamps. A card by link is still free."

/**
 * This card goes by link with no greeting on it, so it takes no stamp whatever is left (founder, 2026-12-23, "Yes, links
 * free"). Its sender's own photo on it needs none either; a voice greeting does, as on any card.
 */
internal fun HolidayCardsResponse.goesFree(form: SendCardForm): Boolean = linkFree && form.to is CardRecipient.Link && form.voice == null

/**
 * The stamps left, and "Buy stamps", don't stand over a card that takes none: once it goes by link, and while the link's
 * envelope is being named.
 */
internal fun HolidayCardsResponse.hidesStamps(form: SendCardForm): Boolean =
    goesFree(form) || (linkFree && form.step == SendCardStep.To && form.byLink)

/**
 * A photo needs no stamp here: the card goes by link, or it isn't known yet who it's for. One we deliver with a photo on
 * it says what it needs before it's sent.
 */
internal fun HolidayCardsResponse.photoGoesFree(form: SendCardForm): Boolean =
    linkFree && (form.to == null || form.to is CardRecipient.Link)

/**
 * What is free by link, under the photo and greeting: said for a link, and, when no free or bought stamp covers a photo
 * ([needsBought]), before it's known who the card is for. Null: the lines from before.
 */
internal fun HolidayCardsResponse.linkMediaLine(
    to: CardRecipient?,
    needsBought: Boolean,
): String? =
    when {
        !linkFree -> null
        to is CardRecipient.Link ->
            "On a card by link your photo is free. A voice greeting ${if (needsBought) "needs a bought stamp" else "takes a stamp"}."
        to == null && needsBought ->
            "By link, your photo is free. If we deliver the card, a photo or voice greeting needs a bought stamp."
        else -> null
    }

/**
 * [CardMediaWords] for this read of `GET /cards`, the stamps left ([stamps], once read) and the card's people. Without
 * `improved`, as before: the buttons open the stamp books while `media.bought_stamp` says "buy". With it (cards-next
 * Wave 2): the first `media.free_allowance.limit` cards with a photo or greeting need no bought stamp; with free ones
 * left but no stamp of any kind (fix 4) the buttons open the stamp books with the line from before; with at least one
 * stamp and no bought one, the free line shows, as on the web and iPhone.
 */
internal fun HolidayCardsResponse.mediaWords(
    stamps: StampBalance?,
    form: SendCardForm,
): CardMediaWords {
    val words = deliveredMediaWords(stamps, form)
    val byLink = linkMediaLine(form.to, words.buyStamp)
    return words.copy(
        needsStampLine = byLink ?: words.needsStampLine,
        freeHint = byLink ?: words.freeHint,
        photoBuysStamp = words.buyStamp && !photoGoesFree(form),
    )
}

/** [mediaWords] for a card we deliver. */
private fun HolidayCardsResponse.deliveredMediaWords(
    stamps: StampBalance?,
    form: SendCardForm,
): CardMediaWords {
    val toBuy = postageEnabled && media?.boughtStamp?.toBuy == true
    val free = media?.freeAllowance?.takeIf { improved && postageEnabled && it.limit > 0 } ?: return CardMediaWords(toBuy)
    val stampsLeft = stamps?.available ?: this.stamps?.available ?: 0
    val boughtLeft = stamps?.paidRemaining ?: this.stamps?.paidRemaining ?: 0
    return when {
        free.remaining <= 0 ->
            CardMediaWords(toBuy, "You’ve used your ${free.limit} free photo or voice cards. Adding more uses a bought stamp.")
        stampsLeft == 0 -> CardMediaWords(buyStamp = true)
        boughtLeft > 0 -> CardMediaWords(toBuy)
        else -> CardMediaWords(toBuy, freeHint = freeHint(free, form))
    }
}

/** The free photo cards line: how many are left, and what a list needs beyond them. */
private fun freeHint(
    free: CardFreeAllowance,
    form: SendCardForm,
): String {
    val count = (form.to as? CardRecipient.Several)?.entries?.size ?: 1
    return when {
        count > free.remaining -> {
            val need = count - free.remaining
            "You have ${free.remaining} free photo or voice ${cards(free.remaining)} left. This list of $count will need " +
                "$need bought ${if (need == 1) "stamp" else "stamps"}."
        }
        free.remaining == free.limit -> "Your first ${free.limit} cards with a photo or voice greeting are free."
        else -> "${free.remaining} free photo or voice ${cards(free.remaining)} left — after that, they use a bought stamp."
    }
}

private fun cards(count: Int): String = if (count == 1) "card" else "cards"

/** The free photo cards line under "Add a photo" and "Record a greeting" (cards-next Wave 2). */
@Composable
internal fun MediaFreeHint(text: String) {
    Text(
        text,
        fontSize = 13.sp,
        color = DeskInk.quiet,
        modifier = Modifier.padding(top = Spacing.s2).testTag("sendCardMediaFreeHint"),
    )
}

/**
 * The card's photo or greeting spends a bought stamp (cards-next Wave 2): with the improvements, once the server asks for
 * one again (`media.bought_stamp` is left out while free photo cards are left). Off: false, so the line is as before.
 */
internal fun HolidayCardsResponse.mediaSpendsBoughtStamp(form: SendCardForm): Boolean =
    improved && form.carriesMedia && !goesFree(form) && media?.boughtStamp != null

/** Of [count] cards on a list, those whose photo or greeting spends a bought stamp: the ones past the free photo cards. */
internal fun HolidayCardsResponse.mediaBoughtCards(
    form: SendCardForm,
    count: Int,
): Int = if (!improved || !form.carriesMedia) 0 else maxOf(0, count - (media?.freeAllowance?.remaining ?: 0))

private val SendCardForm.carriesMedia: Boolean get() = photo != null || voice != null

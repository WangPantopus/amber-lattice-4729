package app.pantopus.android.data.orders

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import app.pantopus.android.data.api.models.orders.OrderPreviewItemDto
import app.pantopus.android.data.auth.AuthRepository
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import javax.inject.Inject
import javax.inject.Singleton

private val Context.storefrontBags by preferencesDataStore(name = "storefront_bags")

/** One thing in a bag: the item, what was chosen on it, and how many. Its price is only what the page last said. */
@JsonClass(generateAdapter = true)
data class BagLine(
    val itemId: String,
    val name: String,
    val unitCents: Int,
    val modifiersCents: Int = 0,
    val optionIds: List<String> = emptyList(),
    /** "16 oz, Oat milk". */
    val modifiersSummary: String? = null,
    val note: String? = null,
    val quantity: Int = 1,
    val imageUrl: String? = null,
) {
    /** The same item with the same choices and note is the same line. */
    val key: String get() = listOf(itemId, optionIds.sorted().joinToString("+"), note.orEmpty()).joinToString("|")

    val totalCents: Int get() = (unitCents + modifiersCents) * quantity
}

/** "Saturday harvest box is $42.00 now", and what it was: said of an earlier order's things in the bag again. */
@JsonClass(generateAdapter = true)
data class PriceMove(
    val title: String,
    val line: String? = null,
)

/** What a person is about to order from one business, kept on this phone until it is ordered or emptied. */
@JsonClass(generateAdapter = true)
data class StorefrontBag(
    val lines: List<BagLine> = emptyList(),
    /** A clipped mail coupon brought here ("Order on Pantopus"); the server says what it takes off. */
    val offerDeliveryId: String? = null,
    /** A coupon's printed code, typed in the bag. */
    val couponCode: String? = null,
    /** A punch-card reward comes off this bag; never beside a coupon. */
    val useReward: Boolean = false,
    /** A gift card the person holds, to pay with. The code of one they don't is never kept on the phone. */
    val giftCardId: String? = null,
    val note: String = "",
    /** Where the person found the business (wire contract `way_in`). */
    val wayIn: String? = null,
    /** The server's word that it showed them the business that way ([ShownMarks]): the order sends it. Kept with the bag, as the app may be closed first. */
    val originMarks: List<String>? = null,
    /** The location chosen to pick it up at; null until someone chooses. */
    val locationId: String? = null,
    /** The start of the pickup time they chose, or that a link brought: it stays, also when it is gone, until they say otherwise. */
    val pickupAt: String? = null,
    /** Brought out to the car, where the shop does that. */
    val toCar: Boolean = false,
    /** Brought by the shop. Only that: where to isn't kept on the phone. */
    val delivers: Boolean = false,
    /** Sent by a carrier. Only that, too. */
    val ships: Boolean = false,
    /** What Pantopus said this bag costs when it suggested it, until something in it changes. */
    val seenCents: Int? = null,
    /** What costs more or less than when it was ordered before ("Order again"), until something in it changes. */
    val priceMove: PriceMove? = null,
    /** They count on a coupon here: an offer brought them, or one came off this bag. Until they take it off themselves. */
    val expectsLess: Boolean = false,
    /** What they said yes to without their coupon: that total, place and pickup time. Anything else is asked again. */
    val agreedTo: String? = null,
    val at: Long = 0,
) {
    val count: Int get() = lines.sumOf { it.quantity }
    val subtotalCents: Int get() = lines.sumOf { it.totalCents }
    val isEmpty: Boolean get() = lines.isEmpty()

    /**
     * What would be ordered with it, in short: the things in it and how many of each, however they are ordered, where, its coupon, reward,
     * gift card and note.
     */
    val contents: String
        get() {
            val parts =
                listOf(
                    lines.map { "${it.quantity}x${it.key}" }.sorted(),
                    locationId,
                    offerDeliveryId,
                    couponCode,
                    useReward,
                    giftCardId,
                    note.trim(),
                )
            // The car is only named when it is chosen, so that an order an app from before this sent is still known by its bag.
            val how =
                when {
                    ships -> "shipping"
                    delivers -> "delivery"
                    else -> "car".takeIf { toCar }
                }
            return (parts + listOfNotNull(how)).hashCode().toString()
        }

    fun adding(line: BagLine): StorefrontBag {
        val same = lines.firstOrNull { it.key == line.key } ?: return copy(lines = lines + line, seenCents = null, priceMove = null)
        val merged = line.copy(quantity = (same.quantity + line.quantity).coerceAtMost(MAX_QUANTITY))
        return copy(lines = lines.map { if (it.key == line.key) merged else it }, seenCents = null, priceMove = null)
    }

    /**
     * Another coupon, from an offer or by its code; none is their own choice to pay without one. One thing comes off an order: a
     * coupon puts a reward back on its card.
     */
    fun withCoupon(
        deliveryId: String? = null,
        code: String? = null,
    ): StorefrontBag =
        copy(
            offerDeliveryId = deliveryId,
            couponCode = code,
            useReward = useReward && deliveryId == null && code == null,
            expectsLess = deliveryId != null || (expectsLess && code != null),
            agreedTo = null,
        )

    /** Their coupon went somewhere else before the order was in. They still count on it. */
    fun losingCoupon(): StorefrontBag = copy(offerDeliveryId = null, couponCode = null, expectsLess = true, agreedTo = null)

    /** [delta] more or fewer of one line; none left takes it out. */
    fun stepping(
        key: String,
        delta: Int,
    ): StorefrontBag =
        copy(
            seenCents = null,
            priceMove = null,
            lines =
                lines.mapNotNull { line ->
                    if (line.key != key) return@mapNotNull line
                    val next = (line.quantity + delta).coerceAtMost(MAX_QUANTITY)
                    if (next <= 0) null else line.copy(quantity = next)
                },
        )

    /** The same thing with other options, in its place; with a line that is already the same, they become one. */
    fun changing(
        key: String,
        to: BagLine,
    ): StorefrontBag {
        if (lines.none { it.key == key }) return this
        val twin = lines.firstOrNull { it.key == to.key && it.key != key }
        val whole = to.copy(quantity = (to.quantity + (twin?.quantity ?: 0)).coerceAtMost(MAX_QUANTITY))
        return copy(seenCents = null, priceMove = null, lines = lines.filter { it !== twin }.map { if (it.key == key) whole else it })
    }

    /** Each line at what the server just priced it, so the bag says what the total says. [items] come back in the bag's order. */
    fun pricedAs(items: List<OrderPreviewItemDto>): StorefrontBag {
        if (items.size != lines.size) return this
        return copy(
            lines =
                lines.zip(items) { line, now ->
                    if (now.catalogItemId != line.itemId) return@zip line
                    line.copy(unitCents = now.unitPriceCents, modifiersCents = now.modifiersCents)
                },
        )
    }

    /** Whether it holds just these things. */
    fun holdsJust(other: List<BagLine>): Boolean =
        lines.size == other.size && lines.map { it.key to it.quantity }.toSet() == other.map { it.key to it.quantity }.toSet()

    /**
     * What Pantopus suggested goes in, in place of what was there; a coupon or a gift card they chose here stays theirs. Nothing moves
     * when it holds just that already.
     */
    fun suggested(
        with: List<BagLine>,
        placeId: String?,
        seenCents: Int?,
    ): StorefrontBag {
        val theirs =
            StorefrontBag(
                offerDeliveryId = offerDeliveryId,
                couponCode = couponCode,
                useReward = useReward,
                giftCardId = giftCardId,
                expectsLess = expectsLess,
            )
        val bag = if (holdsJust(with)) this else with.fold(theirs, StorefrontBag::adding)
        return bag.copy(wayIn = SUGGESTED, locationId = placeId ?: bag.locationId, seenCents = seenCents)
    }

    /** The same things, as many of each: nothing to price again. */
    fun asksTheSame(other: StorefrontBag): Boolean =
        offerDeliveryId == other.offerDeliveryId && couponCode == other.couponCode &&
            useReward == other.useReward && giftCardId == other.giftCardId && locationId == other.locationId &&
            toCar == other.toCar &&
            lines.map { it.key to it.quantity } == other.lines.map { it.key to it.quantity }

    companion object {
        /** The server takes 1 to 99 of an item. */
        const val MAX_QUANTITY = 99

        /** `way_in` of a bag Pantopus suggested. */
        const val SUGGESTED = "assistant"

        /** `way_in` of an earlier order put in the bag again. */
        const val REORDER = "reorder"
    }
}

/**
 * The bags, one per business and account, in DataStore: closing the app, or the phone, keeps them. Nothing here is a
 * price anybody pays: the bag is priced by `orders/preview` each time it is opened.
 */
@Singleton
class StorefrontBagStore
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val auth: AuthRepository,
        moshi: Moshi,
    ) {
        private val adapter = moshi.adapter(StorefrontBag::class.java)

        /**
         * Counts what was written here. A bag that is being followed is read again after each: the very first one a phone ever
         * keeps could otherwise go unseen by a checkout that opened in the same moment.
         */
        private val writes = MutableStateFlow(0)

        /** An order to be put in its business's bag again, for the person who asked: that business's page takes it up as it opens. */
        private data class Again(
            val owner: String?,
            val businessId: String,
            val lines: List<BagLine>,
            val at: Long = System.currentTimeMillis(),
        )

        @Volatile
        private var again: Again? = null

        fun wantAgain(
            businessId: String,
            lines: List<BagLine>,
        ) {
            again = Again(accountId(), businessId, lines)
        }

        /** What was asked for at this business, once. */
        fun takeAgain(businessId: String?): List<BagLine>? {
            val asked = again?.takeIf { it.businessId == businessId } ?: return null
            again = null
            return asked.lines.takeIf { asked.owner == accountId() && System.currentTimeMillis() - asked.at < AGAIN_MS }
        }

        /** Who is signed in now; null while nobody is. */
        fun accountId(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        private fun keyOf(
            accountId: String,
            businessId: String,
        ) = stringPreferencesKey("$accountId.$businessId")

        /** The signed-in person's bag at [businessId]; an empty one while there is none. */
        @OptIn(ExperimentalCoroutinesApi::class)
        fun bag(businessId: String): Flow<StorefrontBag> =
            auth.state
                .map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                .distinctUntilChanged()
                .combine(writes) { account, _ -> account }
                .flatMapLatest { account ->
                    if (account == null) return@flatMapLatest flowOf(StorefrontBag())
                    context.storefrontBags.data
                        .catch { emit(emptyPreferences()) }
                        .map { read(it[keyOf(account, businessId)]) }
                }.distinctUntilChanged()

        suspend fun update(
            businessId: String,
            change: (StorefrontBag) -> StorefrontBag,
        ) {
            accountId()?.let { updateFor(it, businessId, change) }
        }

        /** Changes the bag only while [owner] is still the one signed in. False when they aren't: nothing was changed. */
        suspend fun updateFor(
            owner: String,
            businessId: String,
            change: (StorefrontBag) -> StorefrontBag,
        ): Boolean {
            if (accountId() != owner) return false
            val key = keyOf(owner, businessId)
            runCatching {
                context.storefrontBags.edit { prefs ->
                    val next = change(read(prefs[key]))
                    if (next.isEmpty && next.offerDeliveryId == null) {
                        prefs.remove(key)
                    } else {
                        val marks = ShownMarks.forBag(businessId, next.wayIn, next.originMarks)
                        prefs[key] = adapter.toJson(next.copy(at = System.currentTimeMillis(), originMarks = marks))
                    }
                }
            }
            writes.update { it + 1 }
            return true
        }

        suspend fun clear(businessId: String) = update(businessId) { StorefrontBag() }

        private fun read(raw: String?): StorefrontBag {
            val bag = raw?.let { runCatching { adapter.fromJson(it) }.getOrNull() } ?: return StorefrontBag()
            if (System.currentTimeMillis() - bag.at > KEPT_MS) return StorefrontBag()
            // One kept by an app from before this was written down: an offer brought them, so they count on it.
            return if (bag.offerDeliveryId != null) bag.copy(expectsLess = true) else bag
        }

        companion object {
            /** A bag left this long is forgotten: its prices and items are another season's. */
            private const val KEPT_MS = 30L * 24 * 60 * 60 * 1000

            /** The page "Order again" opens is there within moments. */
            private const val AGAIN_MS = 60_000L

            /** Sign-out: no bag of the last account stays on the phone. */
            suspend fun forgetAccounts(context: Context) {
                ShownMarks.forget()
                // And a photo at a customer's door that was still waiting to be sent.
                DeliveryPhotoFiles.forgetAccounts(context)
                context.storefrontBags.edit { it.clear() }
            }
        }
    }

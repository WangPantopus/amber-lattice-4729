@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemDto
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.CatalogModifierOptionDto
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.data.api.models.orders.ItemDeliveryDto
import app.pantopus.android.data.api.models.orders.ItemShippingDto
import app.pantopus.android.data.api.models.orders.ReturnRuleDto
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import app.pantopus.android.ui.screens.businesses.money.MoneyText

/** One thing on a business's page, and what a customer can do with it: put it in the bag, book it, or ask about it. */
data class StorefrontItem(
    val id: String,
    val name: String,
    val description: String?,
    val kind: String?,
    val priceLabel: String,
    val priceCents: Int?,
    val imageUrl: String?,
    val category: String?,
    val orderable: Boolean,
    val inStock: Boolean,
    val fewLeft: Boolean,
    val choices: List<CatalogModifierGroupDto>,
    val booking: BusinessServiceBooking?,
    val quotable: Boolean,
    /** "Only at Downtown, Camas", for what isn't sold at every location. */
    val onlyAt: String? = null,
    /** "Ships too", "Pickup only": where the shop has more ways than pickup. */
    val waysText: String? = null,
    /** What it takes to make, where that isn't the shop's usual. */
    val prepMinutes: Int? = null,
    /** The shop counted it by hand a while ago, and it may have run out since. */
    val stockUnsure: Boolean = false,
    /** Where orders are accepted right away, one with this waits for the shop. */
    val looksFirst: Boolean = false,
    /** Its pickup window and last moment to order, where it is offered as a batch. */
    val batch: ItemBatchDto? = null,
    /** What it costs brought, and when it can come first; null unless the shop brings it. */
    val delivery: ItemDeliveryDto? = null,
    /** What it costs shipped; null unless the shop ships it. */
    val shipping: ItemShippingDto? = null,
    /** Whether it can be sent back; null until the shop has chosen. */
    val returns: ReturnRuleDto? = null,
) {
    val hasChoices: Boolean get() = choices.any { !it.options.isNullOrEmpty() }

    /** It can go in a bag now. */
    val canAdd: Boolean get() = orderable && whyNot == null && priceCents != null

    /** Its link opens its sheet: it can be had, or it is a batch, whose sheet says why it can't. */
    val opensByLink: Boolean get() = canAdd || (orderable && batch != null)

    /** Its delivery as its page says it: nothing while the shop takes no orders ([paused]), or while this can't be had. */
    fun shownDelivery(paused: Boolean): ItemDeliveryDto? = delivery.takeIf { !paused && orderable && whyNot == null }

    /** Its shipping, by the same rule. */
    fun shownShipping(paused: Boolean): ItemShippingDto? = shipping.takeIf { !paused && orderable && whyNot == null }

    /** Why it can't be had, for its row and the bag: sold out, or its batch is over; null while it can. */
    val whyNot: String?
        get() =
            when (batch?.stateNow()) {
                ItemBatchDto.CLOSED -> "Orders closed"
                ItemBatchDto.OFF -> "Not offered right now"
                else -> "Sold out".takeUnless { inStock }
            }

    /** Sold here, and not to be had for now: sold out, or its batch is over. */
    val isSoldOut: Boolean get() = orderable && whyNot != null && priceCents != null

    fun line(
        optionIds: Set<String>,
        note: String = "",
        quantity: Int = 1,
    ): BagLine {
        val picked = choices.flatMap { group -> group.options.orEmpty().filter { it.id in optionIds } }
        return BagLine(
            itemId = id,
            name = name,
            unitCents = priceCents ?: 0,
            modifiersCents = picked.sumOf { it.priceDeltaCents ?: 0 },
            optionIds = picked.map(CatalogModifierOptionDto::id),
            modifiersSummary = picked.joinToString(", ") { it.name }.ifEmpty { null },
            note = note.trim().ifEmpty { null },
            quantity = quantity,
            imageUrl = imageUrl,
        )
    }

    /**
     * What is picked when its sheet opens: the first choice of each group that has to have one, when it costs nothing
     * more. Nobody pays for oat milk they never picked.
     */
    val startingChoices: Set<String>
        get() =
            choices
                .filter { it.required == true }
                .mapNotNull { group -> group.options?.firstOrNull { it.isLeft }?.takeIf { (it.priceDeltaCents ?: 0) <= 0 }?.id }
                .toSet()

    /** Only what leaves nothing to choose: Pantopus suggested the thing, and never chooses for them (contract 14, rule 6). */
    val onlyChoices: Set<String>
        get() =
            choices
                .filter { it.required == true }
                .mapNotNull { group -> group.options?.filter { it.isLeft }?.singleOrNull()?.id }
                .toSet()

    /** What is picked when its sheet opens: over a bag ([before]), what was chosen and is still there. */
    fun startsWith(
        before: BagLine?,
        suggested: Boolean,
    ): Set<String> =
        when {
            before != null -> stillThere(before.optionIds)
            suggested -> onlyChoices
            else -> startingChoices
        }

    /** Of what was chosen before, what each group still has and still takes. */
    private fun stillThere(optionIds: List<String>): Set<String> =
        choices
            .flatMap { group ->
                val still = group.options.orEmpty().filter { it.isLeft && it.id in optionIds }
                still.map { it.id }.take((group.maxSelect ?: 1).coerceAtLeast(1))
            }.toSet()

    /** The first group still owed a choice, or null when the item can go in the bag. */
    fun missing(optionIds: Set<String>): CatalogModifierGroupDto? =
        choices.firstOrNull { group -> group.required == true && group.options.orEmpty().none { it.id in optionIds } }

    /** [option] tapped: one of a single-choice group takes the other's place; a group never holds more than it allows. */
    fun choosing(
        optionIds: Set<String>,
        group: CatalogModifierGroupDto,
        option: CatalogModifierOptionDto,
    ): Set<String> {
        val inGroup = group.options.orEmpty().map { it.id }.toSet()
        val picked = optionIds intersect inGroup
        val most = (group.maxSelect ?: 1).coerceAtLeast(1)
        return when {
            option.id in picked -> if (group.required == true && picked.size == 1) optionIds else optionIds - option.id
            most == 1 -> optionIds - inGroup + option.id
            picked.size >= most -> optionIds
            else -> optionIds + option.id
        }
    }

    companion object {
        fun from(
            dto: BusinessCatalogItemDto,
            priceLabel: String,
            booking: BusinessServiceBooking?,
            quotable: Boolean,
            onlyAt: String? = null,
        ) = StorefrontItem(
            id = dto.id,
            name = dto.name,
            description = dto.description?.takeIf { it.isNotBlank() },
            kind = dto.kind,
            // To the cent while it can be ordered, as the bag and the total say it.
            priceLabel =
                dto.priceCents?.takeIf { dto.isOrderable == true && dto.priceUnit.isNullOrBlank() }?.let(MoneyText::money) ?: priceLabel,
            priceCents = dto.priceCents,
            imageUrl = dto.imageUrl,
            category = dto.categoryName?.takeIf { it.isNotBlank() },
            orderable = dto.isOrderable == true,
            inStock = dto.inStock != false,
            fewLeft = dto.lowStock == true,
            choices = dto.modifiers.orEmpty(),
            booking = booking,
            quotable = quotable,
            onlyAt = onlyAt,
            waysText = dto.waysText,
            prepMinutes = dto.prepMinutes,
            stockUnsure = dto.stockUnsure == true,
            looksFirst = dto.looksFirst == true,
            batch = dto.batch,
            delivery = dto.delivery,
            shipping = dto.shipping,
            returns = dto.returns,
        )
    }
}

/** What a link, a coupon, a Moment or "Order again" opened a business's page for. */
data class StorefrontOpening(
    val itemId: String? = null,
    /** The public pickup location named by the search result. */
    val searchPlaceId: String? = null,
    /** Saved opened it at [itemId]: that is marked in its place, and nothing opens over the page. */
    val marksItem: Boolean = false,
    /** Straight to the bag; to the menu while there is nothing in it. */
    val bag: Boolean = false,
    /** A clipped mail coupon to put on the bag. */
    val offerDeliveryId: String? = null,
    /** The bag an assistant's link carries ([StorefrontPrefill]), and the pickup window it asked for. */
    val prefill: String? = null,
    val pickupAt: String? = null,
    /** Pantopus suggested ordering here ([SuggestedOrder]). */
    val suggested: SuggestedOrder? = null,
    /** An earlier order's things ("Order again"), by the names and at the prices of then. Never in an address. */
    val again: List<BagLine>? = null,
) {
    /** It says what to order, so it asks before it takes the place of a bag that was there. */
    val bringsOrder: Boolean get() = suggested != null || prefill != null || again != null
}

/** A business's page as a place to order from; null on a business that takes no orders, whose page stays as it was. */
data class StorefrontContent(
    val commerce: StorefrontCommerceDto,
    val items: List<StorefrontItem>,
    val places: StorefrontPlaces = StorefrontPlaces(),
) {
    /** What can be ordered couldn't be read this time: its items may stand here, and nothing can be bought. */
    val isUnread: Boolean get() = commerce.catalogUnread == true

    /** Its categories in the order its items name them. */
    val categories: List<String> get() = items.mapNotNull { it.category }.distinct()

    fun item(id: String?): StorefrontItem? = id?.let { wanted -> items.firstOrNull { it.id == wanted } }

    /** Something on the menu has a pickup time of its own and can be ordered for it, whether the shop is open or not. */
    private val batchOpen: Boolean
        get() = (commerce.prepaidAvailable || commerce.payAtPickupAvailable) && items.any { it.batch != null && it.canAdd }

    /** Why nothing can be ordered at this moment, in plain words; null while it can. */
    val closedText: String?
        get() =
            when {
                isUnread -> null
                commerce.pausedUntil != null ->
                    clockWords(commerce.pausedUntil)?.let { "Not taking orders right now — back at $it." }
                        ?: "Not taking orders right now."
                places.places.size > 1 && (commerce.prepaidAvailable || commerce.payAtPickupAvailable) &&
                    places.places.any { places.openNow[it.id] != commerce.openForOrdersNow } ->
                    "Pickup hours vary by location. Check your pickup location in the bag."
                !commerce.openForOrdersNow && commerce.scheduledPickupEnabled == true -> "Closed right now. You can still order for later."
                !commerce.openForOrdersNow && batchOpen -> "Closed right now. You can still order what shows a pickup time."
                !commerce.openForOrdersNow -> "Closed for pickup orders right now. You can still fill your bag."
                else -> null
            }

    val readyText: String?
        get() = commerce.defaultPrepMinutes?.takeIf { closedText == null && !isUnread }?.let { "Open now · ready in about $it min" }
}

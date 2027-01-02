@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import app.pantopus.android.core.search.TypedWords
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemDto
import app.pantopus.android.data.api.models.businesses.CatalogOptionCountsDto
import app.pantopus.android.data.api.models.businesses.CatalogSizesToSend
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.scheduling._shared.MoneyAndFlag
import app.pantopus.android.ui.theme.PantopusIcon
import java.util.Locale

/**
 * Render models for the owner catalog manager (A10.7 → Services →
 * "Manage"). Mirrors the React Native `CatalogTab`
 * (`src/components/business/tabs/CatalogTab.tsx`) field-for-field:
 * create / edit / archive items, create / rename / delete categories, and
 * move-up / move-down reorder.
 *
 * iOS twin: `Features/Businesses/Catalog/BusinessCatalogContent.swift`.
 */

/** `CATALOG_ITEM_KINDS` — `backend/routes/businesses.js:93`. */
enum class BusinessCatalogKind(
    val wire: String,
    val label: String,
    val icon: PantopusIcon,
) {
    Service("service", "Service", PantopusIcon.Wrench),
    Product("product", "Product", PantopusIcon.Package),
    MenuItem("menu_item", "Menu item", PantopusIcon.ShoppingBag),
    ClassSession("class", "Class", PantopusIcon.Users),
    Rental("rental", "Rental", PantopusIcon.Clock),
    Membership("membership", "Membership", PantopusIcon.Star),
    Donation("donation", "Donation", PantopusIcon.Heart),
    Event("event", "Event", PantopusIcon.Calendar),
    Other("other", "Other", PantopusIcon.Tag),
    ;

    companion object {
        fun from(raw: String?): BusinessCatalogKind = entries.firstOrNull { it.wire == raw } ?: Service
    }
}

/** `CATALOG_ITEM_STATUSES` — `backend/routes/businesses.js:94`. */
enum class BusinessCatalogStatus(
    val wire: String,
) {
    Active("active"),
    Draft("draft"),
    Archived("archived"),
    ;

    companion object {
        fun from(raw: String?): BusinessCatalogStatus = entries.firstOrNull { it.wire == raw } ?: Active
    }
}

/** One category row in the category manager sheet. */
data class BusinessCatalogCategoryRow(
    val id: String,
    val name: String,
    val detail: String? = null,
)

private val BOOKED_KINDS = setOf(BusinessCatalogKind.Service, BusinessCatalogKind.ClassSession, BusinessCatalogKind.Rental)

/**
 * One catalog item row. Carries both the rendered strings and the raw
 * values the editor seeds from, so the sheet never re-parses labels.
 */
data class BusinessCatalogItemRow(
    val id: String,
    val name: String,
    val description: String? = null,
    val kind: BusinessCatalogKind,
    val status: BusinessCatalogStatus,
    val priceCents: Int? = null,
    val priceMaxCents: Int? = null,
    val priceUnit: String? = null,
    val durationMinutes: Int? = null,
    val isFeatured: Boolean = false,
    val taxDeductible: Boolean = false,
    val suggestedAmounts: List<Int> = emptyList(),
    val categoryId: String? = null,
    val categoryName: String? = null,
    /** Customers can book it online (Wave C). */
    val booksOnline: Boolean = false,
    /** Customers can order it for pickup (Wave D); null when the server doesn't say. */
    val orderable: Boolean? = null,
    val inStock: Boolean = true,
    /** How many are left, while the business counts them. */
    val stockLeft: Int? = null,
    /** Only when each size is counted. */
    val optionCounts: CatalogOptionCountsDto? = null,
    /** The POS that keeps it in step (`square`, `shopify`, `stripe_products`). */
    val syncedBy: String? = null,
    val imageUrl: String? = null,
    val imageFileId: String? = null,
    val prepMinutes: Int? = null,
    /** What a customer picks with it: sizes, milks, extras. */
    val options: List<CatalogModifierGroupDto> = emptyList(),
    /** The locations it is sold at; empty is every one. */
    val soldAt: List<String> = emptyList(),
    /** Offered as one batch, open or over. */
    val batch: ItemBatchDto? = null,
    /** The shop ships it, and what one of it costs more to ship, if anything. */
    val ships: Boolean = false,
    val bigItemCents: Int? = null,
    /** Its count is old, or nobody has said when it was made; null for one to go by, and for a register's. */
    val countAsk: CountAsk? = null,
) {
    /** Online booking is for services, classes and rentals that are on the page. */
    val canBeBooked: Boolean
        get() = status == BusinessCatalogStatus.Active && kind in BOOKED_KINDS

    /** "Service · 60 min" — the RN sub-line. */
    val metaLabel: String
        get() =
            buildList {
                add(kind.label)
                durationMinutes?.takeIf { it > 0 }?.let { add("$it min") }
                if (booksOnline) add("Books online")
            }.joinToString(" · ")

    /**
     * "$15.00", "$15.00–$40.00/hour", "Open amount" for donations, or null
     * when the item has no price at all.
     */
    val priceLabel: String?
        get() {
            if (kind == BusinessCatalogKind.Donation) return "Open amount"
            val cents = priceCents ?: return null
            val builder = StringBuilder(money(cents))
            priceMaxCents?.takeIf { it > cents }?.let { builder.append("–").append(money(it)) }
            priceUnit?.takeIf { it.isNotEmpty() }?.let { builder.append("/").append(it) }
            return builder.toString()
        }

    private fun money(cents: Int): String = String.format(Locale.US, "$%.2f", cents / 100.0)
}

/**
 * The editable pose of a catalog item. Strings mirror the text fields so a
 * partially-typed price never has to round-trip through `Int`. Prices are
 * typed in dollars ("15", "15.50") and saved in cents.
 */
data class BusinessCatalogItemDraft(
    val name: String = "",
    val description: String = "",
    val kind: BusinessCatalogKind = BusinessCatalogKind.Service,
    /** Dollars as typed. */
    val price: String = "",
    /** Dollars as typed. */
    val priceMax: String = "",
    val priceUnit: String = "",
    val durationMinutes: String = "",
    val isFeatured: Boolean = false,
    val isDraft: Boolean = false,
    val categoryId: String? = null,
    /** "Order for pickup" (Wave D); null leaves it out of the form and of what is sent. */
    val orderable: Boolean? = null,
    /** An item being added, not one that is there or a copy of it. */
    val isNew: Boolean = false,
    /** "Order for pickup" was switched on by the owner, not by itself. */
    val orderableByHand: Boolean = false,
    /** How many are left; blank doesn't count them. */
    val stockLeft: String = "",
    /** What the form opened with: a count nobody touched isn't sent, so it never undoes what sold meanwhile. */
    val stockWas: String = "",
    /** A count for each size, instead of the one count. */
    val counting: CatalogSizesDraft = CatalogSizesDraft(),
    /** Its photo, already uploaded; null for none. [imageWas] is the one the item came with: only a change is sent. */
    val imageUrl: String? = null,
    val imageFileId: String? = null,
    val imageWas: String? = null,
    /** Minutes to make one, as typed; blank for the business's usual time. */
    val prepMinutes: String = "",
    val prepWas: String = "",
    val options: List<CatalogOptionGroupDraft> = emptyList(),
    val optionsWas: List<CatalogOptionGroupDraft> = emptyList(),
    /** The locations it is sold at; null is every one. [soldWas] is what it came with: only a change is sent. */
    val soldAt: List<String>? = null,
    val soldWas: List<String>? = null,
    /** "Big item: costs more to ship", as typed: blank for nothing of its own. Saved by itself, and only when changed. */
    val bigItem: String = "",
    val bigItemWas: String = "",
) {
    /** What to save of it; null is nothing of its own. */
    val bigItemCents: Int? get() = centsOf(bigItem)

    val bigItemChanged: Boolean get() = bigItem.trim() != bigItemWas.trim()

    val bigItemError: String?
        get() =
            "Enter $0.01 to $10,000.00, or leave it empty."
                .takeIf { bigItemChanged && bigItem.isNotBlank() && (centsOf(bigItem) ?: 0) !in 1..MOST_BIG_ITEM_CENTS }

    /** Without the locations that were removed since: they are no longer where it is sold. */
    fun soldAmong(places: List<StorefrontPlace>): BusinessCatalogItemDraft =
        if (places.isEmpty()) this else copy(soldAt = soldAt?.filter { id -> places.any { it.id == id } })

    /** Something people put in a bag, not a service or an event. */
    val isBought: Boolean get() = kind == BusinessCatalogKind.Product || kind == BusinessCatalogKind.MenuItem

    /** Only a product or a menu item with one price can go in a bag. */
    val canBeOrdered: Boolean
        get() = isBought && (centsOf(price) ?: 0) >= LEAST_ORDER_CENTS && priceMax.isBlank()

    /** A count, minutes or choices were filled in, which only something people order keeps. */
    private val hasOrderingDetails: Boolean
        get() = stockLeft.isNotBlank() || prepMinutes.isNotBlank() || options.any { it.asGroup() != null }

    /** Without one price a new item is saved as one people can't order; what its owner chose or typed for it isn't dropped. */
    val orderingError: String?
        get() =
            "To order it for pickup, give it one price of at least $0.50."
                .takeIf { isNew && orderable == true && isBought && !canBeOrdered && (orderableByHand || hasOrderingDetails) }

    val stockError: String?
        get() = if (orderable == true && canBeOrdered && countedGroup == null) wholeNumberError(stockLeft) else null

    val prepError: String?
        get() {
            if (orderable != true || !canBeOrdered || prepMinutes.isBlank()) return null
            val minutes = prepMinutes.trim().toIntOrNull() ?: 0
            return "Enter 1 to 240 minutes, or leave it empty.".takeUnless { minutes in 1..MOST_PREP_MINUTES }
        }

    /** What to fix in the options first; the form says it under them, since no one field is wrong. */
    val optionsError: String?
        get() = if (orderable == true && canBeOrdered) CatalogOptionGroupDraft.problem(options) else null

    val soldAtError: String?
        get() = "Choose the locations that have it, or every location.".takeIf { soldAt?.isEmpty() == true }

    val priceError: String?
        get() = if (kind == BusinessCatalogKind.Donation) null else dollarsError(price)

    val maxPriceError: String?
        get() {
            if (kind == BusinessCatalogKind.Donation) return null
            dollarsError(priceMax)?.let { return it }
            val low = centsOf(price)
            val high = centsOf(priceMax)
            return if (low != null && high != null && high < low) "Max price must be at least the price." else null
        }

    val durationError: String?
        get() = if (kind == BusinessCatalogKind.Donation) null else wholeNumberError(durationMinutes)

    val validationError: String?
        get() =
            if (name.isBlank()) {
                "Name is required"
            } else {
                priceError ?: maxPriceError ?: durationError ?: orderingError ?: stockError ?: prepError ?: optionsError ?: sizeError
                    ?: soldAtError ?: bigItemError
            }

    val isValid: Boolean get() = validationError == null

    private fun wholeNumberError(value: String): String? {
        if (value.isBlank()) return null
        return if (value.trim().toIntOrNull()?.let { it >= 0 } == true) {
            null
        } else {
            "Enter a whole number from 0 to 2147483647, or leave blank."
        }
    }

    private fun dollarsError(value: String): String? =
        if (value.isBlank() || centsOf(value) != null) {
            null
        } else {
            "Enter the price in dollars, like 15 or 15.50."
        }

    /**
     * Donation items reject a fixed price server-side
     * (`DONATION_NO_FIXED_PRICE`, `backend/routes/businesses.js:2350`), so
     * the price is nulled rather than sent and 400'd.
     */
    fun asRequest(): BusinessCatalogItemRequest {
        val isDonation = kind == BusinessCatalogKind.Donation
        return BusinessCatalogItemRequest(
            name = name.trim(),
            description = description.trim(),
            kind = kind.wire,
            status = (if (isDraft) BusinessCatalogStatus.Draft else BusinessCatalogStatus.Active).wire,
            priceCents = if (isDonation) null else centsOf(price),
            priceMaxCents = if (isDonation) null else centsOf(priceMax),
            priceUnit = priceUnit.trim(),
            durationMinutes = durationMinutes.trim().toIntOrNull(),
            isFeatured = isFeatured,
            categoryId = categoryId,
            isOrderable = orderable?.let { it && canBeOrdered },
            stockQuantity = stockLeft.trim().toIntOrNull()?.takeIf { orderable == true && canBeOrdered },
            // Counted by size, the total is the server's: nothing of the one count goes along.
            sendsStock = orderable != null && countedGroup == null && stockLeft.trim() != stockWas.trim(),
            sizes = if (orderable == true && canBeOrdered) sizesToSend else CatalogSizesToSend.Unchanged,
            seenQuantity = stockWas.trim().toIntOrNull(),
            imageUrl = imageUrl,
            imageFileId = imageFileId.takeIf { imageUrl != null },
            sendsPhoto = imageUrl != imageWas,
            prepMinutes = prepMinutes.trim().toIntOrNull(),
            modifiers = options.mapNotNull { it.asGroup() },
            sendsMaking = orderable == true && canBeOrdered && (options != optionsWas || prepMinutes.trim() != prepWas.trim()),
            soldAt = if (soldAt == soldWas) null else soldAt.orEmpty(),
        )
    }

    companion object {
        /** Seed an editor from an existing row (RN `startEditCatalogItem`). */
        fun from(row: BusinessCatalogItemRow): BusinessCatalogItemDraft =
            BusinessCatalogItemDraft(
                name = row.name,
                description = row.description.orEmpty(),
                kind = row.kind,
                price = row.priceCents?.let(MoneyAndFlag::editText).orEmpty(),
                priceMax = row.priceMaxCents?.let(MoneyAndFlag::editText).orEmpty(),
                priceUnit = row.priceUnit.orEmpty(),
                durationMinutes = row.durationMinutes?.toString().orEmpty(),
                isFeatured = row.isFeatured,
                isDraft = row.status == BusinessCatalogStatus.Draft,
                categoryId = row.categoryId,
                orderable = row.orderable,
                stockLeft = row.stockLeft?.toString().orEmpty(),
                stockWas = row.stockLeft?.toString().orEmpty(),
                counting = CatalogSizesDraft.from(row),
                imageUrl = row.imageUrl,
                imageFileId = row.imageFileId,
                imageWas = row.imageUrl,
                prepMinutes = row.prepMinutes?.toString().orEmpty(),
                prepWas = row.prepMinutes?.toString().orEmpty(),
                options = row.options.map(CatalogOptionGroupDraft::from),
                optionsWas = row.options.map(CatalogOptionGroupDraft::from),
                soldAt = row.soldAt.ifEmpty { null },
                soldWas = row.soldAt.ifEmpty { null },
                bigItem = row.bigItemCents?.let(MoneyAndFlag::editText).orEmpty(),
                bigItemWas = row.bigItemCents?.let(MoneyAndFlag::editText).orEmpty(),
            )

        /** A new item that starts as [row]: everything but its place, its count and being featured, and all of it is sent. */
        fun copyOf(row: BusinessCatalogItemRow): BusinessCatalogItemDraft =
            from(row).copy(
                name = "${row.name} (copy)".take(MOST_NAME),
                isFeatured = false,
                stockLeft = "",
                stockWas = "",
                counting = CatalogSizesDraft(),
                imageWas = null,
                prepWas = "",
                optionsWas = emptyList(),
                soldWas = null,
                // A copy isn't shipped until it is chosen, so it has no charge of its own.
                bigItem = "",
                bigItemWas = "",
            )

        private const val MOST_NAME = 200
        private const val MOST_PREP_MINUTES = 240
        private const val MOST_BIG_ITEM_CENTS = 1_000_000

        /** The least a card can be charged; the server refuses to sell for less. */
        private const val LEAST_ORDER_CENTS = 50

        /** The amount a price box holds in its own pattern, under `$` / `,` / spaces. */
        private val DOLLARS = Regex("^\\d{1,8}(\\.\\d{1,2})?$")

        /**
         * "15" → 1500, "$1,250.5" → 125050; null for blank or anything that
         * isn't a plain dollar amount with up to two decimals.
         */
        fun centsOf(dollars: String): Int? {
            val cleaned = dollars.trim().removePrefix("$").replace(",", "").trim()
            if (!DOLLARS.matches(cleaned)) return null
            return MoneyAndFlag.parseCents(cleaned)
        }
    }
}

/**
 * What this person may change in the catalog, from `GET /:businessId/me`. Items need `catalog.edit`; archiving and
 * categories need `catalog.manage`; "Sold out" also takes `orders.manage`, for whoever works the counter. While
 * [isChecking], the last answer is only still drawn: every write waits for the new one.
 */
data class BusinessCatalogAccess(
    val canEditItems: Boolean = false,
    /** What a big item costs more to ship is money too: `finance.manage` beside `catalog.edit`. */
    val canPriceShipping: Boolean = false,
    val canManage: Boolean = false,
    val canSetStock: Boolean = false,
    val isChecking: Boolean = false,
    /** Why editing is off, with Retry access. A draft stays either way. */
    val notice: String? = null,
)

/** Loaded catalog payload — items in `sort_order` plus the categories. */
data class BusinessCatalogContent(
    val items: List<BusinessCatalogItemRow>,
    val categories: List<BusinessCatalogCategoryRow>,
)

/** Four render states for the catalog manager. */
sealed interface BusinessCatalogUiState {
    data object Loading : BusinessCatalogUiState

    /** No items yet — categories still load so "Add item" can assign one. */
    data class Empty(
        val categories: List<BusinessCatalogCategoryRow>,
    ) : BusinessCatalogUiState

    data class Loaded(
        val content: BusinessCatalogContent,
    ) : BusinessCatalogUiState

    data class Error(
        val message: String,
    ) : BusinessCatalogUiState
}

/** Categories regardless of which loaded-ish state we're in. */
val BusinessCatalogUiState.categoryRows: List<BusinessCatalogCategoryRow>
    get() =
        when (this) {
            is BusinessCatalogUiState.Empty -> categories
            is BusinessCatalogUiState.Loaded -> content.categories
            else -> emptyList()
        }

/** Where an item goes when the catalog is put in order: a step, or straight to an end. */
enum class BusinessCatalogMoveDirection { Up, Down, Top, End }

/** What was archived, read only when someone looks for it. */
sealed interface BusinessCatalogArchive {
    data object Loading : BusinessCatalogArchive

    data class Loaded(
        val items: List<BusinessCatalogItemRow>,
    ) : BusinessCatalogArchive

    data class Failed(
        val message: String,
    ) : BusinessCatalogArchive
}

/** What of the catalog is listed. */
data class BusinessCatalogFilter(
    val words: String = "",
    val show: Show = Show.All,
    val categoryId: String? = null,
) {
    enum class Show(val label: String) {
        All("All"),
        Active("On your page"),
        Draft("Drafts"),
        Archived("Archived"),
    }

    /** The whole list, in its own order: only then can an item be moved among the others. */
    val isWhole: Boolean get() = words.isBlank() && show == Show.All && categoryId == null

    fun narrowed(rows: List<BusinessCatalogItemRow>): List<BusinessCatalogItemRow> {
        val typed = TypedWords(words)
        return rows.filter { row ->
            (show != Show.Active || row.status == BusinessCatalogStatus.Active) &&
                (show != Show.Draft || row.status == BusinessCatalogStatus.Draft) &&
                (categoryId == null || row.categoryId == categoryId) &&
                typed.foundIn(row.name, row.description, row.categoryName, row.kind.label)
        }
    }
}

/** An item as the server has it, as the catalog draws it. */
internal fun BusinessCatalogManagedItemDto.asRow(): BusinessCatalogItemRow =
    BusinessCatalogItemRow(
        id = id,
        name = name,
        description = description,
        kind = BusinessCatalogKind.from(kind),
        status = BusinessCatalogStatus.from(status),
        priceCents = priceCents,
        priceMaxCents = priceMaxCents,
        priceUnit = priceUnit,
        durationMinutes = durationMinutes,
        isFeatured = isFeatured == true,
        taxDeductible = taxDeductible == true,
        suggestedAmounts = suggestedAmounts.orEmpty(),
        categoryId = categoryId,
        categoryName = category?.name,
        booksOnline = booking?.on == true,
        orderable = isOrderable,
        inStock = inStock != false,
        stockLeft = stockQuantity.takeIf { trackInventory == true },
        optionCounts = optionCounts,
        syncedBy = externalProvider,
        imageUrl = imageUrl,
        imageFileId = imageFileId,
        prepMinutes = prepMinutes,
        options = modifiers.orEmpty(),
        soldAt = soldAt.orEmpty(),
        batch = batch,
        ships = fulfillmentModes?.contains("shipping") == true,
        bigItemCents = bigItemCents,
        countAsk =
            when {
                oldCount?.byHand == true -> CountAsk.Old(details?.countedAt)
                countUndated == true -> CountAsk.Undated
                else -> null
            },
    )

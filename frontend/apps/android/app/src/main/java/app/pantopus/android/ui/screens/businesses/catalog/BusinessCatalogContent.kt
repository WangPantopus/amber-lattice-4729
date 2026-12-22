@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequest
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
    /** The POS that keeps it in step (`square`, `shopify`, `stripe_products`). */
    val syncedBy: String? = null,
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
    /** How many are left; blank doesn't count them. */
    val stockLeft: String = "",
    /** What the form opened with: a count nobody touched isn't sent, so it never undoes what sold meanwhile. */
    val stockWas: String = "",
) {
    /** Only a product or a menu item with one price can go in a bag. */
    val canBeOrdered: Boolean
        get() =
            (kind == BusinessCatalogKind.Product || kind == BusinessCatalogKind.MenuItem) &&
                (centsOf(price) ?: 0) >= LEAST_ORDER_CENTS && priceMax.isBlank()

    val stockError: String?
        get() = if (orderable == true && canBeOrdered) wholeNumberError(stockLeft) else null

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
        get() = if (name.isBlank()) "Name is required" else priceError ?: maxPriceError ?: durationError ?: stockError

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
            sendsStock = orderable != null && stockLeft.trim() != stockWas.trim(),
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
            )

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

/** Direction for the move-up / move-down reorder affordance. */
enum class BusinessCatalogMoveDirection { Up, Down }

@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import app.pantopus.android.data.api.models.businesses.CatalogImportCategoryDto
import app.pantopus.android.data.api.models.businesses.CatalogImportItemDto
import app.pantopus.android.data.api.models.businesses.CatalogImportJobDto
import app.pantopus.android.data.api.models.businesses.CatalogPublishItem
import app.pantopus.android.data.api.models.businesses.CatalogPublishRequest
import app.pantopus.android.data.api.models.businesses.CatalogPublishResultDto
import app.pantopus.android.data.api.models.businesses.CatalogTemplatesResponse
import app.pantopus.android.data.businesses.CatalogImportFile
import app.pantopus.android.ui.screens.businesses.money.MoneyText

/** The four ways in to a catalog. [key] is the server's name for it in `suggested_lanes`. */
enum class ImportLane(
    val key: String,
    val title: String,
    val text: String,
) {
    Website("url", "From your website", "Paste its address. We read Shopify, WooCommerce, menus and PDFs."),
    Photos("photos", "Snap your menu or price list", "Take 1 to 6 photos, or pick a PDF."),
    Pos("pos", "Connect your POS", "Square, Shopify or Stripe Products, kept in step."),
    Files("csv", "CSV file or trade pack", "Upload a spreadsheet, or start from a list for your trade."),
    ;

    companion object {
        fun of(key: String): ImportLane? = if (key == "template") Files else entries.firstOrNull { it.key == key }
    }
}

/** What an item will be once it is published, by the server's own rule (addendum I1). */
enum class ImportMode(val label: String) {
    Order("Order for pickup"),
    Book("Book online"),
    Quote("Ask for a quote"),
    Show("On your page"),
    ;

    companion object {
        private val SOLD = setOf("product", "menu_item")
        private val TIMED = setOf("service", "class", "rental")
        private const val LEAST_ORDER_CENTS = 100
        private val BOOKABLE_MINUTES = 5..1440

        fun of(
            kind: String,
            priceCents: Int?,
            priceMaxCents: Int?,
            durationMinutes: Int?,
        ): ImportMode =
            when {
                kind in SOLD && priceCents != null && priceCents >= LEAST_ORDER_CENTS && priceMaxCents == null -> Order
                kind in TIMED && durationMinutes != null && durationMinutes in BOOKABLE_MINUTES -> Book
                kind in TIMED || kind == "event" -> Quote
                else -> Show
            }
    }
}

/** One line of the review, as the owner has it now. */
data class ImportLine(
    val tempId: String,
    val categoryTempId: String?,
    val kept: Boolean,
    val name: String,
    val kind: String,
    /** Dollars as typed; blank for no price. */
    val priceText: String,
    val priceMaxCents: Int?,
    val priceUnit: String?,
    val durationMinutes: Int?,
    /** "Size, Milk": what it lets a customer choose. */
    val choices: String?,
    val updatesExisting: Boolean,
    /** Read from pictures or page text: its price wants a look. */
    val readByAi: Boolean,
) {
    val priceCents: Int? get() = MoneyText.centsFromDollars(priceText)
    val priceWrong: Boolean get() = priceText.isNotBlank() && priceCents == null
    val mode: ImportMode get() = ImportMode.of(kind, priceCents, priceMaxCents, durationMinutes)

    constructor(item: CatalogImportItemDto) : this(
        tempId = item.tempId,
        categoryTempId = item.categoryTempId,
        kept = item.selected != false,
        name = item.name,
        kind = item.kind ?: "other",
        priceText = item.priceCents?.let(MoneyText::dollarsField).orEmpty(),
        priceMaxCents = item.priceMaxCents,
        priceUnit = item.priceUnit,
        durationMinutes = item.durationMinutes,
        choices = item.modifiers.orEmpty().map { it.name }.filter { it.isNotBlank() }.joinToString(", ").ifEmpty { null },
        updatesExisting = item.duplicateOfItemId != null,
        readByAi = item.confidence == "ai_extracted",
    )
}

/** What was read, for the owner to keep, change or drop before it is published. */
data class ImportReview(
    val jobId: String,
    val source: String?,
    val warnings: List<String>,
    val categories: List<CatalogImportCategoryDto>,
    val lines: List<ImportLine>,
    val takeOrders: Boolean = true,
    val takeBookings: Boolean = true,
    val publishing: Boolean = false,
    val error: String? = null,
) {
    constructor(job: CatalogImportJobDto) : this(
        jobId = job.id,
        source = sourceLabel(job),
        warnings = job.warnings.orEmpty(),
        categories = job.categories.orEmpty().sortedBy { it.sortOrder ?: 0 },
        lines = job.items.orEmpty().map(::ImportLine),
    )

    val kept: List<ImportLine> get() = lines.filter { it.kept }
    val hasOrderable: Boolean get() = kept.any { it.mode == ImportMode.Order }
    val hasBookable: Boolean get() = kept.any { it.mode == ImportMode.Book }
    val canPublish: Boolean get() = kept.isNotEmpty() && kept.none { it.name.isBlank() || it.priceWrong } && !publishing

    /** The lines under their categories, in order; what has none comes last. */
    val sections: List<Pair<CatalogImportCategoryDto?, List<ImportLine>>>
        get() {
            val known = categories.map { it.tempId }.toSet()
            val named =
                categories.mapNotNull {
                        c ->
                    lines.filter { it.categoryTempId == c.tempId }.takeIf { it.isNotEmpty() }?.let { c to it }
                }
            val rest = lines.filter { it.categoryTempId !in known }
            return named + if (rest.isEmpty()) emptyList() else listOf(null to rest)
        }

    fun request(): CatalogPublishRequest {
        val used = kept.mapNotNull { it.categoryTempId }.toSet()
        val known = categories.map { it.tempId }.toSet()
        return CatalogPublishRequest(
            categories = categories.filter { it.tempId in used },
            items =
                kept.map { line ->
                    CatalogPublishItem(
                        tempId = line.tempId,
                        categoryTempId = line.categoryTempId?.takeIf { it in known },
                        name = line.name.trim(),
                        kind = line.kind,
                        priceCents = line.priceCents,
                        priceMaxCents = line.priceMaxCents,
                        priceUnit = line.priceUnit,
                        durationMinutes = line.durationMinutes,
                        isOrderable = line.mode == ImportMode.Order,
                        enableBooking = takeBookings && line.mode == ImportMode.Book,
                    )
                },
            autoEnableBooking = takeBookings && hasBookable,
            enableOrderingNow = takeOrders && hasOrderable,
        )
    }

    private companion object {
        fun sourceLabel(job: CatalogImportJobDto): String? {
            val from =
                when (job.detectedPlatform) {
                    "shopify" -> "Shopify store"
                    "woocommerce" -> "WooCommerce store"
                    "jsonld" -> "Menu on your website"
                    "claude_web" -> "Your website"
                    "claude_vision" -> "Your photos"
                    "pdf" -> "PDF"
                    "csv" -> "CSV file"
                    "template" -> "Trade pack"
                    else -> null
                }
            return listOfNotNull(from, job.sourceRef?.takeIf { job.detectedPlatform != "template" && it.isNotBlank() })
                .joinToString(" · ")
                .ifEmpty { null }
        }
    }
}

/** Why an import stopped, and which other ways in to offer. */
data class ImportProblem(
    val message: String,
    val suggested: List<ImportLane>,
)

data class CatalogImportUi(
    /** The server reads catalogs: its trade packs answered. An older one has no such page, and nothing is drawn. */
    val available: Boolean = false,
    /** The sheet with the four ways in is open. */
    val open: Boolean = false,
    /** The sheet lists the four ways instead of showing one. */
    val choosing: Boolean = false,
    val lane: ImportLane = ImportLane.Website,
    val url: String = "",
    val photos: List<CatalogImportFile> = emptyList(),
    val addingPhotos: Boolean = false,
    val templates: CatalogTemplatesResponse? = null,
    val templatesFailed: Boolean = false,
    /** A read is under way: what the server says it is doing. */
    val working: Boolean = false,
    val progress: String? = null,
    val problem: ImportProblem? = null,
    val review: ImportReview? = null,
    /** What publishing made, until the owner has read it. */
    val published: CatalogPublishResultDto? = null,
) {
    companion object {
        const val MAX_PHOTOS = 6
    }
}

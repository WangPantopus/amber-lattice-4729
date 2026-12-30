package app.pantopus.android.ui.screens.businesses.claim

import app.pantopus.android.data.api.models.businesses.BusinessFindResult
import app.pantopus.android.data.api.models.businesses.BusinessTrustLineDto
import app.pantopus.android.data.api.models.businesses.ClaimStartResponse
import app.pantopus.android.data.businesses.ClaimProof
import app.pantopus.android.data.businesses.ClaimRefusal
import app.pantopus.android.ui.screens.businesses.BusinessEntityType
import app.pantopus.android.ui.screens.businesses.create_business.BusinessHoursDay
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

/**
 * The claim flow's pages, boards K1–K6 (`docs/product/business-graph/06-design.md`): find the business, check it is
 * the right one, prove it (or another way), then confirm or fix the page and publish.
 */
enum class ClaimPage {
    /** K1. */
    Find,

    /** K2, with K5's "already claimed" and "no phone on record". */
    IsThisYou,

    /** K3, with K5's code refusals in place; also the email, website-record and postcard proofs. */
    Prove,

    /** K6. */
    OtherWays,

    /** K4: proved, and the page filled in to confirm or fix. */
    Confirm,
}

/** One prefilled text value, where it came from and when, and the other sources' values to switch to. */
data class ClaimPrefill(
    val value: String = "",
    val sourceLabel: String? = null,
    val checkedOn: String? = null,
    val alternatives: List<ClaimPrefillAlternative> = emptyList(),
    /** The value as it was filled in, so a change reads "Changed by you". */
    val filled: String = value,
) {
    val changedByOwner: Boolean get() = value.trim() != filled.trim()
}

data class ClaimPrefillAlternative(
    val value: String,
    val sourceLabel: String?,
)

/** A suggested starter service, priced in dollars as typed. */
data class ClaimStarterItem(
    val name: String,
    val kind: String,
    val price: String,
    val description: String?,
    val sourceLabel: String?,
    /** Suggestions start unticked: nothing goes on the page unless the owner ticks it (plan rule 4, as the web). */
    val picked: Boolean = false,
    /** The create's client key: one per intended item, reused on a retry so a second Publish never adds it twice. */
    val requestId: String = UUID.randomUUID().toString(),
)

/** K4's page, filled in from the record, the listing and the website. */
data class ClaimForm(
    val name: ClaimPrefill = ClaimPrefill(),
    val description: ClaimPrefill = ClaimPrefill(),
    val phone: ClaimPrefill = ClaimPrefill(),
    val email: ClaimPrefill = ClaimPrefill(),
    val website: ClaimPrefill = ClaimPrefill(),
    val categoryOptions: List<String> = emptyList(),
    val categories: List<String> = emptyList(),
    val categoriesSource: String? = null,
    val entityType: BusinessEntityType = BusinessEntityType.ForProfit,
    /** True: "We go to customers" (service area, city only). False: "Customers come to us" (the street shows). */
    val serviceArea: Boolean = true,
    /** A home-based business: only a service area, and its street never shows. */
    val homeLike: Boolean = false,
    val street: String = "",
    val city: String = "",
    val state: String = "",
    val zipcode: String = "",
    /** The listing's point (catalog or website), saved with a storefront's street. */
    val lat: Double? = null,
    val lng: Double? = null,
    val whereSource: String? = null,
    val whereCheckedOn: String? = null,
    val hours: List<BusinessHoursDay> = BusinessHoursDay.defaultWeek(),
    val hoursSource: String? = null,
    val addHours: Boolean = false,
    /** A day's second and later openings (lunch and dinner), kept when the whole week fits the route's 7 rows. */
    val extraHours: List<BusinessHoursDay> = emptyList(),
    val items: List<ClaimStarterItem> = emptyList(),
    val official: List<BusinessTrustLineDto> = emptyList(),
    val websiteNote: String? = null,
    /** Where the prefill came from ("Washington L&I, Your website"), for "From … Change anything before you publish." */
    val sourceSummary: String? = null,
) {
    val canShowStreet: Boolean get() = !homeLike && street.isNotBlank()

    val whereLine: String
        get() = listOf(city, state).filter { it.isNotBlank() }.joinToString(", ")
}

/** "joesbakery.com", "https://joes.shop/menu": something to open, not a name. */
private val WEBSITE = Regex("^(https?://)?([a-z0-9-]+\\.)+[a-z]{2,}([/?#]\\S*)?$", RegexOption.IGNORE_CASE)

/** Made from the website its owner pasted, not found on a list. */
internal val BusinessFindResult.isFromWebsite: Boolean
    get() = candidateId.startsWith("web:")

/** The whole claim flow's state. */
data class ClaimUiState(
    val page: ClaimPage = ClaimPage.Find,
    /** Set when the flow claims a business that already exists (the dashboard's banner). */
    val existingBusinessId: String? = null,
    /** That business's own name, to ask first when a record's name doesn't read as it. */
    val existingName: String? = null,
    // K1
    val query: String = "",
    val searching: Boolean = false,
    val searched: Boolean = false,
    val results: List<BusinessFindResult> = emptyList(),
    val searchError: String? = null,
    val sourcesDown: Boolean = false,
    /** What was typed in the website box; until then it holds a website typed in the search box ([websiteShown]). */
    val website: String? = null,
    val readingWebsite: Boolean = false,
    val websiteError: String? = null,
    // K2
    val picked: BusinessFindResult? = null,
    val pickedRefusal: ClaimRefusal? = null,
    val creating: Boolean = false,
    // The draft (or the existing business)
    val businessId: String? = null,
    // Proving
    val proof: ClaimProof? = null,
    val start: ClaimStartResponse? = null,
    val code: String = "",
    val email: String = "",
    val sending: Boolean = false,
    val verifying: Boolean = false,
    val resendAtMillis: Long = 0L,
    val refusal: ClaimRefusal? = null,
    val sendsExhausted: Boolean = false,
    val otherChoice: ClaimProof? = null,
    /** The code page (phone or domain email) the owner left for "Try another way": K6 offers to go back to it. */
    val cameFrom: ClaimProof? = null,
    // K4
    /** Proved: K4 shows "Verified". False after "Skip for now". */
    val verified: Boolean = false,
    val verifiedWith: String? = null,
    val governmentVerified: Boolean = false,
    val nonprofitVerified: Boolean = false,
    val loadingForm: Boolean = false,
    val form: ClaimForm? = null,
    val publishing: Boolean = false,
    val publishError: String? = null,
    val alreadyPublished: Boolean = false,
) {
    val websiteShown: String
        get() = website ?: query.trim().takeIf { WEBSITE.matches(it) }.orEmpty()

    /** The proofs this result offers, fastest first, that the app can do. */
    val proofs: List<ClaimProof>
        get() = picked?.availableProofs.orEmpty().mapNotNull { ClaimProof.from(it) }.distinct()

    val phoneProof: ClaimProof? get() = proofs.firstOrNull { it.isPhone }

    val codeComplete: Boolean get() = code.length == CODE_LENGTH

    /** The same page with no proof begun: what picking a different business starts from. */
    fun withoutProof(): ClaimUiState =
        copy(
            proof = null,
            start = null,
            code = "",
            sending = false,
            verifying = false,
            resendAtMillis = 0L,
            refusal = null,
            sendsExhausted = false,
            otherChoice = null,
            cameFrom = null,
        )

    /**
     * Claim mode: the picked record's name doesn't read as the business's own (a licence's legal name often differs
     * from the trade name), so K2 asks "Is that this business?" first. The server stays permissive.
     */
    val asksNameFirst: Boolean
        get() {
            val own = existingName ?: return false
            val theirs = picked?.name ?: return false
            return !ClaimNames.agree(own, theirs)
        }

    companion object {
        const val CODE_LENGTH = 6
    }
}

/** Whether two business names read as the same business, ignoring case, punctuation and LLC/Inc/Co. */
internal object ClaimNames {
    private val NOISE = setOf("the", "llc", "inc", "co", "corp", "company", "ltd", "pllc", "dba", "and")

    fun fold(name: String): String =
        name.lowercase(Locale.US)
            .replace("&", " and ")
            .split(Regex("[^a-z0-9]+"))
            .filter { it.isNotEmpty() && it !in NOISE }
            .joinToString(" ")

    fun agree(
        a: String,
        b: String,
    ): Boolean {
        val x = fold(a)
        val y = fold(b)
        if (x.isEmpty() || y.isEmpty()) return false
        if (x == y || x.contains(y) || y.contains(x)) return true
        // Or most of the words are the same ones: at least 60% of the shorter name's words (as on the web).
        val xs = x.split(' ').toSet()
        val ys = y.split(' ').toSet()
        return xs.intersect(ys).size * SHARE_DENOMINATOR >= minOf(xs.size, ys.size) * SHARE_NUMERATOR
    }

    private const val SHARE_NUMERATOR = 3
    private const val SHARE_DENOMINATOR = 5
}

/** One-shot navigation the screen acts on. */
sealed interface ClaimEvent {
    /** Close the flow. */
    data object Dismiss : ClaimEvent

    /** "My business isn't listed — enter manually": today's wizard. */
    data object EnterManually : ClaimEvent

    /** Leave for the business's dashboard (published, saved as a draft, or "Skip for now"). */
    data class OpenBusiness(val businessId: String) : ClaimEvent

    /** "A document": the existing upload on the business's legal page. */
    data class UploadDocument(val businessId: String) : ClaimEvent

    /** "Write to support", at the address the refusal named. */
    data class WriteToSupport(val url: String) : ClaimEvent
}

/** Dates as the boards write them: "today, Dec 2", "Dec 2, 2026". */
internal object ClaimDates {
    private val SHORT = DateTimeFormatter.ofPattern("MMM d", Locale.US)
    private val LONG = DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)
    private val MONTH_YEAR = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US)

    /**
     * A date ("2026-12-02") as it is; a moment ("2026-12-03T03:15:00Z", an owner's reply or fix) on this phone's own
     * calendar, so a reply written this evening isn't dated tomorrow.
     */
    fun parse(iso: String?): LocalDate? {
        val text = iso?.trim().orEmpty()
        if (text.length > ISO_DATE_LENGTH) {
            runCatching { OffsetDateTime.parse(text).atZoneSameInstant(ZoneId.systemDefault()).toLocalDate() }
                .getOrNull()
                ?.let { return it }
        }
        return runCatching { LocalDate.parse(text.take(ISO_DATE_LENGTH)) }.getOrNull()
    }

    /** "checked today, Dec 2", "checked Nov 28, 2026", or null. */
    fun checked(
        iso: String?,
        today: LocalDate = LocalDate.now(),
    ): String? {
        val date = parse(iso) ?: return null
        return if (date == today) "checked today, ${SHORT.format(date)}" else "checked ${LONG.format(date)}"
    }

    fun long(iso: String?): String? = parse(iso)?.let { LONG.format(it) }

    /** "Dec 2". */
    fun short(iso: String?): String? = parse(iso)?.let { SHORT.format(it) }

    fun monthYear(iso: String?): String? = parse(iso)?.let { MONTH_YEAR.format(it) }

    private const val ISO_DATE_LENGTH = 10
}

/** "Washington L&I · checked today, Dec 2". */
internal fun sourceLine(
    sourceLabel: String?,
    checkedOn: String?,
): String? {
    val checked = ClaimDates.checked(checkedOn)
    return listOfNotNull(sourceLabel?.takeIf { it.isNotBlank() }, checked).joinToString(" · ").takeIf { it.isNotBlank() }
}

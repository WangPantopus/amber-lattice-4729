@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.business_profile.storefront

import app.pantopus.android.data.api.models.homes.MyHome
import app.pantopus.android.data.api.models.orders.BagFulfillmentDto
import app.pantopus.android.data.api.models.orders.DeliveryAddressRequest
import app.pantopus.android.data.api.models.orders.DeliverySlotDto
import app.pantopus.android.data.api.models.orders.FulfillmentOptionDto
import app.pantopus.android.data.api.models.orders.OrderPreviewDto
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.data.orders.CommerceProblem
import app.pantopus.android.data.orders.StorefrontBag
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** How a bag can be had, as the server names it. */
internal const val BY_PICKUP = "pickup"
internal const val BY_DELIVERY = "local_delivery"

/** One of their homes, as it is on Pantopus. */
data class BagHome(
    val id: String,
    val title: String,
    val street: String,
    val unit: String,
    val city: String,
    val state: String,
    val zip: String,
) {
    /** "2417 Cedar Hollow Lane, Unit 2, Camas". */
    val line: String get() = listOf(street, unit, city).filter { it.isNotEmpty() }.joinToString(", ")

    override fun toString(): String = "BagHome(hidden)"
}

/** What is typed beside a home; the rest of the address is the home's own. [most]: as much as the server takes. */
enum class AddressField(
    val key: String,
    val most: Int,
) {
    Recipient("recipient", 80),
    Phone("phone", 20),
    WayIn("way_in", 300),
}

/** Something of the address the server didn't take. Without a [field] it is about the home itself, not about what was typed. */
data class RefusedAddress(
    val field: AddressField?,
    val text: String,
)

/** Why a bag isn't brought. */
enum class NotBroughtFor(
    val key: String,
) {
    BelowMinimum("below_minimum"),
    NotDeliverable("item_not_deliverable"),
    NotPickup("item_not_pickup"),
    TooFar("too_far"),
    DistanceUnknown("distance_unknown"),
    TaxUndecided("tax_undecided"),
    Closed("closed"),

    /** They have no home it could go to. */
    NeedsHome("needsHome"),

    /** The shop has no time left. */
    NoTime("noTime"),
    ;

    /** About the home, not the bag: another home might do. */
    val isAboutHome: Boolean get() = this == TooFar || this == DistanceUnknown || this == TaxUndecided

    /** About the bag: it goes with what is in it. */
    val isAboutBag: Boolean get() = this == BelowMinimum || this == NotDeliverable

    companion object {
        fun of(key: String?): NotBroughtFor? = entries.firstOrNull { it.key == key }
    }
}

data class NotBrought(
    /** Null: a reason this app doesn't know yet, said in the server's words. */
    val reason: NotBroughtFor?,
    val words: String? = null,
    /** What the server said of the shop's delivery with it. */
    val said: BagFulfillmentDto? = null,
)

/**
 * Whether a bag is picked up or brought by the shop, to which of their homes, and when. Where it goes lives only here, while the bag is
 * open: never in the phone's storage, nor in what Android keeps of a screen. The bag keeps that it is to be brought.
 */
data class BagDeliveryUi(
    /** It is to be brought. */
    val isOn: Boolean = false,
    /** What the shop offers for this bag, kept while the next answer is on its way. Empty at a shop that brings nothing. */
    val ways: List<FulfillmentOptionDto> = emptyList(),
    /** Null until they are read. */
    val homes: List<BagHome>? = null,
    /** One of theirs isn't confirmed yet, and its address isn't shown to them. */
    val hasWaitingHome: Boolean = false,
    val homesFailed: Boolean = false,
    val home: BagHome? = null,
    /** Counts the addresses, so that something kept can say "another one" without saying which. */
    val version: Int = 0,
    val typed: Map<AddressField, String> = emptyMap(),
    /** What stands in the fields until "Done". */
    val draft: Map<AddressField, String> = emptyMap(),
    val typing: Boolean = false,
    val refused: RefusedAddress? = null,
    val times: List<DeliverySlotDto> = emptyList(),
    val time: DeliverySlotDto? = null,
    /** They picked it. One that was only the soonest is replaced without a word. */
    val timeOwn: Boolean = false,
    val timeProblem: String? = null,
    val full: Set<String> = emptySet(),
    val not: NotBrought? = null,
    /** Theirs, as on their account. */
    val name: String = "",
) {
    override fun toString(): String = "BagDeliveryUi(isOn=$isOn)"

    fun way(mode: String): FulfillmentOptionDto? = ways.firstOrNull { it.mode == mode }

    fun words(field: AddressField): String? = typed[field]?.trim()?.takeIf { it.isNotEmpty() }

    val recipient: String get() = words(AddressField.Recipient) ?: name

    /** Null until there is a home and somebody it is for. */
    val address: DeliveryAddressRequest?
        get() {
            val home = home?.takeIf { recipient.isNotEmpty() } ?: return null
            return DeliveryAddressRequest(
                recipient = recipient,
                street = home.street,
                unit = home.unit.ifEmpty { null },
                city = home.city,
                state = home.state,
                zip = home.zip,
                phone = words(AddressField.Phone),
                wayIn = words(AddressField.WayIn),
            )
        }

    /** Nothing is missing for a bag that is brought: where to, when, and its tax. And what is on screen was priced for the way it goes. */
    fun isReady(preview: OrderPreviewDto): Boolean =
        if (isOn) {
            address != null && !typing && refused == null && time != null && preview.fulfillment?.taxKnown == true
        } else {
            preview.fulfillment == null
        }

    fun goingTo(home: BagHome?): BagDeliveryUi {
        val next = copy(home = home, version = version + 1, refused = null, typing = false)
        return if (home != null && recipient.isEmpty()) next.startTyping() else next
    }

    fun startTyping(): BagDeliveryUi = copy(draft = typed + (AddressField.Recipient to recipient), typing = true)

    fun drafting(
        field: AddressField,
        text: String,
    ): BagDeliveryUi = copy(draft = draft + (field to text.take(field.most)), refused = refused?.takeIf { it.field != field })

    /** The server didn't take something of it: it is put right where it was typed. */
    fun refusing(
        key: String,
        text: String,
    ): BagDeliveryUi {
        val field = AddressField.entries.firstOrNull { it.key == key }
        val at = if (field != null && !typing) startTyping() else this
        return at.copy(refused = RefusedAddress(field, text))
    }

    /** The times the server just sent, without those that turned out to be gone. */
    fun offering(times: List<DeliverySlotDto>): BagDeliveryUi = copy(times = times.filterNot { it.startAt in full })

    /** The time can't be had any more. One nobody had chosen goes without a word, unless they were just ordering for it ([always]). */
    fun losingTime(
        words: String,
        always: Boolean = false,
    ): BagDeliveryUi {
        val gone = full + listOfNotNull(time?.startAt)
        return copy(
            full = gone,
            timeProblem = words.takeIf { timeOwn || always },
            time = null,
            timeOwn = false,
            times = times.filterNot { it.startAt in gone },
        )
    }
}

/** What of the bag the shop doesn't bring. */
internal val StorefrontCheckoutUi.notBrought: List<BagLine>
    get() {
        val ids = delivery.way(BY_DELIVERY)?.blockedItemIds ?: delivery.not?.said?.blockedItemIds ?: return emptyList()
        return bag.lines.filter { it.itemId in ids }
    }

/** Those whose address they can see: one they only asked to join, or still have to prove, has none here. */
private fun MyHome.asBagHome(): BagHome? {
    val parts = listOf(address, city, state, zipcode)
    if (parts.any { it.isNullOrBlank() }) return null
    return BagHome(
        id = id,
        title = name?.takeIf { it.isNotBlank() } ?: "Home",
        street = address.orEmpty(),
        unit = address2.orEmpty(),
        city = city.orEmpty(),
        state = state.orEmpty(),
        zip = zipcode.orEmpty(),
    )
}

private const val TIME_FULL = "That delivery time just filled up. Choose another time."
private const val TIME_GONE = "That delivery time is no longer available. Choose another time."
private val ADDRESS_KEYS = setOf("address", "recipient", "street", "unit", "city", "state", "zip", "phone", "way_in")

/**
 * Picked up, or brought by the shop. The server says with every price whether this bag can be brought, to that home and when; where it
 * can't, the bag is for pickup again and says why, with a way on. A shop that brings nothing says nothing of it, and nothing shows.
 */
class BagDelivery internal constructor(
    private val ui: MutableStateFlow<StorefrontCheckoutUi>,
    private val homes: HomesRepository,
    private val scope: CoroutineScope,
    /** The person's own name. */
    private val name: () -> String,
    /** Changes the bag that is kept on the phone. */
    private val keep: ((StorefrontBag) -> StorefrontBag) -> Unit,
    /** Asks the server about the bag as it is now. */
    private val ask: () -> Unit,
) {
    private var reading: Job? = null
    private val now: BagDeliveryUi get() = ui.value.delivery

    private fun set(change: (BagDeliveryUi) -> BagDeliveryUi) = ui.update { it.copy(delivery = change(it.delivery)) }

    // ---- choosing ----

    fun getBy(mode: String) {
        if (ui.value.placing) return
        // What was said when it was refused isn't so any more.
        ui.update { it.copy(notice = null) }
        // A home that didn't do is no reason against the bag: another one is theirs to choose.
        val reason = now.way(BY_DELIVERY)?.reason?.let { NotBroughtFor.of(it) ?: NotBroughtFor.Closed }?.takeUnless { it.isAboutHome }
        when {
            mode != BY_DELIVERY -> bring(false)
            // What stands in the way of this very bag is known already: said at once, and the bag stays as it is.
            reason != null -> cannot(NotBrought(reason))
            now.homes?.isEmpty() == true -> cannot(NotBrought(NotBroughtFor.NeedsHome))
            else -> bring(true)
        }
    }

    private fun bring(on: Boolean) {
        val another = now.isOn != on
        set { it.copy(isOn = on, not = null) }
        keep { it.copy(delivers = on) }
        if (on) readHomes()
        if (another) ask()
    }

    /** It can't be brought after all: the bag is for pickup, and says why. */
    private fun cannot(not: NotBrought) {
        val wasOn = now.isOn
        set {
            val next = it.copy(isOn = false, not = not)
            if (not.reason?.isAboutHome == true) next.goingTo(null) else next
        }
        // Adding a home brings them back to a delivery.
        keep { it.copy(delivers = not.reason == NotBroughtFor.NeedsHome) }
        if (wasOn) ask()
    }

    /** "Add something small", or a home first: opened again, the bag is to be brought. */
    fun nextTime() = keep { it.copy(delivers = true) }

    /** What the shop doesn't bring goes, and the rest is brought. */
    fun takeOutNotBrought() {
        val keys = ui.value.notBrought.map { it.key }.toSet()
        set { it.copy(isOn = true, not = null) }
        // The bag without them is another one, and is asked about by itself.
        keep { bag -> keys.fold(bag) { left, key -> left.stepping(key, -StorefrontBag.MAX_QUANTITY) }.copy(delivers = true) }
        readHomes()
    }

    // ---- where to ----

    fun goTo(home: BagHome?) {
        set { it.goingTo(home) }
        ask()
    }

    fun startTyping() = set { it.startTyping() }

    fun type(
        field: AddressField,
        text: String,
    ) = set { it.drafting(field, text) }

    fun doneTyping() {
        if (now.draft[AddressField.Recipient].isNullOrBlank()) {
            return set { it.copy(refused = RefusedAddress(AddressField.Recipient, "Enter who it is for.")) }
        }
        set { it.copy(typed = it.draft, typing = false, refused = null, version = it.version + 1) }
        ask()
    }

    /** Their homes on Pantopus, read once there is something to choose. The list kept here can be older than a home they just added. */
    fun readHomes() {
        if (now.homes != null || reading?.isActive == true) return
        val mine = name()
        set { it.copy(homesFailed = false, name = mine) }
        reading =
            scope.launch {
                val kept = homes.myHomesStored().data?.homes
                val enough = kept.orEmpty().any { it.asBagHome() != null }
                val list = if (enough) kept else homes.myHomesStored(force = true).data?.homes ?: kept
                // Another person signed in meanwhile: these are nothing to them.
                if (mine != name()) return@launch
                if (list == null) return@launch set { it.copy(homesFailed = true) }
                val usable = list.mapNotNull { it.asBagHome() }
                set { it.copy(homes = usable, hasWaitingHome = list.any { home -> home.accessKind == "verification" }) }
                if (usable.isEmpty()) {
                    if (now.isOn) cannot(NotBrought(NotBroughtFor.NeedsHome))
                } else if (now.not?.reason == NotBroughtFor.NeedsHome) {
                    bring(true)
                }
            }
    }

    // ---- when ----

    fun pick(slot: DeliverySlotDto) {
        set { it.copy(time = slot, timeOwn = true, timeProblem = null) }
        ask()
    }

    // ---- what the server says ----

    /** Both ways as the server just priced them. False when this answer isn't shown: the bag is for pickup again, or is asked about anew. */
    fun take(preview: OrderPreviewDto): Boolean {
        set { it.copy(ways = preview.ways.orEmpty().filter { way -> way.mode == BY_PICKUP || way.mode == BY_DELIVERY }) }
        if (now.ways.isNotEmpty() || now.isOn) readHomes()
        if (!now.isOn) {
            followBag()
            return true
        }
        if (now.homes?.isEmpty() == true) {
            cannot(NotBrought(NotBroughtFor.NeedsHome))
            return false
        }
        val said = preview.fulfillment ?: return true
        val reason = NotBroughtFor.of(said.reason)
        return when {
            said.reason == null -> takeTimes(said, preview)
            reason?.isAboutHome == true && preview.paymentModesAvailable?.payAtPickupIneligibleReason == "guest_sign_in_required" -> {
                // Taken for nobody, who has no home: that is no word on theirs.
                ui.update { it.copy(preview = null, pricing = false, failed = "We couldn't check your account. Please try again.") }
                false
            }
            else -> {
                val words = preview.warnings.orEmpty().firstOrNull { it.code == CommerceCode.DELIVERY_UNAVAILABLE }?.message
                cannot(NotBrought(reason, words, said))
                false
            }
        }
    }

    private fun takeTimes(
        said: BagFulfillmentDto,
        preview: OrderPreviewDto,
    ): Boolean {
        val gone = setOf(CommerceCode.SLOT_FULL, CommerceCode.SLOT_UNAVAILABLE)
        val refused = preview.warnings.orEmpty().firstOrNull { it.code in gone }
        set {
            val left = if (refused == null) it else it.losingTime(timeWords(refused.code))
            left.offering(said.times.orEmpty())
        }
        val soonest = now.times.firstOrNull()
        if (soonest == null) {
            cannot(NotBrought(NotBroughtFor.NoTime, said = said))
            return false
        }
        if (now.time != null || now.timeProblem != null) return true
        set { it.copy(time = soonest, timeOwn = false) }
        // Without a home nothing can be ordered yet, so the time is asked about together with it.
        if (now.address == null) return true
        ask()
        return false
    }

    private fun timeWords(code: String?): String = if (code == CommerceCode.SLOT_FULL) TIME_FULL else TIME_GONE

    /** What was said of the bag follows the bag: over once it can go, another reason once that is the one. */
    private fun followBag() {
        val before = now.not?.reason?.takeIf { it.isAboutBag } ?: return
        val reason = now.way(BY_DELIVERY)?.reason
        when {
            reason == null -> set { it.copy(not = null) }
            reason != before.key -> set { it.copy(not = NotBrought(NotBroughtFor.of(reason) ?: NotBroughtFor.Closed)) }
        }
    }

    /** A refusal that is about the delivery itself: said where it is put right. */
    fun takes(problem: CommerceProblem): Boolean {
        if (!now.isOn) return false
        val ordering = ui.value.placing
        when {
            problem.code == CommerceCode.DELIVERY_UNAVAILABLE -> {
                over()
                val reason = problem.reason ?: NotBroughtFor.Closed.key
                cannot(NotBrought(NotBroughtFor.of(reason), problem.message, ui.value.preview?.fulfillment))
            }
            problem.code == CommerceCode.SLOT_FULL || problem.code == CommerceCode.SLOT_UNAVAILABLE -> {
                over()
                set { it.losingTime(timeWords(problem.code), always = ordering) }
                ask()
            }
            problem.code == CommerceCode.VALIDATION && problem.field in ADDRESS_KEYS -> {
                over()
                // What it comes to isn't known until that is right.
                ui.update { it.copy(preview = null, pricing = false, warning = null, warningCode = null) }
                set { it.refusing(problem.field.orEmpty(), problem.message) }
            }
            else -> return false
        }
        return true
    }

    private fun over() = ui.update { it.copy(placing = false, sheet = null) }
}

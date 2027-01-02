@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemDto
import app.pantopus.android.data.api.models.orders.BroughtCountDto
import app.pantopus.android.data.api.models.orders.DeliveryExampleDto
import app.pantopus.android.data.api.models.orders.DeliveryHoursDto
import app.pantopus.android.data.api.models.orders.DeliverySettingsDto
import app.pantopus.android.data.api.models.orders.DeliverySettingsOwnerDto
import app.pantopus.android.ui.screens.businesses.money.MoneyText

// A shop's own delivery in its ordering settings (as `DeliverySettings.tsx` on the web and `DeliverySettingsModel` on iOS): what is
// typed, what can be sent of it, and what is said. What stands in the way of turning it on, and every sum, is the server's.

/** What a message on the page can be about, by the server's own names. [money]: decides what somebody is charged. */
enum class DeliveryField(
    val key: String,
    val money: Boolean = false,
) {
    Enabled("enabled", money = true),
    Fee("fee_cents", money = true),
    Miles("max_miles"),
    Least("min_order_cents", money = true),
    Times("times"),
    Notice("notice_minutes"),
    Line("free_from_cents", money = true),
    Seal("seal"),

    /** Nothing on the page in particular. */
    Save("save"),
    ;

    companion object {
        fun of(key: String?): DeliveryField? = entries.firstOrNull { it.key == key?.removePrefix("delivery.") }
    }
}

/** From when a delivery is free, as it is chosen. */
sealed interface FreeLine {
    data class From(
        val cents: Int,
    ) : FreeLine

    data object Never : FreeLine

    /** The amount typed beside it. */
    data object Other : FreeLine
}

/** What was typed for an amount that may also be none. */
sealed interface TypedLimit {
    /** Null: none. */
    data class Is(
        val cents: Int?,
    ) : TypedLimit

    data object NoAmount : TypedLimit
}

/** The page's answers, as they are typed. */
data class DeliveryForm(
    val on: Boolean = false,
    val fee: String = "",
    val miles: String = "",
    val least: String = "",
    val times: List<DeliveryHoursDto> = emptyList(),
    val notice: Int = DAY_MINUTES,
    val seals: Boolean = false,
    /** Null for a line that wasn't saved right: nothing is chosen for them. */
    val line: FreeLine? = null,
    val other: String = "",
) {
    constructor(saved: DeliverySettingsDto) : this(
        on = saved.enabled,
        fee = money(saved.feeCents),
        miles = saved.maxMiles?.toString().orEmpty(),
        least = money(saved.minOrderCents),
        times = saved.times.orEmpty(),
        notice = saved.noticeMinutes ?: DAY_MINUTES,
        seals = saved.seal == true,
        line =
            when (val cents = saved.freeFromCents) {
                null -> FreeLine.Never.takeUnless { DeliveryField.Line.key in saved.wrong }
                in LINES -> FreeLine.From(cents)
                else -> FreeLine.Other
            },
        other = money(saved.freeFromCents?.takeUnless { it in LINES }),
    )

    /** Null while what is typed is no amount. */
    val feeCents: Int? get() = MoneyText.centsFromDollars(fee)

    val leastLimit: TypedLimit get() = if (least.isBlank()) TypedLimit.Is(null) else limit(least)

    val lineLimit: TypedLimit get() =
        when (line) {
            is FreeLine.From -> TypedLimit.Is(line.cents)
            FreeLine.Never -> TypedLimit.Is(null)
            FreeLine.Other -> limit(other)
            null -> TypedLimit.NoAmount
        }

    val milesCount: Int? get() = miles.trim().toIntOrNull()?.takeIf { it in 1..MOST_MILES }

    /** The same days, in whatever order they were chosen, are the same answer. */
    val sorted: DeliveryForm get() = copy(times = times.sortedBy { it.day })

    companion object {
        val LINES = listOf(3_500, 5_000, 7_500)
        private const val DAY_MINUTES = 1_440
        private const val MOST_MILES = 50

        fun money(cents: Int?): String = cents?.let(MoneyText::money).orEmpty()

        /** Nothing can be "free from $0.00": that is another answer. */
        fun limit(typed: String): TypedLimit =
            MoneyText.centsFromDollars(typed)?.takeIf { it > 0 }?.let { TypedLimit.Is(it) } ?: TypedLimit.NoAmount
    }
}

data class DeliveryProblem(
    val field: DeliveryField,
    val text: String,
)

/** The amounts an example order is worked out with. */
data class ExampleAsk(
    val feeCents: Int,
    val freeFromCents: Int?,
    val minOrderCents: Int?,
    val withOffer: Boolean,
)

data class DeliveryExampleUi(
    val told: DeliveryExampleDto? = null,
    val problem: String? = null,
    /** What is shown is about to change: the amounts moved on. */
    val settling: Boolean = false,
    val withOffer: Boolean = true,
)

data class BroughtItem(
    val id: String,
    val name: String,
    val priceCents: Int?,
    val brought: Boolean,
    /** What one costs more to ship; null for nothing of its own. */
    val bigItemCents: Int? = null,
)

/** "Items you bring" or "Items you ship", while it is open. */
data class BroughtUi(
    /** Null until they are read. */
    val items: List<BroughtItem>? = null,
    /** Only what was tapped here: an item somebody else changed meanwhile isn't put back. */
    val tapped: Map<String, Boolean> = emptyMap(),
    val saving: Boolean = false,
    val error: String? = null,
    /** What a big item costs more to ship, as typed here. */
    val more: Map<String, String> = emptyMap(),
) {
    fun ticked(item: BroughtItem): Boolean = tapped[item.id] ?: item.brought

    val everyTicked: Boolean get() = !items.isNullOrEmpty() && items.all(::ticked)

    val changed: List<BroughtItem> get() = items.orEmpty().filter { ticked(it) != it.brought }

    fun moreOf(item: BroughtItem): String = more[item.id] ?: DeliveryForm.money(item.bigItemCents)

    /** What the typed amount says: an empty box and zero are nothing more. */
    fun moreLimit(item: BroughtItem): TypedLimit {
        val typed = moreOf(item)
        if (typed.isBlank()) return TypedLimit.Is(null)
        val cents = MoneyText.centsFromDollars(typed)
        return if (cents == null || cents > MOST_LINE_CENTS) TypedLimit.NoAmount else TypedLimit.Is(cents.takeIf { it > 0 })
    }

    /** The big-item amounts to save: of ticked items, and only what changed. */
    val priced: List<BroughtItem> get() =
        items.orEmpty().filter { it.id in more && ticked(it) && moreLimit(it) != TypedLimit.Is(it.bigItemCents) }

    val dirty: Boolean get() = changed.isNotEmpty() || priced.isNotEmpty()

    fun ticking(item: BroughtItem): BroughtUi = copy(tapped = tapped + (item.id to !ticked(item)))

    fun tickingEvery(): BroughtUi {
        val on = !everyTicked
        return copy(tapped = items.orEmpty().associate { it.id to on })
    }
}

/** Of [items], those people can order, each ticked where it can be had by [mode]. */
internal fun choosable(
    items: List<BusinessCatalogManagedItemDto>,
    mode: String,
): List<BroughtItem> =
    items
        .filter { it.status == "active" && it.isOrderable == true }
        .map { BroughtItem(it.id, it.name, it.priceCents, it.fulfillmentModes?.contains(mode) == true, it.bigItemCents) }

/** The most a fee, and a line or smallest order, may be: the server's limits. */
internal const val MOST_FEE_CENTS = 10_000
internal const val MOST_LINE_CENTS = 1_000_000

data class DeliverySettingsUi(
    /** As the server has it, and what this person may do; null until it was read. */
    val owner: DeliverySettingsOwnerDto? = null,
    val open: Boolean = false,
    /** The page has its answers, and they can be typed in. */
    val ready: Boolean = false,
    val failed: String? = null,
    val form: DeliveryForm = DeliveryForm(),
    val problems: List<DeliveryProblem> = emptyList(),
    /** Counted, so that the same refusal twice is shown twice. */
    val refusals: Int = 0,
    val saving: Boolean = false,
    /** "Saved.", until something else is typed. */
    val done: String? = null,
    val daysOpen: Boolean = false,
    val example: DeliveryExampleUi = DeliveryExampleUi(),
    val bringing: BroughtUi? = null,
) {
    val saved: DeliverySettingsDto? get() = owner?.delivery
    val canEdit: Boolean get() = owner?.canEdit == true
    val canEditMoney: Boolean get() = canEdit && owner?.canEditMoney == true

    /** While it was on, it can always be turned off, and on again before that is saved. */
    val canSwitch: Boolean get() = canEditMoney && (saved?.canTurnOn == true || saved?.enabled == true)

    /** A server that knows no seal doesn't offer it. */
    val knowsSeal: Boolean get() = saved?.seal != null || isWrong(DeliveryField.Seal)

    fun mayChange(field: DeliveryField): Boolean = if (field.money) canEditMoney else canEdit

    val changed: Boolean get() = ready && saved?.let { DeliveryForm(it).sorted } != form.sorted

    /** The way in stands in the ordering settings once a shop can have delivery, as on the web. */
    val wayIn: String? get() =
        saved?.takeIf { canEdit && (it.canTurnOn || it.enabled) }?.let {
            when {
                it.delivers -> "On. What you charge, how far and when."
                it.enabled -> "On, but customers can’t get it right now. See why."
                else -> "Off. Choose what you charge, how far and when."
            }
        }

    fun isWrong(field: DeliveryField): Boolean = saved?.wrong?.contains(field.key) == true

    /** An empty box says "none", but not where what was saved isn't right: that is chosen again. */
    val leastLimit: TypedLimit get() =
        form.leastLimit.takeUnless { it == TypedLimit.Is(null) && isWrong(DeliveryField.Least) } ?: TypedLimit.NoAmount

    /** The amounts for the example; null while one of them is no amount. */
    val exampleAsk: ExampleAsk? get() {
        val fee = form.feeCents?.takeIf { it <= MOST_FEE_CENTS } ?: return null
        val line = form.lineLimit as? TypedLimit.Is ?: return null
        return (leastLimit as? TypedLimit.Is)?.let { ExampleAsk(fee, line.cents, it.cents, example.withOffer) }
    }

    /** What is said under a field. */
    fun said(field: DeliveryField): String? {
        val isSwitch = field == DeliveryField.Enabled || field == DeliveryField.Seal
        val asked = !isSwitch && isWrong(field) && mayChange(field)
        return problems.firstOrNull { it.field == field }?.text ?: "This wasn’t saved right. Choose it again.".takeIf { asked }
    }

    /** The reason beside the switch: a refusal of it, or why it can't be turned on, or why nobody can get it. */
    val switchNote: String? get() = said(DeliveryField.Enabled) ?: saved?.whyNot

    /** What is said over Save. */
    val barProblem: String? get() =
        if (problems.isEmpty()) null else problems.firstOrNull { it.field == DeliveryField.Save }?.text ?: "Look at what is marked above."

    /** What can't be saved as it is typed, in the order of the page. */
    fun check(): List<DeliveryProblem> =
        buildList {
            if (canEditMoney && form.feeCents.let { it == null || it > MOST_FEE_CENTS }) {
                add(DeliveryProblem(DeliveryField.Fee, "Enter $0 to $100, like 5.00."))
            }
            if (form.milesCount == null) add(DeliveryProblem(DeliveryField.Miles, "Enter 1 to 50 whole miles."))
            if (canEditMoney && tooMuch(leastLimit)) {
                add(DeliveryProblem(DeliveryField.Least, "Enter an amount up to $10,000, or leave it empty."))
            }
            val upside = DELIVERY_WEEK.firstOrNull { (day, _) -> form.times.any { it.day == day && it.from >= it.to } }
            if (upside != null) {
                add(DeliveryProblem(DeliveryField.Times, "Let ${upside.second} end later than it starts."))
            } else if (form.on && form.times.isEmpty()) {
                add(DeliveryProblem(DeliveryField.Times, "Choose at least one day."))
            }
            if (canEditMoney && tooMuch(form.lineLimit)) {
                val words = if (form.line == null) "Choose when delivery is free, or Never." else "Enter an amount up to $10,000."
                add(DeliveryProblem(DeliveryField.Line, words))
            }
        }

    /** Only what changed: something a colleague just changed isn't put back. The first time all of it, as it stands on the page. */
    fun changes(): Map<String, Any?> {
        val saved = saved ?: return emptyMap()
        val before = DeliveryForm(saved)
        return buildMap {
            fun send(
                field: DeliveryField,
                value: Any?,
                same: Boolean,
            ) {
                val asked = field.key in saved.unset || isWrong(field)
                if (mayChange(field) && (asked || !same)) put(field.key, value)
            }
            send(DeliveryField.Enabled, form.on, form.on == saved.enabled)
            send(DeliveryField.Fee, form.feeCents, form.feeCents == saved.feeCents)
            send(DeliveryField.Line, (form.lineLimit as? TypedLimit.Is)?.cents, form.lineLimit == before.lineLimit)
            send(DeliveryField.Least, (leastLimit as? TypedLimit.Is)?.cents, leastLimit == before.leastLimit)
            send(DeliveryField.Miles, form.milesCount, form.milesCount == saved.maxMiles)
            send(DeliveryField.Times, form.sorted.times, form.sorted.times == before.sorted.times)
            send(DeliveryField.Notice, form.notice, form.notice == saved.noticeMinutes)
            if (knowsSeal) send(DeliveryField.Seal, form.seals, form.seals == saved.seal)
        }
    }

    /** With [items] brought from now on; what is typed stays. */
    fun bringing(items: BroughtCountDto?): DeliverySettingsUi =
        copy(owner = owner?.copy(delivery = saved?.copy(items = items)), bringing = null)

    /** With what stands in the way now, and which items the shop brings; what is typed stays. */
    fun standing(now: DeliverySettingsDto): DeliverySettingsUi {
        val next = saved?.copy(items = now.items, delivers = now.delivers, canTurnOn = now.canTurnOn, whyNot = now.whyNot)
        return copy(owner = owner?.copy(delivery = next))
    }

    private fun tooMuch(limit: TypedLimit): Boolean = limit !is TypedLimit.Is || (limit.cents ?: 0) > MOST_LINE_CENTS
}

/** Monday first, as the shop plans its week. 0 is Sunday. */
internal val DELIVERY_WEEK =
    listOf(1 to "Monday", 2 to "Tuesday", 3 to "Wednesday", 4 to "Thursday", 5 to "Friday", 6 to "Saturday", 0 to "Sunday")

/** "Saturday, 11–1"; "Tue, Sat, 11–1"; "Tue, Sat" where their hours differ; null without any. */
internal fun deliveryDaysWords(times: List<DeliveryHoursDto>): String? {
    val all = DELIVERY_WEEK.mapNotNull { (day, name) -> times.firstOrNull { it.day == day }?.let { name to it } }
    val (name, hours) = all.firstOrNull() ?: return null
    if (all.size == 1) return "$name, ${deliverySpan(hours)}"
    val same = all.all { (_, one) -> one.from == hours.from && one.to == hours.to }
    val names = all.joinToString(", ") { it.first.take(SHORT_DAY) }
    return if (same) "$names, ${deliverySpan(hours)}" else names
}

/** "11–1"; with AM and PM where that could be read two ways. */
internal fun deliverySpan(hours: DeliveryHoursDto): String {
    val plain = hours.from >= "07:00" && hours.to <= "18:59" && hourOf(hours.to) - hourOf(hours.from) < NOON
    return "${deliveryClock(hours.from, half = !plain)}–${deliveryClock(hours.to, half = !plain)}"
}

/** "11", "1:30 PM". */
internal fun deliveryClock(
    time: String,
    half: Boolean = true,
): String {
    val hour = hourOf(time)
    val minute = time.takeLast(2)
    val of = if (hour < NOON) " AM" else " PM"
    return "${(hour % NOON).let { if (it == 0) NOON else it }}${if (minute == "00") "" else ":$minute"}${if (half) of else ""}"
}

internal fun hourOf(time: String): Int = time.take(2).toIntOrNull() ?: 0

private const val NOON = 12
private const val SHORT_DAY = 3

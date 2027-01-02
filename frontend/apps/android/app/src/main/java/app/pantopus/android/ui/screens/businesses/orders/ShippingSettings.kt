@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import app.pantopus.android.data.api.models.orders.ShippedCountDto
import app.pantopus.android.data.api.models.orders.ShippingSettingsDto
import app.pantopus.android.data.api.models.orders.ShippingSettingsOwnerDto

// A shop's shipping in its ordering settings, beside its delivery (DeliverySettings.kt) and in its parts: what is typed, what can be
// sent of it, and what is said. What stands in the way of turning it on, and every sum, is the server's.

/** What a message on the page can be about, by the server's own names. [money]: decides what somebody is charged. */
enum class ShippingField(
    val key: String,
    val money: Boolean = false,
) {
    Enabled("enabled", money = true),
    Fee("fee_cents", money = true),
    Days("leaves_within_days"),
    Line("free_from_cents", money = true),

    /** Nothing on the page in particular. */
    Save("save"),
    ;

    /** The field's test tag. */
    val tag: String get() = "shippingSettings.$key"

    companion object {
        fun of(key: String?): ShippingField? = entries.firstOrNull { it.key == key?.removePrefix("shipping.") }
    }
}

/** The page's answers, as they are typed. */
data class ShippingForm(
    val on: Boolean = false,
    val fee: String = "",
    /** Business days. */
    val days: Int = START_DAYS,
    val line: FreeLine? = null,
    val other: String = "",
) {
    constructor(saved: ShippingSettingsDto) : this(
        on = saved.enabled,
        fee = DeliveryForm.money(saved.feeCents),
        days = saved.leavesWithinDays ?: START_DAYS,
        line =
            when (val cents = saved.freeFromCents) {
                null -> FreeLine.Never.takeUnless { ShippingField.Line.key in saved.wrong }
                in DeliveryForm.LINES -> FreeLine.From(cents)
                else -> FreeLine.Other
            },
        other = DeliveryForm.money(saved.freeFromCents?.takeUnless { it in DeliveryForm.LINES }),
    )

    /** Null while what is typed is no amount. */
    val feeCents: Int? get() = DeliveryForm(fee = fee).feeCents

    val lineLimit: TypedLimit get() = DeliveryForm(line = line, other = other).lineLimit

    private companion object {
        const val START_DAYS = 2
    }
}

data class ShippingProblem(
    val field: ShippingField,
    val text: String,
)

/** The amounts an example order is worked out with. */
data class ShippingAsk(
    val feeCents: Int,
    val freeFromCents: Int?,
    val withOffer: Boolean,
)

data class ShippingSettingsUi(
    /** As the server has it, and what this person may do; null until it was read. */
    val owner: ShippingSettingsOwnerDto? = null,
    val open: Boolean = false,
    val ready: Boolean = false,
    val failed: String? = null,
    val form: ShippingForm = ShippingForm(),
    val problems: List<ShippingProblem> = emptyList(),
    /** Counted, so that the same refusal twice is shown twice. */
    val refusals: Int = 0,
    val saving: Boolean = false,
    /** "Saved.", until something else is typed. */
    val done: String? = null,
    val example: DeliveryExampleUi = DeliveryExampleUi(),
    /** "Items you ship", while it is open. */
    val choosing: BroughtUi? = null,
) {
    val saved: ShippingSettingsDto? get() = owner?.shipping
    val canEdit: Boolean get() = owner?.canEdit == true
    val canEditMoney: Boolean get() = canEdit && owner?.canEditMoney == true

    /** While it was on, it can always be turned off, and on again before that is saved. */
    val canSwitch: Boolean get() = canEditMoney && (saved?.canTurnOn == true || saved?.enabled == true)

    fun mayChange(field: ShippingField): Boolean = if (field.money) canEditMoney else canEdit

    val changed: Boolean get() = ready && saved?.let { ShippingForm(it) } != form

    /** As delivery's: the way in stands once a shop can have shipping. */
    val wayIn: String? get() =
        saved?.takeIf { canEdit && (it.canTurnOn || it.enabled) }?.let {
            when {
                it.ships -> "On. What you charge, when it leaves and what you ship."
                it.enabled -> "On, but customers can’t get it right now. See why."
                else -> "Off. Choose what you charge, when it leaves and what you ship."
            }
        }

    private fun isWrong(field: ShippingField): Boolean = saved?.wrong?.contains(field.key) == true

    /** The amounts for the example; null while one of them is no amount. */
    val exampleAsk: ShippingAsk? get() {
        val fee = form.feeCents?.takeIf { it <= MOST_FEE_CENTS } ?: return null
        val line = form.lineLimit as? TypedLimit.Is ?: return null
        return ShippingAsk(fee, line.cents, example.withOffer)
    }

    /** What is said under a field. */
    fun said(field: ShippingField): String? {
        val asked = field != ShippingField.Enabled && isWrong(field) && mayChange(field)
        return problems.firstOrNull { it.field == field }?.text ?: "This wasn’t saved right. Choose it again.".takeIf { asked }
    }

    /** The reason beside the switch: a refusal of it, or why it can't be turned on, or why nobody can get it. */
    val switchNote: String? get() = said(ShippingField.Enabled) ?: saved?.whyNot

    /** What is said over Save. */
    val barProblem: String? get() =
        if (problems.isEmpty()) null else problems.firstOrNull { it.field == ShippingField.Save }?.text ?: "Look at what is marked above."

    /** What can't be saved as it is typed, in the order of the page. */
    fun check(): List<ShippingProblem> =
        buildList {
            if (canEditMoney && form.feeCents.let { it == null || it > MOST_FEE_CENTS }) {
                add(ShippingProblem(ShippingField.Fee, "Enter $0 to $100, like 6.99."))
            }
            val line = form.lineLimit
            if (canEditMoney && (line !is TypedLimit.Is || (line.cents ?: 0) > MOST_LINE_CENTS)) {
                val words = if (form.line == null) "Choose when shipping is free, or Never." else "Enter an amount up to $10,000."
                add(ShippingProblem(ShippingField.Line, words))
            }
        }

    /** Only what changed: something a colleague just changed isn't put back. The first time all of it, as it stands on the page. */
    fun changes(): Map<String, Any?> {
        val saved = saved ?: return emptyMap()
        val before = ShippingForm(saved)
        return buildMap {
            fun send(
                field: ShippingField,
                value: Any?,
                same: Boolean,
            ) {
                val asked = field.key in saved.unset || isWrong(field)
                if (mayChange(field) && (asked || !same)) put(field.key, value)
            }
            send(ShippingField.Enabled, form.on, form.on == saved.enabled)
            send(ShippingField.Fee, form.feeCents, form.feeCents == saved.feeCents)
            send(ShippingField.Line, (form.lineLimit as? TypedLimit.Is)?.cents, form.lineLimit == before.lineLimit)
            send(ShippingField.Days, form.days, form.days == saved.leavesWithinDays)
        }
    }

    /** With [items] shipped from now on; what is typed stays. */
    fun choosing(items: ShippedCountDto?): ShippingSettingsUi =
        copy(owner = owner?.copy(shipping = saved?.copy(items = items)), choosing = null)

    /** With what stands in the way now, and which items the shop ships; what is typed stays. */
    fun standing(now: ShippingSettingsDto): ShippingSettingsUi {
        val next = saved?.copy(items = now.items, ships = now.ships, canTurnOn = now.canTurnOn, whyNot = now.whyNot)
        return copy(owner = owner?.copy(shipping = next))
    }
}

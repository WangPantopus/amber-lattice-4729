@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.DealWindowDto
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import app.pantopus.android.ui.screens.deals.windowsProblem
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a seller confirms about an item and how it changes hands, while it is typed (docs/product/deal-agent/
 * 07-items-contract.md, sections 3 and 4), and what goes out. A suggestion never gets in here by itself: only a tap does it.
 */
data class ItemDraft(
    /** Null: as the words say, until one is chosen. */
    val kind: String? = null,
    /** "yes", "3", or a size's three sides as typed: "84|36|33". */
    val answers: Map<String, String> = emptyMap(),
    /** Said for a private match, and proposed for the public listing it became: a tap confirms each one again. */
    val proposed: Map<String, String> = emptyMap(),
    // Nothing is said until the seller says it: both ways start off.
    val pickup: Boolean = false,
    val pickupTimes: List<DealWindowDto> = listOf(AFTER_WORK),
    val delivery: Boolean = false,
    val miles: String = MILES,
    /** What they ask for bringing it; empty is free. */
    val price: String = "",
    val deliveryTimes: List<DealWindowDto> = listOf(SATURDAY),
    /** `buyer`, `seller`, or null: left open. */
    val loading: String? = null,
) {
    fun answered(
        key: String,
        said: String?,
    ): ItemDraft = copy(answers = if (said.isNullOrBlank() || said.all { it == BETWEEN }) answers - key else answers + (key to said))

    /** For everybody now: what was confirmed for people it fits is proposed again, never taken along. */
    fun asPublic(): ItemDraft = copy(answers = emptyMap(), proposed = proposed + answers)

    /** The three sides as typed: wide, deep, tall. */
    fun sides(key: String): List<String> = answers[key]?.split(BETWEEN)?.takeIf { it.size == SIDES } ?: List(SIDES) { "" }

    fun withSide(
        key: String,
        side: Int,
        typed: String,
    ): ItemDraft = answered(key, sides(key).mapIndexed { at, one -> if (at == side) typed else one }.joinToString(BETWEEN.toString()))

    /** What an answer can't be, or null. One that isn't given is fine. */
    fun problemOf(fact: FactRowDto): String? =
        when {
            answers[fact.key] == null || valueOf(fact) != null -> null
            fact.type == FactRowDto.SIZE -> "Fill in all three, up to ${fact.max ?: MOST_INCHES} inches each."
            else -> "From ${fact.min ?: 1} to ${fact.max ?: MOST_COUNT}."
        }

    /** One answer as the server takes it; null while nothing, or nothing right, is said. */
    private fun valueOf(fact: FactRowDto): Any? {
        val said = answers[fact.key] ?: return null
        return when (fact.type) {
            FactRowDto.SIZE -> {
                val typed = sides(fact.key).map { it.toDoubleOrNull() }
                val right = typed.all { it != null && it > 0 && it <= (fact.max ?: MOST_INCHES) }
                if (right) JSONObject().put("w", typed[0]).put("d", typed[1]).put("h", typed[2]) else null
            }
            FactRowDto.COUNT -> said.toIntOrNull()?.takeIf { it in (fact.min ?: 1)..(fact.max ?: MOST_COUNT) }
            else -> said
        }
    }

    /** The answer to one question on its own, as the server takes it; null while nothing, or nothing right, is said. */
    fun answerTo(fact: FactRowDto): Any? = valueOf(fact)

    val milesProblem: String? get() = "From 1 to 50 miles.".takeIf { delivery && miles.toIntOrNull() !in 1..MOST_MILES }

    fun priceProblem(free: Boolean): String? =
        "Up to $1,000.".takeIf { delivery && !free && (dollarsToCents(price.ifBlank { "0" }) ?: -1) !in 0..MOST_CENTS }

    val pickupProblem: String? get() = if (pickup) windowsProblem(pickupTimes, "Say when it can be picked up.") else null

    /** Of something that is only ever collected: there is always at least one time. */
    val comeByProblem: String? get() = windowsProblem(pickupTimes, "Add at least one time people can come by.")

    val deliveryProblem: String? get() = if (delivery) windowsProblem(deliveryTimes, "Say when you can bring it.") else null

    fun factsRight(list: FactListDto?): Boolean = list?.facts.orEmpty().all { problemOf(it) == null }

    fun handoffRight(free: Boolean): Boolean = listOf(pickupProblem, deliveryProblem, milesProblem, priceProblem(free)).all { it == null }

    /** What was confirmed, to save with a new listing. Only a kind lets people ask about the rest. */
    fun factsBody(list: FactListDto?): RawJson? = factsJson(list, emptyMap())?.let { RawJson(it.toString()) }

    fun handoffBody(
        list: FactListDto?,
        free: Boolean,
    ): RawJson? = handoffJson(list?.needsLoading == true, free)?.let { RawJson(it.toString()) }

    /** [before]: what the listing says now, so that what was taken back is taken back there. */
    private fun factsJson(
        list: FactListDto?,
        before: Map<String, String>,
    ): JSONObject? {
        val kind = list?.kind?.takeIf { list.facts.isNotEmpty() } ?: return null
        val facts = JSONObject()
        list.facts.forEach { fact ->
            val value = valueOf(fact)
            if (value != null) {
                facts.put(fact.key, value)
            } else if (fact.key in before) {
                facts.put(fact.key, JSONObject.NULL)
            }
        }
        return JSONObject().put("kind", kind).put("facts", facts)
    }

    /** Null: the seller says nothing about it. */
    private fun handoffJson(
        loads: Boolean,
        free: Boolean,
    ): JSONObject? {
        if (!pickup && !delivery) return null
        val bring =
            if (delivery) {
                JSONObject()
                    .put("miles", miles.toIntOrNull() ?: 0)
                    .put("price_cents", if (free) 0 else dollarsToCents(price) ?: 0)
                    .put("windows", windowsJson(deliveryTimes))
            } else {
                JSONObject.NULL
            }
        return JSONObject()
            .put("pickup", if (pickup) JSONObject().put("windows", windowsJson(pickupTimes)) else JSONObject.NULL)
            .put("delivery", bring)
            .put("loading", loading.takeIf { pickup && loads } ?: JSONObject.NULL)
    }

    /** What was changed on the form since [was] was read, and nothing else; null when nothing was. */
    fun changeFrom(
        was: ItemDraft,
        list: FactListDto?,
        free: Boolean,
    ): ItemChange? {
        val facts = factsJson(list, was.answers)
        facts?.optJSONObject("facts")?.let { said ->
            list?.facts.orEmpty().filter { was.answers[it.key] != null && was.sameAnswer(this, it) }.forEach { said.remove(it.key) }
            if (said.length() == 0) facts.remove("facts")
        }
        val loads = list?.needsLoading ?: (was.loading != null)
        val hours = handoffJson(loads, free)?.toString()
        val item = facts?.takeIf { it.has("facts") || it.optString("kind") != was.kind }
        val moved = hours != was.handoffJson(loads, free)?.toString()
        return if (item == null && !moved) null else ItemChange(item, moved, hours)
    }

    private fun sameAnswer(
        now: ItemDraft,
        fact: FactRowDto,
    ): Boolean = valueOf(fact)?.toString() == now.valueOf(fact)?.toString()

    /** As it is kept while the app is away. */
    fun toJson(): String =
        JSONObject()
            .put("kind", kind ?: JSONObject.NULL)
            .put("answers", JSONObject(answers))
            .put("proposed", JSONObject(proposed))
            .put("pickup", pickup)
            .put("pickupTimes", windowsJson(pickupTimes))
            .put("delivery", delivery)
            .put("miles", miles)
            .put("price", price)
            .put("deliveryTimes", windowsJson(deliveryTimes))
            .put("loading", loading ?: JSONObject.NULL)
            .toString()

    override fun toString(): String = "ItemDraft"

    companion object {
        private const val BETWEEN = '|'
        private const val SIDES = 3
        private const val MILES = "10"
        private const val MOST_MILES = 50
        private const val MOST_CENTS = 100_000
        private const val MOST_INCHES = 240
        private const val MOST_COUNT = 99
        private val AFTER_WORK = DealWindowDto(listOf(1, 2, 3, 4, 5), "16:00", "18:00")
        private val SATURDAY = DealWindowDto(listOf(6), "10:00", "12:00")

        /** What other hours start with. */
        val ANOTHER = DealWindowDto(emptyList(), "10:00", "12:00")

        /** "84 wide, 36 deep, 33 tall", of what is kept as "84|36|33". */
        fun sidesInWords(typed: String): String =
            typed.split(BETWEEN).zip(listOf("wide", "deep", "tall")).joinToString { (inches, side) -> "$inches $side" }

        /** As the listing has it now. */
        fun of(item: ItemBlockDto): ItemDraft {
            val empty = ItemDraft()
            val hand = item.handoff
            return ItemDraft(
                kind = item.kind,
                answers = item.facts.mapNotNull { fact -> typed(fact.value)?.let { fact.key to it } }.toMap(),
                pickup = hand?.pickup != null,
                pickupTimes = hand?.pickup?.windows?.ifEmpty { null } ?: empty.pickupTimes,
                delivery = hand?.delivery != null,
                miles = hand?.delivery?.miles?.toString() ?: MILES,
                price = hand?.delivery?.priceCents?.takeIf { it > 0 }?.let { typedDollars(it / 100.0) }.orEmpty(),
                deliveryTimes = hand?.delivery?.windows?.ifEmpty { null } ?: empty.deliveryTimes,
                loading = hand?.loading,
            )
        }

        /** A value from the server as somebody would have typed it. */
        fun typed(value: Any?): String? =
            when (value) {
                is Map<*, *> -> listOf("w", "d", "h").map { typed(value[it]).orEmpty() }.joinToString(BETWEEN.toString())
                is Number -> value.toDouble().let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }
                else -> value?.toString()
            }

        private fun pairsOf(said: JSONObject?): Map<String, String> {
            val pairs = mutableMapOf<String, String>()
            said?.keys()?.forEach { key -> pairs[key.toString()] = said.getString(key.toString()) }
            return pairs
        }

        fun fromJson(json: String?): ItemDraft? =
            json?.let {
                runCatching {
                    val kept = JSONObject(it)
                    ItemDraft(
                        kind = kept.text("kind"),
                        answers = pairsOf(kept.getJSONObject("answers")),
                        proposed = pairsOf(kept.optJSONObject("proposed")),
                        pickup = kept.getBoolean("pickup"),
                        pickupTimes = windowsOf(kept.getJSONArray("pickupTimes")),
                        delivery = kept.getBoolean("delivery"),
                        miles = kept.getString("miles"),
                        price = kept.getString("price"),
                        deliveryTimes = windowsOf(kept.getJSONArray("deliveryTimes")),
                        loading = kept.text("loading"),
                    )
                }.getOrNull()
            }

        private fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)

        private fun windowsJson(windows: List<DealWindowDto>): JSONArray =
            JSONArray(windows.map { JSONObject().put("days", JSONArray(it.days)).put("from", it.from).put("to", it.to) })

        private fun windowsOf(kept: JSONArray): List<DealWindowDto> =
            (0 until kept.length()).map { at ->
                val one = kept.getJSONObject(at)
                val days = one.getJSONArray("days")
                DealWindowDto((0 until days.length()).map(days::getInt), one.getString("from"), one.getString("to"))
            }
    }
}

/** What a seller changed about an item. [hours] null while [moved]: they say nothing about it any more. */
class ItemChange(
    private val facts: JSONObject?,
    private val moved: Boolean,
    private val hours: String?,
) {
    /** For the item's own address, over what was read. */
    fun over(factsVersion: Int): RawJson {
        val body = JSONObject(facts?.toString() ?: "{}").put("facts_version", factsVersion)
        if (moved) body.put("handoff", hours?.let(::JSONObject) ?: JSONObject.NULL)
        return RawJson(body.toString())
    }

    /** With the listing's other fields, when its category changes too. */
    val item: RawJson? get() = facts?.let { RawJson(it.toString()) }
    val handoff: RawJson? get() = RawJson(hours ?: "null").takeIf { moved }

    override fun toString(): String = "ItemChange"
}

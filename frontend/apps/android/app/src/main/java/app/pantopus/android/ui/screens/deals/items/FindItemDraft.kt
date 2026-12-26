@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.data.api.models.deals.ItemGoalTermsDto
import app.pantopus.android.data.api.models.deals.ItemMustDto
import app.pantopus.android.ui.screens.deals.FirstOffer
import app.pantopus.android.ui.screens.deals.bid.asTyped
import app.pantopus.android.ui.screens.deals.learning.RepeatDraft
import org.json.JSONArray
import org.json.JSONObject

/**
 * "Find it for me" while it is written (docs/product/deal-agent/07-items-contract.md, section 7). Whatever isn't touched is left
 * to the server, which says it back: the kind the words mean, and until when to look. A limit is only the buyer's: it survives a
 * turned phone, and is sent nowhere but to the route that reads the terms back.
 */
data class FindItemDraft(
    val searchId: String? = null,
    /** A quiet heads-up that Pantopus handles from now on. */
    val watchId: String? = null,
    /** Shared with their home, or theirs alone; null until they tapped one: then it stays as it is. */
    val shareHome: Boolean? = null,
    val query: String = "",
    val category: String? = null,
    /** Null: what the words mean. */
    val kind: String? = null,
    /** They chose the category or the kind in its row: other words don't change it. */
    val byHand: Boolean = false,
    /** What it must have, typed as a listing's own facts are: "yes", at least "3", or at most a size. */
    val must: ItemDraft = ItemDraft(),
    val condition: String? = null,
    /** `delivery`, `pickup` or `either`. */
    val way: String = EITHER,
    val by: String? = null,
    val radius: String = RADIUS,
    val limit: String = "",
    /** "Stop looking"; null is as the server fills it in. */
    val until: String? = null,
    val priority: String = BEST_VALUE,
    /** Whether Pantopus asks sellers what their listing doesn't say; null until they moved the switch: the level decides. */
    val ask: Boolean? = null,
    /** "Worth to you": only what comes first among what fits. Nobody else reads it, and no offer is made from it. */
    val worthDelivery: String = "",
    val worthToday: String = "",
    /** How much Pantopus does: [DealLevelDto.ASSIST], [DealLevelDto.NEGOTIATE] or [DealLevelDto.HANDLE]. */
    val level: String = DealLevelDto.ASSIST,
    val aim: FirstOffer = FirstOffer(),
    val last: String = "",
    /** This much more to have it today. */
    val sameDay: String = "",
    val canLoad: Boolean = false,
    val perDay: Int = PER_DAY,
    /** "At the same price": what goes first, or none. While it isn't [preferSaid] it is left out, and a preference may stand in. */
    val prefer: String? = null,
    val preferSaid: Boolean = false,
    /** Which fields a preference filled in, as the server gave it: a JSON list. */
    val learned: String = "[]",
    /** "Repeat this": the same search again each time, inside caps. */
    val repeat: RepeatDraft = RepeatDraft(),
) {
    /** It writes to sellers, also where it may reserve one by itself. */
    val negotiates: Boolean get() = level != DealLevelDto.ASSIST
    val handles: Boolean get() = level == DealLevelDto.HANDLE

    /** Another level. For "Handle everything" the first offer is their own, never one that was filled in. */
    fun at(level: String): FindItemDraft {
        val forgets = level == DealLevelDto.HANDLE && !aim.own
        return copy(level = level, aim = if (forgets) FirstOffer() else aim)
    }

    val radiusProblem: String? get() = "From 1 to 50 miles.".takeIf { radius.toIntOrNull() !in 1..MOST_MILES }
    val limitProblem: String? get() = amountProblem(limit)
    val aimProblem: String? get() = amountProblem(aim.typed).takeIf { negotiates }
    val lastProblem: String? get() = amountProblem(last).takeIf { negotiates }
    val sameDayProblem: String? get() = amountProblem(sameDay).takeIf { negotiates }

    /** It changes something only while the best value comes first, and delivery only where both ways are fine. */
    val asksWorth: Boolean get() = priority == BEST_VALUE
    val asksWorthDelivery: Boolean get() = asksWorth && way == EITHER
    val worthDeliveryProblem: String? get() = amountProblem(worthDelivery).takeIf { asksWorthDelivery }
    val worthTodayProblem: String? get() = amountProblem(worthToday).takeIf { asksWorth }

    /**
     * What goes first at the same price, for its row: their own word, or what the server reads where a preference decides. One that
     * was forgotten or changed since isn't theirs, though this search still has it from before.
     */
    fun preferShown(read: ItemGoalTermsDto?): String? = if (read == null || (preferSaid && !preferLearned)) prefer else read.prefer

    private val preferLearned: Boolean
        get() {
            val all = runCatching { JSONArray(learned) }.getOrDefault(JSONArray())
            return (0 until all.length()).any { all.optJSONObject(it)?.optString("field") == "prefer" }
        }

    /** Other words are another thing, unless they said by hand what kind it is. */
    fun asking(words: String): FindItemDraft =
        if (byHand || words == query) copy(query = words) else copy(query = words, category = null, kind = null)

    /** Nothing says yet what they look for. */
    val isEmpty: Boolean get() = query.isBlank() && kind == null && category == null && searchId == null && watchId == null

    /** What a must can't be, or null. Of a size one side is enough. */
    fun mustProblem(fact: FactRowDto): String? =
        if (fact.type == FactRowDto.SIZE) {
            val most = fact.max ?: MOST_INCHES
            "Up to $most inches.".takeIf {
                must.sides(
                    fact.key,
                ).any { it.isNotBlank() && (it.toDoubleOrNull() ?: 0.0) !in LEAST..most.toDouble() }
            }
        } else {
            must.problemOf(fact)
        }

    fun isReadable(facts: List<FactRowDto>): Boolean =
        listOf(radiusProblem, limitProblem, aimProblem, lastProblem, sameDayProblem, worthDeliveryProblem, worthTodayProblem)
            .all { it == null } &&
            facts.all { mustProblem(it) == null } &&
            repeat.wrong().isEmpty()

    /** The musts of the kind that is shown: what was said about another kind isn't sent. */
    private fun musts(facts: List<FactRowDto>): JSONArray = JSONArray(facts.mapNotNull(::mustOf))

    private fun mustOf(fact: FactRowDto): JSONObject? {
        val (name, value) =
            when (fact.type) {
                FactRowDto.SIZE -> "max" to mostOf(fact)
                FactRowDto.COUNT -> "min" to must.answerTo(fact)
                else -> "value" to must.answerTo(fact)
            }
        return value?.let { JSONObject().put("key", fact.key).put(name, it) }
    }

    /** At most a size, by the sides that were typed. */
    private fun mostOf(fact: FactRowDto): JSONObject? {
        val typed = SIDES.zip(must.sides(fact.key)).mapNotNull { (side, inches) -> inches.toDoubleOrNull()?.let { side to it } }
        return if (typed.isEmpty()) null else JSONObject(typed.toMap())
    }

    /** Everything is said, `null` included: what is left out would stay as it was. */
    fun terms(facts: List<FactRowDto>): RawJson {
        val none = JSONObject.NULL
        val json =
            JSONObject()
                .put("level", level)
                .put("saved_search_id", searchId ?: none)
                .apply { watchId?.let { put("watch_id", it) } }
                .put("query", query.trim().ifEmpty { null } ?: none)
                .put("category", category ?: none)
                .put("kind", kind ?: none)
                .put("must", musts(facts))
                .put("condition", condition ?: none)
                .put("handoff", way)
                // One that repeats has an end of its own, and each time a day.
                .put("by", by?.takeIf { !repeat.on } ?: none)
                .put("radius_miles", radius.toIntOrNull() ?: none)
                .put("limit_cents", amountJson(limit))
                .put("priority", priority)
                .put("until", until?.takeIf { !repeat.on } ?: none)
                .put("worth_delivery_cents", if (asksWorthDelivery) amountJson(worthDelivery) else none)
                .put("worth_today_cents", if (asksWorth) amountJson(worthToday) else none)
        putChosen(json)
        return RawJson(json.toString())
    }

    /** What is left out where they haven't chosen it, or where nothing is offered for them. */
    private fun putChosen(json: JSONObject) {
        ask?.let { json.put("ask", it) }
        if (preferSaid) json.put("prefer", prefer?.takeIf { way == EITHER } ?: JSONObject.NULL).put("learned", JSONArray(learned))
        if (!negotiates) return
        json
            .put("target_cents", amountJson(aim.typed))
            .put("last_cents", amountJson(last))
            .put("same_day_cents", amountJson(sameDay))
            .put("can_load", canLoad)
            .put("per_day", perDay)
    }

    fun toJson(): String =
        JSONObject()
            .put("searchId", searchId ?: JSONObject.NULL)
            .put("watchId", watchId ?: JSONObject.NULL)
            .put("shareHome", shareHome ?: JSONObject.NULL)
            .put("query", query)
            .put("category", category ?: JSONObject.NULL)
            .put("kind", kind ?: JSONObject.NULL)
            .put("byHand", byHand)
            .put("must", must.toJson())
            .put("condition", condition ?: JSONObject.NULL)
            .put("way", way)
            .put("by", by ?: JSONObject.NULL)
            .put("radius", radius)
            .put("limit", limit)
            .put("until", until ?: JSONObject.NULL)
            .put("priority", priority)
            .put("ask", ask ?: JSONObject.NULL)
            .put("worthDelivery", worthDelivery)
            .put("worthToday", worthToday)
            .put("level", level)
            .put("aim", aim.toJson())
            .put("last", last)
            .put("sameDay", sameDay)
            .put("canLoad", canLoad)
            .put("perDay", perDay)
            .put("prefer", prefer ?: JSONObject.NULL)
            .put("preferSaid", preferSaid)
            .put("learned", learned)
            .put("repeat", repeat.toJson())
            .toString()

    override fun toString(): String = "FindItemDraft"

    companion object {
        const val DELIVERY = "delivery"
        const val PICKUP = "pickup"
        const val EITHER = "either"
        const val BEST_VALUE = "best_value"
        const val MOST_PER_DAY = 5
        private const val RADIUS = "10"
        private const val PER_DAY = 3
        private const val MOST_MILES = 50
        private const val MOST_INCHES = 240
        private const val LEAST = 0.1
        private val SIDES = listOf("w", "d", "h")

        /** What the form opens with: the words that were typed elsewhere, or a saved search; the rest is the server's to fill in. */
        fun opening(
            query: String?,
            category: String?,
            searchId: String?,
            watchId: String? = null,
        ): RawJson {
            val json = JSONObject()
            query?.trim()?.ifEmpty { null }?.let { json.put("query", it) }
            category?.let { json.put("category", it) }
            searchId?.let { json.put("saved_search_id", it) }
            watchId?.let { json.put("watch_id", it) }
            return RawJson(json.toString())
        }

        /** [saved]: this search runs already, so its end and its kind are its own. */
        fun from(
            terms: ItemGoalTermsDto,
            saved: Boolean,
            /** The Marketplace's own, chosen there. */
            category: String? = null,
        ) = FindItemDraft(
            searchId = terms.savedSearchId,
            watchId = terms.watchId,
            query = terms.query.orEmpty(),
            // What was only understood from the words isn't theirs: with other words it is another one.
            category = terms.category.takeIf { saved || category != null || terms.savedSearchId != null || terms.watchId != null },
            byHand = !saved && category != null,
            kind = terms.kind.takeIf { saved },
            must = ItemDraft(answers = terms.must.associate { it.key to it.typed() }),
            condition = terms.condition,
            way = terms.handoff ?: EITHER,
            by = terms.by,
            radius = terms.radiusMiles?.toString() ?: RADIUS,
            limit = terms.limitCents.asTyped(),
            until = terms.until.takeIf { saved },
            priority = terms.priority ?: BEST_VALUE,
            // The level decides until they moved the switch: only another answer than its own was theirs.
            ask = terms.ask.takeIf { saved && it != (terms.level == DealLevelDto.NEGOTIATE) },
            worthDelivery = terms.worthDeliveryCents.asTyped(),
            worthToday = terms.worthTodayCents.asTyped(),
            level = if (terms.level == DealLevelDto.NEGOTIATE) DealLevelDto.NEGOTIATE else DealLevelDto.ASSIST,
            aim = FirstOffer.saved(terms.targetCents),
            last = terms.lastCents.asTyped(),
            sameDay = terms.sameDayCents.asTyped(),
            canLoad = terms.canLoad ?: false,
            perDay = terms.perDay ?: PER_DAY,
            prefer = terms.prefer,
            // For a new one it stays left out, so that it follows what is remembered until they choose.
            preferSaid = saved,
            learned = JSONArray(terms.learned.orEmpty()).toString(),
        )

        private fun ItemMustDto.typed(): String = max?.let { ItemDraft.typed(it) } ?: min?.toString() ?: value.orEmpty()

        fun fromJson(text: String?): FindItemDraft? =
            text?.let {
                runCatching {
                    val kept = JSONObject(it)
                    val said = { key: String -> if (kept.isNull(key)) null else kept.getString(key) }
                    FindItemDraft(
                        searchId = said("searchId"),
                        watchId = said("watchId"),
                        shareHome = if (kept.isNull("shareHome")) null else kept.getBoolean("shareHome"),
                        query = kept.getString("query"),
                        category = said("category"),
                        kind = said("kind"),
                        byHand = kept.optBoolean("byHand"),
                        must = ItemDraft.fromJson(kept.getString("must")) ?: ItemDraft(),
                        condition = said("condition"),
                        way = kept.getString("way"),
                        by = said("by"),
                        radius = kept.getString("radius"),
                        limit = kept.getString("limit"),
                        until = said("until"),
                        priority = kept.getString("priority"),
                        ask = if (kept.isNull("ask")) null else kept.getBoolean("ask"),
                        worthDelivery = kept.optString("worthDelivery"),
                        worthToday = kept.optString("worthToday"),
                        level = kept.getString("level"),
                        aim = FirstOffer.fromJson(kept.getJSONObject("aim")),
                        last = kept.getString("last"),
                        sameDay = kept.getString("sameDay"),
                        canLoad = kept.getBoolean("canLoad"),
                        perDay = kept.getInt("perDay"),
                        prefer = said("prefer"),
                        preferSaid = kept.optBoolean("preferSaid"),
                        learned = kept.optString("learned", "[]"),
                        repeat = RepeatDraft.fromJson(kept.optJSONObject("repeat")),
                    )
                }.getOrNull()
            }
    }
}

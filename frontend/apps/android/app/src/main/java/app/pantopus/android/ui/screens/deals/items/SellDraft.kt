@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.ItemGoalTermsDto
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.ui.screens.deals.FirstOffer
import app.pantopus.android.ui.screens.deals.ReadingOf
import app.pantopus.android.ui.screens.deals.bid.asTyped
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import org.json.JSONArray
import org.json.JSONObject

private const val LEAST_CENTS = 100
private const val CHECK = "Check this amount."

/** What an amount can't be, or null; none is fine. */
internal fun amountProblem(typed: String): String? = CHECK.takeIf { typed.isNotBlank() && (dollarsToCents(typed) ?: 0) < LEAST_CENTS }

/** An amount as it goes out: `null` where none is typed. */
internal fun amountJson(typed: String): Any = dollarsToCents(typed.ifBlank { "0" })?.takeIf { it > 0 } ?: JSONObject.NULL

/**
 * "Sell with Pantopus" while it is written (docs/product/deal-agent/07-items-contract.md, sections 8 and 10). The least is the
 * seller's own: it survives a turned phone, is only ever sent to the route that reads the terms back, and isn't kept with a
 * listing's draft.
 */
data class SellDraft(
    /** The least they want to be left with, after fees. */
    val min: String = "",
    /** "Collect by"; null is no day in particular. */
    val by: String? = null,
    /** `buyer`, `seller`, or null: left open. */
    val loading: String? = null,
    /** They said who loads, also when that is nobody in particular. Until then it is left out, and a preference may stand in. */
    val loadingSaid: Boolean = false,
    /** Which fields a remembered preference filled in, as the server gave it: a JSON list. Another choice is their own word. */
    val learned: String = "[]",
    val strategy: String = BALANCED,
    /** "Compare until"; null is as the server fills it in. */
    val until: String? = null,
    /** How much Pantopus does. "Handle everything" is never chosen at first, and off again for every new permission. */
    val level: String = DealLevelDto.ASSIST,
    /** The first answer to a buyer, and the second and last one. */
    val aim: FirstOffer = FirstOffer(),
    val last: String = "",
    /** With "Handle everything": the least for the item that it may accept once. */
    val autoFrom: String = "",
) {
    /** It may answer with offers of its own; with "Handle everything" only once a first one is named. */
    val negotiates: Boolean get() = level != DealLevelDto.ASSIST
    val handles: Boolean get() = level == DealLevelDto.HANDLE
    val minProblem: String? get() = amountProblem(min)
    val aimProblem: String? get() = amountProblem(aim.typed).takeIf { negotiates }
    val lastProblem: String? get() = amountProblem(last).takeIf { negotiates }
    val autoProblem: String? get() = amountProblem(autoFrom).takeIf { handles }

    /** What is typed can be read back. */
    val isReadable: Boolean get() = listOf(minProblem, aimProblem, lastProblem, autoProblem).all { it == null }

    /** Another level. A first offer that wasn't typed is never carried into "Handle everything". */
    fun at(level: String): SellDraft = copy(level = level, aim = if (aim.own) aim else FirstOffer())

    /** Everything is said, `null` included: what is left out would stay as it was. */
    fun terms(
        /** The levels that are offered now. */
        offered: Set<String>,
    ): RawJson {
        val now = level.takeIf { it in offered } ?: DealLevelDto.ASSIST
        val json =
            JSONObject()
                .put("level", now)
                .put("min_net_cents", amountJson(min))
                .put("by", by ?: JSONObject.NULL)
                .put("strategy", strategy)
                .put("until", until ?: JSONObject.NULL)
        if (loading != null || loadingSaid) json.put("loading", loading ?: JSONObject.NULL)
        if (learned != NONE) json.put("learned", JSONArray(learned))
        if (now != DealLevelDto.ASSIST) json.put("target_cents", amountJson(aim.typed)).put("last_cents", amountJson(last))
        val from = dollarsToCents(autoFrom)?.takeIf { now == DealLevelDto.HANDLE && it >= LEAST_CENTS }
        json.put("auto", from?.let { JSONObject().put("from_cents", it) } ?: JSONObject.NULL)
        return RawJson(json.toString())
    }

    /** With the first offer the server suggests, while they negotiate and haven't typed their own. */
    fun withFirst(now: ReadingOf<ItemPreviewResponse>): SellDraft {
        val read = now.read
        if (!now.settled || read == null || level != DealLevelDto.NEGOTIATE) return this
        return copy(aim = aim.following(read.suggested[SellForm.AIM]))
    }

    fun toJson(): String =
        JSONObject()
            .put("min", min)
            .put("by", by ?: JSONObject.NULL)
            .put("loading", loading ?: JSONObject.NULL)
            .put("loadingSaid", loadingSaid)
            .put("learned", learned)
            .put("strategy", strategy)
            .put("until", until ?: JSONObject.NULL)
            .put("level", level)
            .put("aim", aim.toJson())
            .put("last", last)
            .put("autoFrom", autoFrom)
            .toString()

    override fun toString(): String = "SellDraft"

    companion object {
        const val FAST = "fast"
        const val BALANCED = "balanced"
        const val TOP = "top"
        const val NONE = "[]"

        val LEVELS = setOf(DealLevelDto.ASSIST, DealLevelDto.NEGOTIATE, DealLevelDto.HANDLE)

        /** Nothing said yet: the server's own first terms. */
        val NOTHING = RawJson("{}")

        /** [saved]: as it runs now, with its own end and what is still allowed. */
        fun from(
            terms: ItemGoalTermsDto,
            saved: Boolean,
        ) = SellDraft(
            min = terms.minNetCents.asTyped(),
            by = terms.by,
            loading = terms.loading,
            loadingSaid = saved,
            learned = JSONArray(terms.learned.orEmpty()).toString(),
            strategy = terms.strategy ?: BALANCED,
            until = terms.until.takeIf { saved },
            level = if (saved && terms.auto != null) DealLevelDto.HANDLE else terms.level ?: DealLevelDto.ASSIST,
            aim = FirstOffer.saved(terms.targetCents),
            last = terms.lastCents.asTyped(),
            autoFrom = terms.auto?.fromCents.takeIf { saved }.asTyped(),
        )

        fun fromJson(text: String?): SellDraft? =
            text?.let {
                runCatching {
                    val kept = JSONObject(it)
                    val said = { key: String -> if (kept.isNull(key)) null else kept.getString(key) }
                    SellDraft(
                        min = kept.getString("min"),
                        by = said("by"),
                        loading = said("loading"),
                        loadingSaid = kept.optBoolean("loadingSaid"),
                        learned = kept.optString("learned", NONE),
                        strategy = kept.getString("strategy"),
                        until = said("until"),
                        level = kept.getString("level"),
                        aim = FirstOffer.fromJson(kept.getJSONObject("aim")),
                        last = kept.getString("last"),
                        autoFrom = kept.getString("autoFrom"),
                    )
                }.getOrNull()
            }
    }
}

/** What can be chosen now, as the server says it. */
internal val ItemPreviewResponse?.offeredLevels: Set<String>
    get() = this?.levels.orEmpty().filter { it.offered }.map { it.id }.toSet()

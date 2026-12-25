@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.ItemGoalTermsDto
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import org.json.JSONObject

private const val LEAST_CENTS = 100
private const val CHECK = "Check this amount."

/** An amount from the server as somebody would have typed it. */
internal fun Int?.asTyped(): String = this?.takeIf { it > 0 }?.let { typedDollars(it / 100.0) }.orEmpty()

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
    val strategy: String = BALANCED,
    /** "Compare until"; null is as the server fills it in. */
    val until: String? = null,
    val negotiates: Boolean = false,
    /** What to come down to first, and the second and last one. */
    val aim: String = "",
    val last: String = "",
    /** One automatic yes: off for every new permission. */
    val auto: Boolean = false,
    val autoFrom: String = "",
) {
    val minProblem: String? get() = amountProblem(min)
    val aimProblem: String? get() = amountProblem(aim).takeIf { negotiates }
    val lastProblem: String? get() = amountProblem(last).takeIf { negotiates }
    val autoProblem: String?
        get() =
            when {
                !auto -> null
                autoFrom.isBlank() -> "Say from which price."
                else -> amountProblem(autoFrom)
            }

    /** What is typed can be read back. */
    val isReadable: Boolean get() = minProblem == null && aimProblem == null && lastProblem == null

    /** Everything is said, `null` included: what is left out would stay as it was. */
    fun terms(
        canNegotiate: Boolean,
        canAccept: Boolean,
    ): RawJson {
        val negotiating = canNegotiate && negotiates
        val json =
            JSONObject()
                .put("level", if (negotiating) DealLevelDto.NEGOTIATE else DealLevelDto.ASSIST)
                .put("min_net_cents", amountJson(min))
                .put("by", by ?: JSONObject.NULL)
                .put("loading", loading ?: JSONObject.NULL)
                .put("strategy", strategy)
                .put("until", until ?: JSONObject.NULL)
        if (negotiating) json.put("target_cents", amountJson(aim)).put("last_cents", amountJson(last))
        val from = dollarsToCents(autoFrom)?.takeIf { canAccept && auto && it >= LEAST_CENTS }
        json.put("auto", from?.let { JSONObject().put("from_cents", it) } ?: JSONObject.NULL)
        return RawJson(json.toString())
    }

    fun toJson(): String =
        JSONObject()
            .put("min", min)
            .put("by", by ?: JSONObject.NULL)
            .put("loading", loading ?: JSONObject.NULL)
            .put("strategy", strategy)
            .put("until", until ?: JSONObject.NULL)
            .put("negotiates", negotiates)
            .put("aim", aim)
            .put("last", last)
            .put("auto", auto)
            .put("autoFrom", autoFrom)
            .toString()

    override fun toString(): String = "SellDraft"

    companion object {
        const val FAST = "fast"
        const val BALANCED = "balanced"
        const val TOP = "top"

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
            strategy = terms.strategy ?: BALANCED,
            until = terms.until.takeIf { saved },
            negotiates = terms.level == DealLevelDto.NEGOTIATE,
            aim = terms.targetCents.asTyped(),
            last = terms.lastCents.asTyped(),
            auto = saved && terms.auto != null,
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
                        strategy = kept.getString("strategy"),
                        until = said("until"),
                        negotiates = kept.getBoolean("negotiates"),
                        aim = kept.getString("aim"),
                        last = kept.getString("last"),
                        auto = kept.getBoolean("auto"),
                        autoFrom = kept.getString("autoFrom"),
                    )
                }.getOrNull()
            }
    }
}

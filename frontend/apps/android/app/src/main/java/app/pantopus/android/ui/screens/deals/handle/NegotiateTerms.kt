@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.handle

import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.DealTradeDto
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.FirstOffer
import app.pantopus.android.ui.screens.deals.Reading
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/** What Pantopus may ask a helper about (contract 05, section 7.1). */
enum class AskAbout(
    val wire: String,
    val label: String,
) {
    Scope("scope", "What’s included"),
    Supplies("supplies", "Supplies"),
    Time("time", "The time"),
    Duration("duration", "How long it takes"),
}

/**
 * "Negotiate for me" for a poster, as it is typed (23A). Every number here is theirs alone: this class writes nothing of it as
 * text, so it can't end up in a log or a report.
 */
data class NegotiateTerms(
    /** How much Pantopus does. "Handle everything" is never chosen at first, and not carried into a new instruction. */
    val level: String = DealLevelDto.ASSIST,
    /** The first offer, and the second and last one; whole dollars or with cents. */
    val aim: FirstOffer = FirstOffer(),
    val last: String = "",
    /** What some more is worth, by requirement: only for one that isn't a must. */
    val more: Map<String, String> = emptyMap(),
    /** Supplies the poster has themself. */
    val provide: Set<String> = emptySet(),
    val questions: Set<String> = AskAbout.entries.map { it.wire }.toSet(),
) {
    /** It may make offers of its own; with "Handle everything" only once a first one is named. */
    val on: Boolean get() = level != DealLevelDto.ASSIST
    val handles: Boolean get() = level == DealLevelDto.HANDLE

    /** It really negotiates: with "Handle everything" only once a first offer is named. */
    val talks: Boolean get() = level == DealLevelDto.NEGOTIATE || (handles && aimCents != null)

    /** Another level. A first offer that wasn't typed is never carried into "Handle everything". */
    fun at(level: String): NegotiateTerms = copy(level = level, aim = if (aim.own) aim else FirstOffer())

    /** For a task with a set price: somebody can be reserved there, and there is nothing to offer. */
    fun withoutOffers(): NegotiateTerms = copy(aim = FirstOffer(), last = "", more = emptyMap(), provide = emptySet())

    val aimCents: Int? get() = dollarsToCents(aim.typed)?.takeIf { it > 0 }
    val lastCents: Int? get() = dollarsToCents(last)?.takeIf { it > 0 }

    private fun moreCents(key: String): Int? = dollarsToCents(more[key].orEmpty())?.takeIf { it > 0 }

    /** Laid over the terms both ways share. */
    fun over(
        terms: DealTermsDto,
        asked: List<MustRow>,
        must: Set<String>?,
    ): DealTermsDto {
        // Nothing is offered then: numbers of before would go along unseen, and could stand in the way of a lower limit.
        if (!on) return terms.copy(level = DealLevelDto.ASSIST, targetCents = null, lastCents = null, trades = emptyList(), auto = null)
        val supplies = asked.filter { it.supply && it.key in provide }
        val extra = asked.tradeable(must).filterNot { it in supplies }
        return terms.copy(
            level = level,
            auto = null,
            targetCents = aimCents,
            lastCents = lastCents,
            trades =
                extra.mapNotNull { row -> moreCents(row.key)?.let { DealTradeDto(DealTradeDto.INCLUDE, row.key, it) } } +
                    supplies.map { DealTradeDto(DealTradeDto.SUPPLY, it.key) },
            questions = AskAbout.entries.map { it.wire }.filter { it in questions },
        )
    }

    /** What has to be right about the numbers, by its field: the server's own checks, said before anything is sent. */
    @Suppress("CyclomaticComplexMethod") // One rule a line.
    fun problems(
        asked: List<MustRow>,
        must: Set<String>?,
        limitCents: Int?,
    ): List<TermsProblem> {
        if (!on) return emptyList()
        val aims = aimCents
        val lasts = lastCents
        val extra = asked.tradeable(must).sumOf { moreCents(it.key) ?: 0 }
        val limit = limitCents?.let { "$${typedDollars(it / CENTS)}" }
        val wrong =
            when {
                aims == null && handles -> null
                aims == null -> AIM to "Say your first offer. It’s what I’d start with."
                limitCents != null && aims > limitCents -> AIM to "That’s over your $limit limit."
                lasts != null && lasts < aims -> LAST to "Your last offer can’t be less than your first."
                lasts != null && limitCents != null && lasts > limitCents -> LAST to "That’s over your $limit limit."
                limitCents != null && extra > 0 && (lasts ?: aims) + extra > limitCents ->
                    TRADES to "With everything extra that could pass your $limit limit. Lower one of them."
                else -> null
            }
        return listOfNotNull(wrong?.let { TermsProblem(it.first, it.second) })
    }

    /** With the first offer the server suggests, while they haven't typed their own. */
    fun withFirst(now: Reading): NegotiateTerms =
        if (level == DealLevelDto.NEGOTIATE && now.settled && now.read != null) copy(aim = aim.following(now.read.suggested[AIM])) else this

    // ---- What its rows say ----

    fun moreWords(asked: List<MustRow>): String =
        asked.filter { moreCents(it.key) != null }.joinToString(
            "\n",
        ) { "${it.short ?: it.label}: up to $${more[it.key]}" }.ifEmpty { "None" }

    fun provideWords(asked: List<MustRow>): String =
        asked.filter { it.supply && it.key in provide }
            .map { it.short ?: it.label }
            .reduceOrNull { all, one -> "$all + ${one.lowercase(Locale.US)}" } ?: "Nothing"

    fun questionWords(): String =
        when (questions.size) {
            0 -> "Nothing"
            1 -> AskAbout.entries.first { it.wire in questions }.label
            else -> "${DealWords.numberFirst(questions.size)} things"
        }

    fun toJson(): String =
        JSONObject()
            .put("level", level)
            .put("aim", aim.toJson())
            .put("last", last)
            .put("more", JSONObject(more))
            .put("provide", JSONArray(provide.toList()))
            .put("questions", JSONArray(questions.toList()))
            .toString()

    override fun toString(): String = "NegotiateTerms"

    companion object {
        const val AIM = "target_cents"
        const val LAST = "last_cents"
        const val TRADES = "trades"
        private const val CENTS = 100.0

        fun fromJson(text: String?): NegotiateTerms? =
            text?.let {
                runCatching {
                    val json = JSONObject(it)
                    val more = json.getJSONObject("more")
                    NegotiateTerms(
                        level = json.getString("level"),
                        aim = FirstOffer.fromJson(json.getJSONObject("aim")),
                        last = json.getString("last"),
                        more = more.keys().asSequence().map { key -> key.toString() }.associateWith(more::getString),
                        provide = json.getJSONArray("provide").strings(),
                        questions = json.getJSONArray("questions").strings(),
                    )
                }.getOrNull()
            }

        private fun JSONArray.strings(): Set<String> = (0 until length()).map(::getString).toSet()

        fun from(terms: DealTermsDto): NegotiateTerms =
            NegotiateTerms(
                level = if (terms.auto != null) DealLevelDto.HANDLE else terms.level ?: DealLevelDto.ASSIST,
                aim = FirstOffer.saved(terms.targetCents),
                last = terms.lastCents.typed(),
                more =
                    terms.trades.orEmpty().filter { it.kind == DealTradeDto.INCLUDE }.associate { it.key to it.upToCents.typed() },
                provide = terms.trades.orEmpty().filter { it.kind == DealTradeDto.SUPPLY }.map { it.key }.toSet(),
                questions = terms.questions?.toSet() ?: NegotiateTerms().questions,
            )

        private fun Int?.typed(): String = this?.takeIf { it > 0 }?.let { typedDollars(it / CENTS) }.orEmpty()
    }
}

/** What some more can be paid for: the requirements that aren't a must. */
internal fun List<MustRow>.tradeable(must: Set<String>?): List<MustRow> = if (must == null) emptyList() else filterNot { it.key in must }

@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.talk

import app.pantopus.android.data.api.models.deals.BidExtraDto
import app.pantopus.android.data.api.models.deals.TalkAnswerDto
import app.pantopus.android.data.api.models.deals.TalkFormDto
import app.pantopus.android.data.api.models.deals.TalkQuestionDto
import app.pantopus.android.data.api.models.deals.TalkReplyDto
import app.pantopus.android.data.api.models.deals.TalkTermsDto
import app.pantopus.android.data.api.models.deals.TalkWindowDto
import app.pantopus.android.ui.screens.deals.bid.BidForm
import app.pantopus.android.ui.screens.deals.bid.TypedExtra
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import app.pantopus.android.ui.screens.deals.bid.zoned
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

private const val CENTS = 100
private const val LEAST_CENTS = 100
private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

/** The time the poster gave the task, on the clock there. */
internal data class TaskWindow(
    val opens: ZonedDateTime?,
    val closes: ZonedDateTime?,
    val zone: ZoneId,
) {
    /** The one day there is to choose from, or null. */
    val onlyDay: LocalDate? = opens?.toLocalDate()?.takeIf { closes == null || closes.toLocalDate() == it }

    /** "Sat, Jan 2, 9 AM–noon" */
    val words: String? =
        when {
            opens == null -> null
            closes == null -> "${opens.format(DAY)}, from ${opens.format(DateTimeFormatter.ofPattern("h:mm a", Locale.US))}"
            onlyDay != null -> "${opens.format(DAY)}, ${rangeWords(opens, closes)}"
            else -> "${opens.format(DAY)} to ${closes.format(DAY)}"
        }

    companion object {
        fun of(
            window: TalkWindowDto?,
            timeZone: String?,
        ): TaskWindow {
            val zone = timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
            return TaskWindow(window?.opensAt.zoned(zone), window?.closesAt.zoned(zone), zone)
        }
    }
}

/** A time while it is chosen: a day, from when and until when. */
internal data class TypedTime(
    val day: LocalDate? = null,
    val from: LocalTime? = null,
    val to: LocalTime? = null,
) {
    fun start(window: TaskWindow): ZonedDateTime? = (window.onlyDay ?: day)?.let { on -> from?.let { on.atTime(it).atZone(window.zone) } }

    fun end(window: TaskWindow): ZonedDateTime? = (window.onlyDay ?: day)?.let { on -> to?.let { on.atTime(it).atZone(window.zone) } }

    val isWhole: Boolean get() = from != null && to != null

    /** What has to be right with it, in words; null too when none was chosen. */
    fun problem(
        window: TaskWindow,
        now: ZonedDateTime = ZonedDateTime.now(window.zone),
    ): String? {
        if (from == null && to == null) {
            return "Say from when until when on that day, too.".takeIf { day != null && window.onlyDay == null }
        }
        val (start, end) = (start(window) to end(window))
        return when {
            start == null || end == null -> "Choose the day, when it starts and when it ends."
            !end.isAfter(start) -> "The end has to be after the start."
            !start.isAfter(now) -> "That time has passed. Choose another one."
            window.opens?.isAfter(start) == true || window.closes?.isBefore(end) == true ->
                "That’s outside the task’s time: ${window.words}."
            else -> null
        }
    }
}

/**
 * An offer for discussion while it is written (21A), or an answer to a question (22B). It survives a turned phone and an app
 * that was put away as [toJson], and is never kept to send later. A total is private until it is sent: nothing of it is written
 * as text.
 */
internal data class OfferDraft(
    val total: String = "",
    val time: TypedTime = TypedTime(),
    /** How long, while there is no time. */
    val minutes: Int? = null,
    val answers: Map<String, String> = emptyMap(),
    val extras: Map<String, TypedExtra> = emptyMap(),
) {
    val cents: Int? get() = dollarsToCents(total)?.takeIf { it > 0 }

    private val extrasOut: List<BidExtraDto>
        get() = extras.mapNotNull { (key, extra) -> extra.cents?.let { BidExtraDto(key, extra.quantity.coerceAtLeast(1), it) } }

    /** What has to be right before it can be looked at, or null. */
    fun problem(form: TalkFormDto): String? {
        val whole = cents
        val window = form.taskWindow
        return when {
            whole == null || whole < LEAST_CENTS -> "Name a total of $1 or more."
            extrasOut.isNotEmpty() && extrasOut.sumOf { it.amountCents } >= whole ->
                "The extras are part of the total, so they have to be less than it."
            else -> time.problem(window)
        }
    }

    /** Only the contract's fields, for the task as it was on the screen. */
    fun terms(form: TalkFormDto): TalkTermsDto {
        val window = form.taskWindow
        val times = time.takeIf { it.isWhole }
        return TalkTermsDto(
            scopeVersion = form.terms.scopeVersion,
            totalCents = cents,
            startsAt = times?.start(window)?.toInstant()?.toString(),
            endsAt = times?.end(window)?.toInstant()?.toString(),
            durationMinutes = minutes.takeIf { times == null },
            answers = form.rows.map { row -> TalkAnswerDto(row.key, answers[row.key] ?: row.choices.firstOrNull()?.answer ?: INCLUDED) },
            extras = extrasOut,
        )
    }

    /** What has to be right with an answer to [question], or null. */
    fun problem(
        question: TalkQuestionDto,
        window: TaskWindow,
    ): String? {
        val answered = question.rows.all { it.key in answers }
        val timed = time.isWhole || minutes != null
        return when {
            !answered -> "Answer each one. “Not sure” is an answer, too."
            question.asksTime -> time.problem(window)
            else -> null
        } ?: when {
            question.rows.isNotEmpty() || timed -> null
            question.asksTime -> "Say when, or pass on the offer."
            else -> "Say how long it takes, or pass on the offer."
        }
    }

    fun reply(
        question: TalkQuestionDto,
        window: TaskWindow,
    ): TalkReplyDto {
        val times = time.takeIf { it.isWhole && question.asksTime }
        return TalkReplyDto(
            answers = question.rows.mapNotNull { row -> answers[row.key]?.let { TalkAnswerDto(row.key, it) } },
            startsAt = times?.start(window)?.toInstant()?.toString(),
            endsAt = times?.end(window)?.toInstant()?.toString(),
            durationMinutes = minutes.takeIf { times == null },
        )
    }

    fun toJson(): String =
        JSONObject()
            // The bid form's own way to write answers and extras down.
            .put("form", BidForm(amount = total, answers = answers, extras = extras).toJson())
            .put("day", time.day?.toString() ?: JSONObject.NULL)
            .put("from", time.from?.toString() ?: JSONObject.NULL)
            .put("to", time.to?.toString() ?: JSONObject.NULL)
            .put("minutes", minutes ?: JSONObject.NULL)
            .toString()

    override fun toString(): String = "OfferDraft"

    companion object {
        private const val INCLUDED = "included"

        fun fromJson(text: String?): OfferDraft? =
            text?.let {
                runCatching {
                    val json = JSONObject(it)
                    val said = { key: String -> json.optString(key).takeUnless { json.isNull(key) } }
                    val form = checkNotNull(BidForm.fromJson(json.getString("form")))
                    OfferDraft(
                        total = form.amount,
                        time =
                            TypedTime(
                                said("day")?.let(LocalDate::parse),
                                said("from")?.let(LocalTime::parse),
                                said("to")?.let(LocalTime::parse),
                            ),
                        minutes = json.optInt("minutes").takeUnless { json.isNull("minutes") },
                        answers = form.answers,
                        extras = form.extras,
                    )
                }.getOrNull()
            }

        /** What the sheet starts with: the terms on the table. */
        fun from(form: TalkFormDto): OfferDraft {
            val zone = form.taskWindow.zone
            val start = form.terms.startsAt.zoned(zone)
            val end = form.terms.endsAt.zoned(zone)
            return OfferDraft(
                total = form.terms.totalCents?.let { typedDollars(it / CENTS.toDouble()) }.orEmpty(),
                time = TypedTime(start?.toLocalDate(), start?.toLocalTime(), end?.toLocalTime()),
                minutes = form.terms.durationMinutes,
                answers = form.terms.answers.associate { it.key to it.answer },
                extras =
                    form.terms.extras.associate {
                        it.key to TypedExtra(it.quantity, typedDollars(it.amountCents / CENTS.toDouble()))
                    },
            )
        }
    }
}

internal val TalkFormDto.taskWindow: TaskWindow get() = TaskWindow.of(window, timeZone)

/** How long, where there is no time: from half an hour to a day's work, and what the offer says. */
internal fun lengthChoices(minutes: Int?): List<Pair<Int, String>> =
    (LENGTHS + listOfNotNull(minutes)).distinct().sorted().map { it to lengthWords(it) }

internal fun lengthWords(minutes: Int): String {
    val hours = minutes / MINUTES_IN_HOUR
    val rest = minutes % MINUTES_IN_HOUR
    return when {
        hours == 0 -> "$minutes minutes"
        rest == 0 -> "$hours ${if (hours == 1) "hour" else "hours"}"
        else -> "$hours ${if (hours == 1) "hour" else "hours"} $rest min"
    }
}

private const val MINUTES_IN_HOUR = 60
private val LENGTHS = listOf(30, 60, 90, 120, 180, 240, 300, 360, 480)

/** The end keeps its distance when the start moves; without one it is an hour, or as long as the offer said. */
internal fun TypedTime.startingAt(
    at: LocalTime,
    minutes: Int?,
): TypedTime {
    val length =
        from?.let {
                start ->
            to?.let { ChronoUnit.MINUTES.between(start, it) }
        }?.takeIf { it > 0 } ?: (minutes ?: MINUTES_IN_HOUR).toLong()
    return copy(from = at, to = at.plusMinutes(length))
}

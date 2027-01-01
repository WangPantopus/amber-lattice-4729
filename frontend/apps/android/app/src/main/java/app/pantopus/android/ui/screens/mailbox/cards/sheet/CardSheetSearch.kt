@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.sheet

import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.CardSheetLater
import app.pantopus.android.data.api.models.mailbox.CardSheetList
import app.pantopus.android.data.api.models.mailbox.CardSheetPerson
import java.text.Normalizer
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * What the words someone types may mean: the card they came for, who it is for, or the card for any occasion with their own
 * words on it. The same rules as the website (`components/mailbox/cards/cardSearch.ts`) and the iPhone
 * (`CardSheetSearch.swift`); a change to one is a change to all. All of it happens on this phone: what someone types is
 * never sent, kept or counted.
 */
class CardSheetSearch(val sheet: CardSheetList) {
    /** What a search found. [kinds]: the cards there are for it, best first. [ownFirst]: [own] is the answer, and [kinds] only come close. */
    data class Found(
        val kinds: List<CardSheetKind> = emptyList(),
        val person: Person? = null,
        val own: Own? = null,
        val ownFirst: Boolean = false,
    )

    /** Who the words name: [said] as it's read back ("your sister", "Mom"), [name] when it can go on the envelope. */
    data class Person(val said: String, val name: String?)

    /**
     * The card for any occasion, for what has none of its own yet or isn't known here. [says] is what to write on it; empty
     * for a hard day, where nobody's words are put on it for them. [quiet]: it begins with a quiet picture. [kind]: the
     * occasion it stands in for, when it's one of ours.
     */
    data class Own(val name: String = "", val says: String = "", val quiet: Boolean = false, val kind: String? = null)

    /** What a search across all of Pantopus asks for: a card it found, or any card ([found] null). */
    data class Asked(val found: Found?)

    private class Term(val words: List<String>, val isName: Boolean)

    private class Entry(
        val kind: CardSheetKind?,
        val later: CardSheetLater?,
        val order: Int,
        val terms: List<Term>,
        val not: Set<String>,
    ) {
        val name: String get() = kind?.name ?: later?.name.orEmpty()
    }

    private class Who(val row: CardSheetPerson, val words: Set<String>, val names: Set<String>)

    /** [full]: all of one term is there; [whole]: and nothing else is said; [words]: the ones it goes by. */
    private class Match(val score: Int, val full: Boolean = false, val whole: Boolean = false, val words: Set<String> = emptySet())

    private class Scored(val entry: Entry, val match: Match)

    /** The words typed: [whos] name somebody, [telling] are without the ones that say nothing, [said] also without somebody. */
    private class Typed(
        val words: List<String>,
        val whos: List<String>,
        val someone: Who?,
        val telling: List<String>,
        val said: List<String>,
    )

    private val filler: Set<String> = wordsOf(sheet.filler).toSet()

    private val entries: List<Entry> =
        sheet.kinds.mapIndexed { index, kind -> Entry(kind, null, index, terms(kind.name, kind.words), wordSet(kind.not)) } +
            sheet.later.mapIndexed { index, later -> Entry(null, later, 100 + index, terms(later.name, later.words), wordSet(later.not)) }

    private val people: List<Who> = sheet.people.map { Who(it, wordSet(it.words), wordSet(it.name)) }

    /** The words of the occasions' own names: "mothers day" is a day, not somebody's mother. */
    private val named: Set<String> = (sheet.kinds.map { it.name } + sheet.later.map { it.name }).flatMap(::wordsOf).toSet()

    /** A term's own small words don't have to be typed ("Fourth of July", "sorry for your loss"). */
    private fun term(
        text: String,
        isName: Boolean = false,
    ): Term {
        val all = wordsOf(text)
        return Term(all.filter { it !in filler }.ifEmpty { all }, isName)
    }

    private fun terms(
        name: String,
        words: String?,
    ): List<Term> = (listOf(term(name, isName = true)) + listOf(words).flatMap(::list).map { term(it) }).filter { it.words.isNotEmpty() }

    /**
     * What someone typed: the cards it may be for, who it's for, and the card for any occasion with their words on it. Null
     * while it says nothing.
     */
    fun find(
        text: String,
        today: String,
        limit: Int = 40,
    ): Found? {
        if (text.isBlank()) return null
        val typed = sort(text)
        // Another alphabet: their words, as they are.
        if (typed.words.isEmpty()) {
            val words = asWritten(text, emptySet(), limit)
            return Found(own = Own(name = words, says = words), ownFirst = true)
        }
        // One letter tells nothing yet.
        if (typed.words.sumOf { it.length } < 2) return null
        val scored =
            entries
                .filter { !isExcluded(it, typed) }
                .map { Scored(it, match(it, typed)) }
                .filter { it.match.score > 0 }
                .sortedWith(BETTER)
        val words = asWritten(text, typed.whos.toSet(), limit)
        return if (typed.said.isEmpty() && scored.none { it.match.full }) {
            forSomeone(typed, today)
        } else {
            answer(scored, typed, Own(name = words, says = words))
        }
    }

    /**
     * Whether a search across all of Pantopus is for a card to send, and which: "birthday card", "a card for mom", "good luck
     * card", or just the name of an occasion there is a card for ("Valentine's Day"). Null when it isn't: "gift card",
     * "business cards", or anything else that only shares a word with one.
     */
    fun asked(
        text: String,
        today: String,
    ): Asked? {
        val words = wordsOf(text)
        val asked = words.any { it in CARD_WORDS }
        if (asked && words.any { it in wordSet(sheet.otherCards) }) return null
        val found = find(text, today)
        if (asked) return Asked(found)
        // Without the word, only the name of a day there is a card for: "birthday cake" and "moving" are looking for
        // something else.
        val first = found?.kinds?.firstOrNull() ?: return null
        return Asked(found).takeIf { !found.ownFirst && bare(text) == bare(first.name) }
    }

    /** A name without its small words and its last "s" ("Valentine's Day" and "valentine" are one). */
    private fun bare(name: String): String = wordsOf(name).filter { it !in filler }.joinToString(" ").removeSuffix("s")

    private fun isExcluded(
        entry: Entry,
        typed: Typed,
    ): Boolean = typed.words.any { it in entry.not }

    /** "sister", "sisters" and "sister's", but not "mothers", which is a day's name. */
    private fun person(word: String): Who? =
        people.firstOrNull { word in it.words }
            ?: if (word.endsWith("s") && word !in named) people.firstOrNull { word.dropLast(1) in it.words } else null

    private fun sort(text: String): Typed {
        val words = wordsOf(withoutPossessives(text))
        val whos = words.filter { person(it) != null }.distinct()
        val telling = words.filter { it !in filler }
        return Typed(words, whos, whos.firstOrNull()?.let(::person), telling, telling.filter { person(it) == null })
    }

    /** "sister's" is "sister"; "mother's" stays, being a day's name. */
    private fun withoutPossessives(text: String): String =
        POSSESSIVE.replace(text) { found ->
            val one = plain(found.groupValues[1])
            if (people.any { one in it.words } && "${one}s" !in named) found.groupValues[1] else found.value
        }

    /** Who it's for, when it is one person and not part of what it's called ("new mom"). */
    private fun who(
        typed: Typed,
        called: Set<String> = emptySet(),
    ): Person? {
        val someone = typed.someone ?: return null
        val word = typed.whos.singleOrNull()?.takeIf { it !in called } ?: return null
        val one = if (word in someone.words) word else word.dropLast(1)
        return when {
            " in law " in " ${typed.words.joinToString(" ")} " -> Person("your $one-in-law", null)
            one in someone.names -> Person(capital(one), capital(one))
            else -> Person("your $one", null)
        }
    }

    /** Only somebody, or nothing that tells: what they're usually sent, a near day first. */
    private fun forSomeone(
        typed: Typed,
        today: String,
    ): Found? {
        val someone = typed.someone ?: return null
        val word = typed.whos.first()
        val usual = someone.row.usual.split(" ").filter { it.isNotEmpty() }
        val near = sheet.comingUp(today).filter { it.kind in usual || someone.row.id in it.fits.orEmpty().split(" ") }
        val rest = usual.mapNotNull { id -> sheet.kinds.firstOrNull { it.kind == id && it.open && it !in near } }
        val kinds =
            (near.filter { it.most } + rest.take(1) + near.filter { !it.most } + rest.drop(1))
                .filter { kind -> entries.none { it.kind == kind && isExcluded(it, typed) } }
        // "mother" also begins a day's name.
        val day =
            entries.firstOrNull { word.length > 3 && !isExcluded(it, typed) && wordsOf(it.name).firstOrNull()?.startsWith(word) == true }
        val first = day?.kind
        return Found(
            kinds = if (first != null) listOf(first) + kinds.filter { it != first } else kinds,
            person = who(typed),
            own = day?.later?.let { later -> later.says?.let { Own(name = later.name, says = it) } },
            ownFirst = kinds.isEmpty(),
        )
    }

    /** The best of what was found, and the card for any occasion where it says more or there is none yet. */
    private fun answer(
        scored: List<Scored>,
        typed: Typed,
        theirs: Own,
    ): Found {
        val top = scored.firstOrNull() ?: return Found(person = who(typed), own = theirs, ownFirst = true)
        val likely = scored.filter { it.match.score >= top.match.score * 0.65 }
        val kinds = likely.mapNotNull { it.entry.kind }.filter { it.kind != CardSheetList.ANY_OCCASION }
        // Someone has died: whoever is named may be the one who did ("my dad passed"), so nobody's name goes along.
        val mourns = top.entry.kind?.mourns ?: top.entry.later?.mourns ?: false
        val person = if (mourns) null else who(typed, top.match.words)
        // They said more than its own name ("50th anniversary").
        val saidMore = top.match.full && !top.match.whole
        val later = top.entry.later
        if (later != null) return forLater(later, kinds, person, theirs.takeIf { saidMore })
        if (top.entry.kind?.kind == CardSheetList.ANY_OCCASION) return Found(kinds, person, Own(), ownFirst = true)
        // Something else there is no card for yet comes close: its words can go on one too.
        val other = likely.firstOrNull { it.match.full && it.entry.later?.says != null }?.entry?.later
        val own = other?.let { Own(it.name, it.says.orEmpty(), it.quiet) } ?: theirs.takeIf { saidMore }
        return Found(kinds, person, own.takeIf { top.entry.kind?.quiet != true })
    }

    /** It's known, only without a card of its own yet. */
    private fun forLater(
        later: CardSheetLater,
        kinds: List<CardSheetKind>,
        person: Person?,
        theirs: Own?,
    ): Found {
        // Someone has died: the card is offered, and no words with it. Whoever is named may be the one who did ("my dad
        // passed").
        val says = later.says ?: return Found(kinds, null, Own(name = later.name, quiet = true, kind = later.kind), ownFirst = true)
        val own = (theirs ?: Own(name = later.name, says = says)).copy(quiet = later.quiet, kind = later.kind)
        return Found(kinds, person, own, ownFirst = true)
    }

    /**
     * 0: not at all. All the words of one of its terms have to be there, so "good luck" isn't "good news"; the last may
     * still be being typed. What is left over takes a little off.
     */
    private fun match(
        entry: Entry,
        typed: Typed,
    ): Match {
        val full = entry.terms.filter { term -> term.words.all { it in typed.telling } }
        if (full.isEmpty()) return Match(entry.terms.maxOfOrNull { part(it, typed.said) } ?: 0)
        val covered = full.flatMap { it.words }.toSet()
        val left = typed.said.count { it !in covered }
        val best = full.maxOf { 100 + 20 * (it.words.size - 1) + if (it.isName) 10 else 0 }
        return Match(best - 6 * left, full = true, whole = left == 0, words = covered)
    }

    /** Part of a term is there: its beginning, or it with a letter wrong. */
    private fun part(
        term: Term,
        said: List<String>,
    ): Int {
        val last = said.lastOrNull() ?: return 0
        // Still typing: what is there is how the term begins.
        val begins =
            said.size <= term.words.size && said.dropLast(1) == term.words.take(said.size - 1) &&
                (last.length > 1 || said.size > 1) && term.words[said.size - 1].startsWith(last)
        return when {
            begins -> if (term.isName) 60 else 42
            term.isName && said.size == 1 && last.length > 2 && term.words.any { it.startsWith(last) } -> 46
            term.words.size == 1 && said.any { isNearly(it, term.words[0]) } -> max(0, (if (term.isName) 56 else 40) - 4 * (said.size - 1))
            else -> 0
        }
    }

    companion object {
        private val CARD_WORDS = setOf("card", "cards", "ecard", "ecards")
        private val POSSESSIVE = Regex("(\\p{L}+)['’]s(?!\\p{L})")
        private val CARD_WORD = Regex("^e?-?cards?$", RegexOption.IGNORE_CASE)
        private val LEADING = "a an the for to my our send sending write make i im need want get some".split(" ").toSet()
        private val TRAILING = "a an the for to my our of and".split(" ").toSet()
        private val MARKS = Regex("[\\u0300-\\u036f'’‘]")
        private val ONE_LETTER = Regex("(^|[^a-z])([a-z])-(?=[a-z])")
        private val BETWEEN = Regex("[^a-z0-9]+")
        private val SPACE = Regex("\\s+")

        /** While it's only the beginning of a word, a card there is goes before one there isn't yet. */
        private val BETTER =
            compareByDescending<Scored> { it.match.score }.thenByDescending { it.entry.kind != null }.thenBy { it.entry.order }

        /** One word is the other with a letter or two wrong ("birtday"): one for a word of five letters, two from eight. */
        private fun isNearly(
            a: String,
            b: String,
        ): Boolean {
            val shorter = min(a.length, b.length)
            val room =
                when {
                    shorter >= 8 -> 2
                    shorter >= 5 -> 1
                    else -> 0
                }
            if (room == 0 || abs(a.length - b.length) > room) return false
            var row = IntArray(b.length + 1) { it }
            for (i in 1..a.length) {
                val next = IntArray(b.length + 1)
                next[0] = i
                for (j in 1..b.length) {
                    next[j] = min(min(row[j], next[j - 1]) + 1, row[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
                }
                row = next
            }
            return row[b.length] <= room
        }

        /** What they typed, as it can stand on a card: "a good luck card for my brother" is "Good luck". */
        private fun asWritten(
            text: String,
            person: Set<String>,
            limit: Int,
        ): String {
            var words = text.trim().split(SPACE).filter { it.isNotEmpty() && !CARD_WORD.matches(it) }
            val who = words.indexOfFirst { plain(it) in person }
            if (who >= 0 && who == words.size - 1) words = words.dropLast(1)
            words = words.dropWhile { plain(it) in LEADING }.dropLastWhile { plain(it) in TRAILING }
            var line = ""
            for (word in words) {
                val next = if (line.isEmpty()) word else "$line $word"
                if (next.codePointCount(0, next.length) > limit) break
                line = next
            }
            return capital(line.ifEmpty { words.joinToString(" ").let { it.take(it.offsetOf(limit)) } })
        }

        /** Where this many letters end (an emoji can be two of a String's). */
        private fun String.offsetOf(letters: Int): Int = offsetByCodePoints(0, min(letters, codePointCount(0, length)))

        /** Letters alone: "Mother’s Day" and "mothers day" are one, "b-day" is "bday", and "quinceañera" is "quinceanera". */
        fun plain(text: String): String =
            Normalizer.normalize(text.lowercase(Locale.ROOT), Normalizer.Form.NFD)
                .replace(MARKS, "")
                .replace(ONE_LETTER, "$1$2")
                .replace(BETWEEN, " ")
                .trim()

        fun wordsOf(text: String): List<String> = plain(text).split(" ").filter { it.isNotEmpty() }

        /** The server's lists, a comma between two. */
        private fun list(text: String?): List<String> = text.orEmpty().split(",").filter { it.isNotBlank() }

        private fun wordSet(text: String?): Set<String> = list(text).flatMap(::wordsOf).toSet()

        private fun capital(text: String): String = text.replaceFirstChar { it.titlecase(Locale.US) }
    }
}

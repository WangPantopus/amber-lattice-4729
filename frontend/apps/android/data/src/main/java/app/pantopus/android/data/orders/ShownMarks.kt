package app.pantopus.android.data.orders

import java.util.Base64

/**
 * The server's word that it showed this person a shop: a signed mark in every answer that lists shops, wherever it stands in it (backend
 * saleOrigin.js, web shownMarks.ts). They are picked up as the answers come ([app.pantopus.android.data.api.net.ShownMarksInterceptor]), so that
 * no screen has to hand them on, and are gone with the app. A bag keeps the ones of its own way in ([StorefrontBag.originMarks]), and its order
 * sends them. They change no price or answer a customer sees.
 */
object ShownMarks {
    /** What a mark says of itself. Only the server can tell whether it is genuine. */
    data class Said(
        val businessId: String,
        /** The way it was shown, as an order says it ("search", "business_map"). */
        val way: String,
        /** Where; the shop's places for one shown by its name. */
        val place: String,
    )

    /** What every key with a mark begins with. */
    const val WORD = "\"origin_mark"

    /** Of one shop and way: one a place. */
    private const val MOST_PLACES = 5
    private const val MOST_SHOPS = 2000

    // `"origin_mark":"…"` and `"origin_marks":["…","…"]`.
    private val VALUES = Regex("\"origin_marks?\"\\s*:\\s*(\\[[^\\]]*]|\"[^\"]*\")")
    private val MARK = Regex("[A-Za-z0-9_-]{20,1500}\\.[A-Za-z0-9_-]{43}")
    private val BUSINESS = Regex("\"b\":\"([^\"]+)\"")
    private val WAY = Regex("\"c\":\"([^\"]+)\"")
    private val PLACE = Regex("\"l\":(\\[[^\\]]*]|\"[^\"]*\")")

    /** Shop and way → its marks, the newest first. */
    private val seen = HashMap<String, List<String>>()

    /** Another one after each sign-out: an answer asked for before it says nothing to who comes next. */
    @Volatile
    var signIn = 0
        private set

    /** [askedAt]: [signIn] as it was when this answer was asked for. */
    fun note(
        answer: String,
        askedAt: Int,
    ) {
        val marks = VALUES.findAll(answer).flatMap { MARK.findAll(it.groupValues[1]) }.map { it.value }.toList()
        synchronized(seen) {
            if (askedAt != signIn) return
            if (seen.size > MOST_SHOPS) seen.clear()
            for (mark in marks) {
                val said = said(mark) ?: continue
                val key = keyOf(said.businessId, said.way)
                seen[key] = newest(listOf(mark) + seen[key].orEmpty())
            }
        }
    }

    /**
     * What the bag at [businessId] that was begun by [way] keeps: the marks shown since the app was opened, then those it [had] of that way. Null for none.
     */
    fun forBag(
        businessId: String,
        way: String?,
        had: List<String>?,
    ): List<String>? {
        if (way == null) return null
        val shown = synchronized(seen) { seen[keyOf(businessId, way)].orEmpty() }
        return newest(shown + had.orEmpty().filter { said(it)?.way == way }).ifEmpty { null }
    }

    /** Somebody signed out: what was shown to them is no word about the next one. */
    fun forget() =
        synchronized(seen) {
            signIn += 1
            seen.clear()
        }

    fun said(mark: String): Said? {
        val text = runCatching { String(Base64.getUrlDecoder().decode(mark.substringBefore('.'))) }.getOrNull() ?: return null
        val businessId = BUSINESS.find(text)?.groupValues?.get(1)
        val way = WAY.find(text)?.groupValues?.get(1)
        if (businessId == null || way == null) return null
        return Said(businessId, way, PLACE.find(text)?.groupValues?.get(1).orEmpty())
    }

    private fun newest(marks: List<String>): List<String> =
        marks
            .filter { said(it) != null }
            .distinctBy { said(it)?.place }
            .take(MOST_PLACES)

    private fun keyOf(
        businessId: String,
        way: String,
    ) = "${businessId.lowercase()}:$way"
}

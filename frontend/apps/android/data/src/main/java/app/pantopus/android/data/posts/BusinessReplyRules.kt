package app.pantopus.android.data.posts

/** What a business's reply in Pulse may be (Wave B), said before it is sent; the server checks the same. */
object BusinessReplyRules {
    const val MAX_CHARS = 600
    const val TOO_LONG = "Business replies can be up to $MAX_CHARS characters."
    private const val NO_LINKS = "Links can't go in a business reply. Attach an action instead."
    private val LINK = Regex("https?://|www\\.", RegexOption.IGNORE_CASE)

    /** Why [text] can't be sent; null when it can. */
    fun problem(text: String): String? =
        when {
            text.trim().length > MAX_CHARS -> TOO_LONG
            LINK.containsMatchIn(text) -> NO_LINKS
            else -> null
        }
}

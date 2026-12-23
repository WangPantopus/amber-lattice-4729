package app.pantopus.android.data.businesses

/**
 * A list on screen with its first page read again: [first], then the rows that were below that page, each once. Rows may
 * have come, gone or moved up since, so the old list goes on after the last row the two have in common there. With none
 * in common, or a first page that isn't full, only [first] is certain, and the caller reads on from there.
 *
 * @param size how many rows a full page has.
 */
internal fun <T> List<T>.withFirstPage(
    first: List<T>,
    size: Int,
    id: (T) -> String,
): List<T> {
    if (first.size < size) return first
    val there = first.mapTo(HashSet(), id)
    val gone = take(size).count { id(it) !in there }
    // As many rows as left the page can have come up from below it; one from further down was moved, and says nothing.
    val last = take(size + gone).indexOfLast { id(it) in there }
    return if (last < 0) first else (first + drop(last + 1)).distinctBy(id)
}

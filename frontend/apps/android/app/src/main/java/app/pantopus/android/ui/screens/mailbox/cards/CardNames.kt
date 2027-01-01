@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards

/** Said with the name after it, never alone. */
private val goesWithAName =
    setOf(
        "the", "my", "your", "our", "aunt", "auntie", "aunty", "uncle", "cousin", "grandma", "grandpa", "granny", "nana",
        "papa", "mr", "mrs", "ms", "miss", "dr", "pastor", "father", "mother", "sister", "brother", "coach", "tía", "tia",
        "tío", "tio", "abuela", "abuelo",
    )

private val joinsNames = setOf("and", "&", "y")

/**
 * "Maya" from "Maya O.". A family, people signing together, or a name that starts with what someone is called is said whole
 * ("The Patel family", "Ana and Luis", "Aunt Lin"), as on the web (firstNameOf) and iPhone. Empty when there is no name.
 */
internal fun saidName(name: String?): String {
    val words = name.orEmpty().trim().split(' ').filter { it.isNotEmpty() }
    if (words.size < 2) return words.firstOrNull().orEmpty()
    val together = words.drop(1).dropLast(1).any { it.lowercase() in joinsNames } || words.last().equals("family", ignoreCase = true)
    val called = words.first().lowercase().trimEnd('.') in goesWithAName
    return if (together || called) words.joinToString(" ") else words.first()
}

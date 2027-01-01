package app.pantopus.android.core.search

/**
 * What the keyboard's Search key means on a map: words that read as a place go to the place the list has for them, as a
 * tap on its row does. A place is a street address (a house number, then a street), a ZIP code, or a town by its exact
 * name. Anything else asks the map, or searches the businesses. The same on the web and iPhone.
 */
object PlaceWords {
    private val HOUSE_NUMBER = Regex("^\\d+([a-z]|-\\d+)?$")
    private val ZIP = Regex("^\\d{5}(-\\d{4})?$")
    private const val ZIP_LENGTH = 5
    private const val TOWN_WORDS = 4
    private val ORDINAL = Regex("^\\d+(st|nd|rd|th)$")

    /** What a street can begin with, or be: "2000 SE 8th", "12 Highway 99", "100 Broadway". */
    private val STREET_STARTS =
        (
            "n s e w ne nw se sw north south east west northeast northwest southeast southwest hwy highway route rte " +
                "broadway"
        ).split(" ").toSet()

    /** What a street ends with, after its own name: "123 Main St", never "3 Way Plumbing". */
    private val STREET_ENDS =
        (
            "st street ave av avenue rd road dr drive ln lane ct court pl place blvd boulevard way cir circle ter terrace " +
                "pkwy parkway loop trl trail sq square aly alley plz plaza pike xing crossing"
        ).split(" ").toSet()

    fun isAddress(typed: String): Boolean {
        val words = typed.trim().lowercase().split(Regex("[\\s,]+")).map { it.trimEnd('.') }
        if (words.size < 2 || !HOUSE_NUMBER.matches(words.first())) return false
        val street = words.drop(1)
        return street.any { it in STREET_STARTS || ORDINAL.matches(it) } || street.drop(1).any { it in STREET_ENDS }
    }

    fun isZip(typed: String): Boolean = ZIP.matches(typed.trim())

    /** An address or a ZIP code: somewhere to go, whether or not the list has it, never a question or a business. */
    fun isSomewhere(typed: String): Boolean = isAddress(typed) || isZip(typed)

    /** That, or few enough words to be a town: worth waiting for the list to say so. */
    fun mayBePlace(typed: String): Boolean =
        isSomewhere(typed) || (typed.none { it.isDigit() || it == '?' } && typed.trim().split(' ').size <= TOWN_WORDS)

    private fun houseOf(address: String): String = address.trim().substringBefore(' ').lowercase()

    /** The place of [places] that [typed] names; null when it asks for something else or the list has none. */
    fun <T> find(
        typed: String,
        places: List<T>,
        /** A street address, not a town, a ZIP code or an area. */
        isStreet: (T) -> Boolean,
        /** The place's own name, and its name with its region. */
        names: (T) -> List<String>,
    ): T? =
        when {
            isAddress(typed) -> {
                // Another house on the street isn't the one asked for.
                val house = houseOf(typed)
                places.filter(isStreet).firstOrNull { place -> names(place).any { houseOf(it) == house } }
            }
            isZip(typed) -> places.filterNot(isStreet).firstOrNull { place -> names(place).any { typed.trim().take(ZIP_LENGTH) in it } }
            else -> {
                val town = TypedWords(typed)
                places.filterNot(isStreet).firstOrNull { place -> names(place).any(town::isNameOf) }
            }
        }
}

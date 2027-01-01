@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

/**
 * Terms as the server reads them back: what Pantopus may do with them, never does and shows others, and what isn't right yet.
 * Only the reading that stood on the screen can be turned on, by its card.
 */
interface ReadPermission {
    /** Null while there is a problem. */
    val cardId: String?
    val allowed: List<String>
    val never: List<String>
    val othersSee: String?
    val problems: List<DealProblemDto>
    val summary: List<LabeledValueDto>
}

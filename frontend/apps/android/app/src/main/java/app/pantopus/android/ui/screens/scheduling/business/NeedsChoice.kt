package app.pantopus.android.ui.screens.scheduling.business

import androidx.compose.runtime.Immutable
import app.pantopus.android.data.api.models.scheduling.BusinessResourceDto
import app.pantopus.android.data.api.models.scheduling.ServiceNeedDto
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsDto

/** What the person chose for a service, over what is saved. [changed] null: nothing touched yet. */
@Immutable
data class NeedsChoice(
    val needs: ServiceNeedsDto,
    val changed: List<ServiceNeedDto>? = null,
) {
    /** What is chosen now; a thing that left the list meanwhile isn't. */
    val value: List<ServiceNeedDto>
        get() = (changed ?: needs.needs).filter { need -> needs.resources.any { it.id == need.id } }

    /** The person chose something else. Of a service that moved, any choice is one, "nothing" too, and only theirs. */
    val isNew: Boolean
        get() = needs.available && changed != null && (needs.moved || value.associate { it.id to it.count } != saved)

    /** Of a service that moved: the person said that it needs nothing at its new place. */
    val isNothing: Boolean get() = changed != null && value.isEmpty()

    private val saved get() = needs.needs.associate { it.id to it.count }

    private val place: String? get() = needs.resources.firstOrNull { it.id == value.firstOrNull()?.id }?.locationId

    fun countOf(thing: BusinessResourceDto): Int? = value.firstOrNull { it.id == thing.id }?.count

    /** Once one is chosen, a thing of another place can't be. */
    fun isElsewhere(thing: BusinessResourceDto): Boolean = place != null && place != thing.locationId

    fun chosen(
        thing: BusinessResourceDto,
        on: Boolean,
    ): NeedsChoice = copy(changed = if (on) value + ServiceNeedDto(thing.id, 1) else value.filter { it.id != thing.id })

    fun nothing(on: Boolean): NeedsChoice = copy(changed = if (on) emptyList() else null)

    fun counted(
        thing: BusinessResourceDto,
        count: Int,
    ): NeedsChoice = copy(changed = value.map { if (it.id == thing.id) it.copy(count = count.coerceIn(1, thing.count)) else it })

    /** How many visits fit at once, when what there is limits them. */
    val atOnce: String?
        get() {
            val most =
                value.minOfOrNull { need ->
                    (needs.resources.firstOrNull { it.id == need.id }?.count ?: 0) / need.count.coerceAtLeast(1)
                }
            return when {
                most == null || most < 1 -> null
                most == 1 -> "One visit at a time, even when more people are free."
                else -> "Up to $most visits at the same time, even when more people are free."
            }
        }
}

/** "Room 1, 2 × Chair", or what to show for nothing. */
internal fun ServiceNeedsDto.summary(): String {
    if (moved) return "Choose again: it’s done at another place now"
    val names =
        needs.mapNotNull { need ->
            resources.firstOrNull { it.id == need.id }?.name?.let { if (need.count > 1) "${need.count} × $it" else it }
        }
    return names.joinToString(", ").ifEmpty { "Nothing" }
}

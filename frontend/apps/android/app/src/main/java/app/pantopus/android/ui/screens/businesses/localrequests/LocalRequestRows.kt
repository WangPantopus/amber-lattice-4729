package app.pantopus.android.ui.screens.businesses.localrequests

import app.pantopus.android.data.api.models.localrequests.LocalRequestDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestListDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.LocalRequestsRepository
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTrailing
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/*
 * "Local requests" in a business's Quotes, over its quotes while Pending or All is picked: the new public tasks that fit what
 * it chose, and the way to choose. Only while `business_task_leads` is on for the person, and only for whoever may send its
 * quotes. A row shows the area and about how far, never a street or a name. Mirrors iOS `LocalRequestRows`.
 */

/** What the list of quotes knows of them. */
internal sealed interface LocalRequestAnswer {
    /** The switch is off for the person, or they may not send quotes here. */
    data object None : LocalRequestAnswer

    data class Found(val list: LocalRequestListDto) : LocalRequestAnswer

    data object Failed : LocalRequestAnswer
}

internal suspend fun LocalRequestsRepository.answerFor(businessId: String): LocalRequestAnswer {
    if (!isOn()) return LocalRequestAnswer.None
    return when (val result = open(businessId)) {
        is NetworkResult.Success -> LocalRequestAnswer.Found(result.data)
        is NetworkResult.Failure ->
            when (result.error) {
                is NetworkError.NotFound, is NetworkError.Forbidden -> LocalRequestAnswer.None
                else -> LocalRequestAnswer.Failed
            }
    }
}

internal class LocalRequestTaps(
    val onOpen: (LocalRequestDto) -> Unit,
    val onSettings: () -> Unit,
    val onRetry: () -> Unit,
)

internal fun LocalRequestAnswer.section(taps: LocalRequestTaps): RowSection? =
    when (this) {
        LocalRequestAnswer.None -> null
        LocalRequestAnswer.Failed ->
            RowSection(
                id = SECTION,
                header = HEADER,
                rows = listOf(plainRow("We couldn’t check your local requests.", "Try again", taps.onRetry)),
            )
        is LocalRequestAnswer.Found ->
            RowSection(
                id = SECTION,
                header = HEADER,
                rows =
                    list.leads.map { leadRow(it, taps.onOpen) } +
                        plainRow(if (list.on) "Settings" else "Set up", list.standing(), taps.onSettings),
                count = list.leads.size.takeIf { it > 0 },
            )
    }

private fun LocalRequestListDto.standing(): String =
    when {
        !on -> "Choose kinds of work to see new local tasks here."
        paused -> "Paused${pausedUntilText?.let { " until $it" }.orEmpty()}. No new ones are shown."
        leads.isEmpty() -> "None right now. New tasks that fit your work show here."
        else -> "New tasks that fit your work. You see the area, not the address."
    }

private fun leadRow(
    lead: LocalRequestDto,
    onOpen: (LocalRequestDto) -> Unit,
) = RowModel(
    id = "localRequest-${lead.id}",
    title = lead.title,
    subtitle = lead.facts,
    body = lead.description.takeIf { it.isNotBlank() },
    template = RowTemplate.FileChevron,
    leading =
        RowLeading.TypeIcon(
            icon = PantopusIcon.MapPin,
            background = PantopusColors.businessBg,
            foreground = PantopusColors.business,
        ),
    trailing = RowTrailing.Chevron,
    onTap = { onOpen(lead) },
)

private fun plainRow(
    title: String,
    line: String,
    onTap: () -> Unit,
) = RowModel(
    id = "localRequests-settings",
    title = title,
    subtitle = line,
    template = RowTemplate.FileChevron,
    leading =
        RowLeading.TypeIcon(
            icon = PantopusIcon.SlidersHorizontal,
            background = PantopusColors.appSurfaceSunken,
            foreground = PantopusColors.appTextSecondary,
        ),
    trailing = RowTrailing.Chevron,
    onTap = onTap,
)

private const val SECTION = "localRequests"
private const val HEADER = "Local requests"

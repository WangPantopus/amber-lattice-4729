@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.HoldPermissionDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.settings.rules.CareQuestion

/**
 * On the page of a search: what Pantopus may reserve and hold by itself, or that it can be allowed (09-commitment-contract.md,
 * section 10.1). Every word is the server's, and without it there is nothing here.
 */
@Composable
internal fun SearchPermission(
    permission: HoldPermissionDto,
    /** What became of taking it back, where it was pressed. */
    said: String?,
    hoursEnd: HoursEnd?,
    onOpen: () -> Unit,
    onHours: () -> Unit,
    /** Null while it can't be sent, or is on its way. */
    onTakeBack: (() -> Unit)?,
) = DealGroup(Modifier.testTag("goal.permission")) {
    var asks by rememberSaveable { mutableStateOf(false) }
    val back = permission.takeBack
    DealCard(
        permission.title,
        permission.line,
        Modifier.testTag("goal.permission.${permission.state}"),
        tone = if (permission.stands) DealTone.Good else DealTone.Info,
        onClick = onOpen,
    )
    AllowedHours(permission.hours, "goal.permission.hours", hoursEnd, onHours)
    said?.let { DealSaid(it, Modifier.testTag("goal.permission.said")) }
    if (back != null) {
        CareTextAction(back.label, { asks = true }, Modifier.testTag("goal.permission.takeBack"), enabled = onTakeBack != null)
    }
    back?.confirm?.takeIf { asks }?.let { words ->
        CareQuestion(
            words,
            onYes = {
                asks = false
                onTakeBack?.invoke()
            },
            onNo = { asks = false },
            destructive = true,
        )
    }
}

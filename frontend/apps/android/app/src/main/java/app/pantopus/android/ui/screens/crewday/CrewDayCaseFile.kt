package app.pantopus.android.ui.screens.crewday

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayCaseNextDto
import app.pantopus.android.ui.theme.PantopusIcon

/** A case's number, whose turn it is, and whether Pantopus support has it. An older server says none of it. */
@Composable
internal fun CrewDayCaseFile(
    number: String?,
    next: CrewDayCaseNextDto?,
    owner: String?,
) {
    val rows =
        listOfNotNull(
            next?.let { CrewDayRowText("Next", listOfNotNull(it.text, it.byText).filter(String::isNotBlank).joinToString(", ")) },
            owner?.let { CrewDayRowText("With", it) },
            number?.let { CrewDayRowText("Case number", it) },
        )
    if (rows.isEmpty()) return
    CrewDayRows(rows)
    val context = LocalContext.current
    number?.let {
        CrewDayButton(
            "Copy the case number",
            { context.copyCase(it) },
            Modifier.testTag("crewDay.case.copy"),
            CrewDayButtonStyle.Quiet,
            PantopusIcon.Copy,
        )
    }
}

private fun Context.copyCase(number: String) {
    getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Case number", number))
    // Android 13 and later say so themselves.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) Toast.makeText(this, "Number copied.", Toast.LENGTH_SHORT).show()
}

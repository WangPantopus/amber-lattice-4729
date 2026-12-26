@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.FieldsPreviewResponse
import app.pantopus.android.data.api.models.deals.UsedPreferenceDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealPermission
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** What became of a tap on a form's button. */
data class FormTrouble(
    val words: String,
    /** The same one runs already: the way to it. */
    val existing: String? = null,
    /** Changed on another device: what is saved now has to be read first. */
    val elsewhere: Boolean = false,
) {
    override fun toString(): String = "FormTrouble"
}

/**
 * What stands above a form's button: "What you get", the whole permission, and when it ends, in the server's words. While newer
 * terms are read back it stays, paler; what can't be read says why.
 */
@Composable
internal fun ReadBackWords(
    reading: FieldsReading,
    others: String,
    /** Something in the form can't be read as it is typed. */
    unreadable: Boolean,
    onAgain: () -> Unit,
    onOpen: (dealId: String) -> Unit,
    onReload: () -> Unit,
) {
    val read = reading.read
    when {
        read != null -> {
            WhatYouGet(read.get, reading.settled)
            DealPermission(read.words, reading.settled, others)
            read.endsLine?.let { DealNote(it, Modifier.testTag("form.ends")) }
        }
        reading.failed != null ->
            DealSaid(
                reading.failed,
                Modifier.testTag("form.unread"),
                action =
                    when {
                        reading.existing != null -> DealAction("Open it", { onOpen(reading.existing) }, tag = "form.existing")
                        reading.elsewhere -> DealAction("Show what’s saved", onReload, tag = "form.reload")
                        else -> DealAction(DealWords.TRY_AGAIN, onAgain, tag = "form.again")
                    },
            )
        else -> DealNote(if (unreadable) "Check the numbers above first." else "Reading it back…")
    }
}

/** "What you get": three short lines that change with the choices. A summary, never the permission. */
@Composable
internal fun WhatYouGet(
    lines: List<String>,
    settled: Boolean,
) {
    if (lines.isEmpty()) return
    DealGroup(Modifier.alpha(if (settled) 1f else OLDER).testTag("form.get")) {
        DealLabel("What you get")
        lines.forEach { line ->
            Row(Modifier.fillMaxWidth().padding(horizontal = 2.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PantopusIconImage(
                    PantopusIcon.Check,
                    null,
                    modifier = Modifier.padding(top = 2.dp),
                    size = 18.dp,
                    strokeWidth = 2.6f,
                    tint = PantopusColors.primary600,
                )
                Text(line, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
            }
        }
    }
}

private const val OLDER = 0.6f

/** The form's button, after the permission and never pinned over it, with what stands in its way. */
@Composable
internal fun FormButton(
    action: DealAction,
    trouble: FormTrouble?,
    online: Boolean,
    onOpen: (dealId: String) -> Unit,
    onReload: () -> Unit,
) = DealGroup {
    trouble?.let { said ->
        DealSaid(
            said.words,
            Modifier.testTag("form.trouble"),
            action =
                when {
                    said.existing != null -> DealAction("Open it", { onOpen(said.existing) }, tag = "form.existing")
                    said.elsewhere -> DealAction("Show what’s saved", onReload, tag = "form.reload")
                    else -> null
                },
        )
    }
    if (!online) DealCard(DealWords.OFFLINE, null, tone = DealTone.Warn, live = true)
    CareButton(
        action.label,
        action.onClick,
        Modifier.fillMaxWidth().testTag(action.tag),
        kind = CareButtonKind.Filled,
        enabled = action.enabled && online,
        busy = action.busy,
    )
}

/** Beside a field that came from a preference: which one, what it does, and the way to change it (68). */
@Composable
internal fun UsedHere(
    uses: List<UsedPreferenceDto>,
    field: String,
    onPreference: (memoryId: String) -> Unit,
) = uses.filter { it.field == field }.forEach { one ->
    DealNoteAction(
        "${one.title}. ${one.line}",
        "See this preference",
        { onPreference(one.memoryId) },
        Modifier.testTag("used.$field"),
    )
}

/** What the server says is missing, by a field's name, once the button was tapped. */
internal fun FieldsPreviewResponse?.problem(vararg fields: String): String? = this?.problems?.firstOrNull { it.field in fields }?.line

@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.FieldsPreviewResponse
import app.pantopus.android.data.api.models.deals.UsedPreferenceDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.WhatYouAllow
import app.pantopus.android.ui.screens.deals.WhatYouGet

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
            WhatYouAllow(read, reading.settled, read.endsLine)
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

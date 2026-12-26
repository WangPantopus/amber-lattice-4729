@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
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

/**
 * The way to one remembered preference from inside a wizard, whose steps know nothing of the pages around it. Null where there is
 * none: then a line only says what a preference did.
 */
val LocalPreferenceLink = staticCompositionLocalOf<((memoryId: String) -> Unit)?> { null }

/**
 * The way from a form to one preference. It can be changed or forgotten there, so the form reads itself again on the way back:
 * [onReturn].
 */
@Composable
internal fun rememberPreferenceTrip(
    onPreference: ((memoryId: String) -> Unit)?,
    onReturn: () -> Unit,
): ((memoryId: String) -> Unit)? {
    var away by rememberSaveable { mutableStateOf(false) }
    val back by rememberUpdatedState(onReturn)
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (away) {
            away = false
            back()
        }
    }
    return onPreference?.let { open ->
        { id: String ->
            away = true
            open(id)
        }
    }
}

/** Beside a field that came from a preference: which one, what it does, and the way to change it (68). */
@Composable
internal fun UsedHere(
    uses: List<UsedPreferenceDto>,
    field: String,
    onPreference: ((memoryId: String) -> Unit)?,
) = uses.filter { it.field == field }.forEach { one ->
    FromMemory("${one.title}. ${one.line}", one.memoryId, onPreference, Modifier.testTag("used.$field"))
}

/** What a preference did, and the way to it. */
@Composable
internal fun FromMemory(
    line: String,
    memoryId: String,
    onPreference: ((memoryId: String) -> Unit)?,
    modifier: Modifier = Modifier,
) {
    if (onPreference == null) return DealNote(line, modifier)
    DealNoteAction(line, "See this preference", { onPreference(memoryId) }, modifier)
}

/**
 * Kinds of work that a preference had filled in, by what was sent, and that the server doesn't know as such any more: it was
 * forgotten, or its source turned off. They were never the person's own word, so they go from an open form.
 */
internal fun goneKinds(
    sent: List<Any?>,
    now: List<Any?>,
): Set<String> {
    val ids = {
            all: List<Any?> ->
        all.filterIsInstance<Map<*, *>>().filter { it["field"] == "categories" }.mapNotNull { it["id"] as? String }
    }
    return (ids(sent) - ids(now).toSet()).map { it.substringAfterLast(':') }.toSet()
}

/** Whether a preference filled in [field], by the terms' own list of them. */
internal fun List<Map<String, Any?>>?.has(field: String): Boolean = orEmpty().any { it["field"] == field }

/** What the server says is missing, by a field's name, once the button was tapped. */
internal fun FieldsPreviewResponse?.problem(vararg fields: String): String? = this?.problems?.firstOrNull { it.field in fields }?.line

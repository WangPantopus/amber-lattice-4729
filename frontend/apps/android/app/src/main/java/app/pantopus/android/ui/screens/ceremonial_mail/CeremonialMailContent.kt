@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.ceremonial_mail

import androidx.compose.runtime.Immutable
import app.pantopus.android.ui.theme.PantopusIcon

/** The three steps, then the confirmation. (A step that only asked to confirm the person just picked is gone: founder, 2026-12-26.) */
enum class CeremonialMailStep(val index: Int) {
    Decide(0),
    Compose(1),
    Commit(2),
    Success(3),
    ;

    val stepNumber: Int?
        get() =
            when (this) {
                Decide -> 1
                Compose -> 2
                Commit -> 3
                Success -> null
            }

    companion object {
        const val PROGRESS_TOTAL: Int = 3
    }
}

internal val CeremonialMailIntent.icon: PantopusIcon
    get() =
        when (this) {
            CeremonialMailIntent.SayHello -> PantopusIcon.Send
            CeremonialMailIntent.Congratulations -> PantopusIcon.Star
            CeremonialMailIntent.Condolences -> PantopusIcon.Heart
            CeremonialMailIntent.BusinessNote -> PantopusIcon.Briefcase
            CeremonialMailIntent.JustBecause -> PantopusIcon.Pencil
        }

enum class CeremonialMailStationery(val wire: String, val title: String) {
    ClassicCream("classic_cream", "Classic cream"),
    MidnightBlue("midnight_blue", "Midnight blue"),
    Linen("linen", "Linen white"),
    Botanical("botanical", "Botanical"),
}

enum class CeremonialMailInk(val wire: String, val title: String) {
    Walnut("walnut", "Walnut"),
    Navy("navy", "Navy"),
    Sepia("sepia", "Sepia"),
    Forest("forest", "Forest"),
}

enum class CeremonialMailSeal(val wire: String, val title: String) {
    WaxRed("wax_red", "Red wax"),
    WaxBlue("wax_blue", "Blue wax"),
    WaxBlack("wax_black", "Black wax"),
    None("none", "No seal"),
}

enum class CeremonialMailSendTiming(val wire: String, val title: String, val subtitle: String) {
    Now("now", "Next mail delivery", "Mail holds may delay its arrival."),
    Morning("morning", "Tomorrow morning", "Land in their inbox at 8 a.m. local time."),
    Tomorrow("tomorrow", "Tomorrow evening", "Land in their inbox at 6 p.m. local time."),
}

/** Voice-postscript state. The recording side lives in the view
 *  layer; the VM owns upload + resolved URL. */
sealed interface VoicePostscriptStatus {
    data object Empty : VoicePostscriptStatus

    data object Recording : VoicePostscriptStatus

    data class Captured(val localUri: String) : VoicePostscriptStatus

    data object Uploading : VoicePostscriptStatus

    data class Uploaded(val remoteUrl: String) : VoicePostscriptStatus

    data class Error(val message: String) : VoicePostscriptStatus
}

/** Outbound nav event. */
sealed interface CeremonialMailEvent {
    data object Dismiss : CeremonialMailEvent

    data class OpenMail(val mailId: String) : CeremonialMailEvent
}

@Immutable
data class CeremonialMailFormState(
    val step: CeremonialMailStep = CeremonialMailStep.Decide,
    val recipientQuery: String = "",
    val intent: CeremonialMailIntent = CeremonialMailIntent.SayHello,
    val stationery: CeremonialMailStationery = CeremonialMailStationery.ClassicCream,
    val ink: CeremonialMailInk = CeremonialMailInk.Walnut,
    val seal: CeremonialMailSeal = CeremonialMailSeal.WaxRed,
    val bodyText: String = "",
    val sendTiming: CeremonialMailSendTiming = CeremonialMailSendTiming.Now,
)

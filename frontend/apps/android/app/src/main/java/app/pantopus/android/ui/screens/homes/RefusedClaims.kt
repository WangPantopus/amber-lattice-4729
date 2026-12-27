package app.pantopus.android.ui.screens.homes

import app.pantopus.android.data.api.models.homes.MyHome
import app.pantopus.android.data.api.models.homes.RefusedClaimDto
import app.pantopus.android.ui.screens.shared.list_of_rows.CompactButtonVariant
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooter
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooterAction
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTrailing
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// What a claim Pantopus turned down says, in the website's words (`RefusedHomes.tsx`): in My homes and on the page the
// notice about it opens. Parity twin of iOS `RefusedClaimWords.swift`.

private val DAY = DateTimeFormatter.ofPattern("MMMM d", Locale.US)

private fun instantOf(raw: String?): Instant? = raw?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

private fun dayOf(raw: String?): String? = instantOf(raw)?.let { DAY.format(it.atZone(ZoneId.systemDefault())) }

internal val RefusedClaimDto.isResident: Boolean
    get() = claimType == "resident"

/** "Pantopus couldn't confirm from your document that you own this home (December 26)." */
internal val RefusedClaimDto.words: String
    get() {
        val what = if (isResident) "you live here" else "you own this home"
        return "Pantopus couldn't confirm from your document that $what${dayOf(refusedAt)?.let { " ($it)" }.orEmpty()}."
    }

/** "You can send another document from January 2.", while a new claim still has to wait. */
internal fun RefusedClaimDto.waits(now: Instant = Instant.now()): String? =
    instantOf(canClaimAgainAt)?.takeIf { it.isAfter(now) }?.let { "You can send another document from ${dayOf(canClaimAgainAt)}." }

/** For the page that takes the next document, while it still has to wait. */
internal val RefusedClaimDto.waitsOnUpload: String?
    get() = waits()?.let { "Your last document for this home wasn't approved. $it" }

/** The words, the reviewer's own in quotation marks, and from when another document can be sent. */
internal fun RefusedClaimDto.allWords(): String =
    listOfNotNull(words, reason?.trim()?.takeIf { it.isNotEmpty() }?.let { "\u201C$it\u201D" }, waits()).joinToString(" ")

/** The refused claims still worth showing: not one for a Home the person owns by now, or is known to live in by now. */
internal fun refusedClaims(
    refused: List<RefusedClaimDto>,
    homes: List<MyHome>,
): List<RefusedClaimDto> =
    refused.filter { claim ->
        homes.none {
            val livesThere = claim.isResident && it.accessKind == "shared" && claim.needsProof != true
            it.id == claim.homeId && (it.ownershipStatus == "verified" || livesThere)
        }
    }

/** "Not approved": what was turned down, why, and the way on. [again] opens the document step for the claim's Home. */
internal fun refusedSection(
    refused: List<RefusedClaimDto>,
    again: (RefusedClaimDto) -> Unit,
): RowSection? =
    refused.takeIf { it.isNotEmpty() }?.let {
        RowSection(id = "refused", header = "Not approved", rows = it.map { claim -> refusedRow(claim) { again(claim) } })
    }

private fun refusedRow(
    claim: RefusedClaimDto,
    again: () -> Unit,
): RowModel =
    RowModel(
        id = "refused_${claim.id}",
        title = claim.home?.street ?: "Home",
        subtitle = claim.home?.locality,
        template = RowTemplate.AvatarKebab,
        leading = RowLeading.TypeIcon(PantopusIcon.Home, PantopusColors.homeBg, PantopusColors.home),
        trailing = RowTrailing.None,
        onTap = {},
        body = claim.allWords(),
        bodyMaxLines = Int.MAX_VALUE,
        footer =
            if (claim.waits() != null) {
                null
            } else {
                RowFooter(
                    listOf(
                        RowFooterAction(
                            title = "Send another document",
                            icon = PantopusIcon.ArrowRight,
                            variant = CompactButtonVariant.Primary,
                            testTag = "myHomes.refused_${claim.id}.again",
                            onClick = again,
                        ),
                    ),
                )
            },
    )

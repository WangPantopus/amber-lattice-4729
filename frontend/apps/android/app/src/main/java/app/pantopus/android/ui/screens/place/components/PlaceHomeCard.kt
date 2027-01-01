package app.pantopus.android.ui.screens.place.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceSectionAccess
import app.pantopus.android.data.api.models.place.PlaceSectionEnvelope
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.PlaceSectionStatus
import app.pantopus.android.data.api.models.place.PlaceTier
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.guidance.GuidanceTarget
import app.pantopus.android.ui.guidance.guidanceAnchor
import app.pantopus.android.ui.screens.place.PlaceHomeShortcut
import app.pantopus.android.ui.screens.place.PlacePresentation
import app.pantopus.android.ui.screens.place.messaging.PlaceActionRowLabel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import java.time.ZoneId
import java.util.Locale

private const val MAX_FACTS = 4

/** What the home card says about where the viewer stands (TPR brief 6.3), with its icon. */
data class PlaceStanding(
    val words: String,
    val icon: PantopusIcon,
)

/** "Verified home", "Claimed · verify to see more", "Private setup · only you", "Claim in review · public view", "Guest access · public facts". */
fun placeStanding(
    intel: PlaceIntelligence,
    claimInReview: Boolean,
): PlaceStanding =
    when {
        claimInReview -> PlaceStanding("Claim in review · public view", PantopusIcon.Clock)
        intel.viewer?.role == "nonresident" -> PlaceStanding("Guest access · public facts", PantopusIcon.Users)
        intel.tier == PlaceTier.T4 -> PlaceStanding("Verified home", PantopusIcon.ShieldCheck)
        intel.tier == PlaceTier.T3 -> PlaceStanding("Claimed · verify to see more", PantopusIcon.Home)
        else -> PlaceStanding("Private setup · only you", PantopusIcon.Home)
    }

/**
 * Where a verified person stands with faster home verification on (FASTVERIFY SPEC section 6): the "Verified resident"
 * chip, how and when ("by phone · November 17"; null for a way the words don't name), and whether residency letters and
 * home Mail still need a mailed code (a fast check).
 */
data class PlaceVerifiedMark(
    val by: String?,
    val needsMail: Boolean,
)

/** The mark for [options] at a fast or proven level; null otherwise, and while the server doesn't offer the options. */
fun placeVerifiedMark(
    options: HomeVerifyOptions?,
    zone: ZoneId?,
): PlaceVerifiedMark? {
    if (options == null || !(options.isFast || options.isProven)) return null
    val fast = options.fast?.takeIf { options.isFast }
    val kind =
        when (fast?.kind ?: options.verifiedBy) {
            "phone" -> "phone"
            "location" -> "location"
            "id" -> "ID"
            "bill" -> "bill"
            "document" -> if (fast != null) "bill" else null
            "mail" -> "mail"
            else -> null
        }
    val date = PlacePresentation.fmtMonthDay(fast?.at ?: options.verifiedAt, zone)
    return PlaceVerifiedMark(
        by = kind?.let { k -> listOfNotNull("by $k", date).joinToString(" · ") },
        needsMail = options.isFast && options.available("mail") != null,
    )
}

/** The home's known facts from the property record, never guessed: up to four, each a value over what it is. */
fun placeHomeFacts(env: PlaceSectionEnvelope?): List<Pair<String, String>> {
    val live = env?.status == PlaceSectionStatus.READY || env?.status == PlaceSectionStatus.STALE
    val data = env?.yourHome?.takeIf { live || env.status == PlaceSectionStatus.PARTIAL } ?: return emptyList()
    return buildList {
        data.yearBuilt?.let { add("$it" to "Year built") }
        data.sqft?.let { add(PlacePresentation.grouped(it) to "Square feet") }
        val beds = data.bedrooms?.let { "$it bd" }
        val baths = data.bathrooms?.let { b -> if (b % 1.0 == 0.0) "${b.toLong()} ba" else String.format(Locale.US, "%.1f ba", b) }
        listOfNotNull(beds, baths).takeIf { it.isNotEmpty() }?.let { add(it.joinToString(" · ") to "Beds and baths") }
        data.lotSqft?.let { add("${PlacePresentation.grouped(it)} sq ft" to "Lot size") }
    }.take(MAX_FACTS)
}

/**
 * Your Place's first card (TPR brief 6.3–6.4): where the viewer stands, the address, the home's known facts with the
 * record's source and month, the verify step while it applies, and the household's tools sized to how many there are.
 */
@Composable
@Suppress("LongParameterList", "LongMethod")
fun PlaceHomeCard(
    intel: PlaceIntelligence,
    claimInReview: Boolean,
    zone: ZoneId?,
    shortcuts: List<PlaceHomeShortcut>,
    showsTools: Boolean,
    onOpenHomeTools: () -> Unit,
    onOpenShortcut: (PlaceHomeShortcut) -> Unit,
    onVerify: (() -> Unit)?,
    onOpenHome: (() -> Unit)?,
    onRetry: (() -> Unit)?,
    modifier: Modifier = Modifier,
    /** Faster home verification's mark; null keeps today's standing line. */
    verified: PlaceVerifiedMark? = null,
    /** "Message homes near you", with [verified]. */
    onMessageHomes: (() -> Unit)? = null,
    /** "Mail me a code", for a fast-verified person. */
    onMailCode: (() -> Unit)? = null,
    /** Their document is being read: the verify step says so (the website's words), and its button is for the other ways. */
    readingDocument: Boolean = false,
) {
    val standing = placeStanding(intel, claimInReview)
    val home = intel.groups.flatMap { it.sections }.firstOrNull { it.sectionId == PlaceSectionId.YOUR_HOME }
    val facts = placeHomeFacts(home)
    Column(modifier = modifier.fillMaxWidth().placeSurface().testTag("place.homeCard")) {
        Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (verified != null) {
                VerifiedResidentLine(verified)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    PantopusIconImage(standing.icon, null, size = 15.dp, strokeWidth = 2.25f, tint = PantopusColors.appTextSecondary)
                    Text(standing.words, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
                }
            }
            Text(
                intel.place.line1.ifBlank { intel.place.label },
                fontSize = 22.sp,
                lineHeight = 27.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = (-0.3).sp,
                color = PantopusColors.appText,
                modifier = Modifier.padding(top = 2.dp).semantics { heading() },
            )
            listOfNotNull(intel.place.city.takeIf { it.isNotBlank() }, intel.place.state.takeIf { it.isNotBlank() })
                .takeIf { it.isNotEmpty() }
                ?.let { Text(it.joinToString(", "), fontSize = 13.5.sp, color = PantopusColors.appTextSecondary) }
            if (facts.isNotEmpty()) {
                HomeFacts(facts)
                // One provenance line, source first (TPR brief 8): "County public records · Record Oct 2026".
                val record =
                    home?.provenance?.label ?: listOfNotNull(
                        home?.source?.takeIf { it.isNotBlank() },
                        PlacePresentation.fmtMonthYear(home?.asOf, zone)?.let { "Record $it" },
                    ).joinToString(" · ")
                if (record.isNotEmpty()) {
                    Text(
                        record,
                        fontSize = 12.sp,
                        lineHeight = 16.sp,
                        color = PantopusColors.appTextMuted,
                        modifier =
                            Modifier
                                .padding(top = 6.dp)
                                .clickable(enabled = onOpenHome != null, role = Role.Button) { onOpenHome?.invoke() }
                                .testTag("place.homeCard.record"),
                    )
                }
            } else if (home != null) {
                // A locked record's verify step is the card's own "Verify address" below (the same sheet).
                HomeRecordLine(home, onRetry)
            }
            if (verified != null && onMessageHomes != null) {
                PlaceTextButton(
                    "Message homes near you",
                    modifier =
                        Modifier
                            .padding(top = 10.dp)
                            .heightIn(min = 44.dp)
                            .clickable(role = Role.Button, onClick = onMessageHomes)
                            .testTag("place.homeCard.messageHomes"),
                )
            }
            if (onVerify != null) {
                Text(
                    if (readingDocument) {
                        "We're reading your document. A person at Pantopus checks it, and we'll let you know."
                    } else {
                        "Verify your address to message homes near you and get your badge."
                    },
                    fontSize = 13.5.sp,
                    lineHeight = 19.sp,
                    color = PantopusColors.appTextStrong,
                    modifier = Modifier.padding(top = 10.dp),
                )
                GhostButton(
                    if (readingDocument) "Other ways to verify" else "Verify address",
                    onClick = onVerify,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .padding(top = 6.dp)
                            .guidanceAnchor(GuidanceTarget.Verify, cornerRadius = Radii.lg)
                            .testTag("place.homeCard.verify"),
                )
            }
        }
        if (verified?.needsMail == true && onMailCode != null) {
            PlaceHairline()
            MailedCodeLine(onMailCode)
        }
        if (showsTools) {
            PlaceHairline()
            PlaceToolsRow(shortcuts, onOpenHomeTools, onOpenShortcut)
        }
    }
}

/**
 * "Verified resident" and how: "by phone · November 17" (FASTVERIFY drawing 7). The words go under the chip when they
 * don't fit beside it (the largest text sizes).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun VerifiedResidentLine(mark: PlaceVerifiedMark) {
    FlowRow(
        modifier = Modifier.semantics(mergeDescendants = true) {}.testTag("place.homeCard.verifiedResident"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        PlaceChip(PlaceChipModel(PlaceChipTone.SUCCESS, "Verified resident", PantopusIcon.BadgeCheck))
        mark.by?.let {
            Text(
                it,
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.align(Alignment.CenterVertically),
            )
        }
    }
}

/** A fast check opens most things; residency letters and home Mail still need the mailed code. */
@Composable
private fun MailedCodeLine(onMailCode: () -> Unit) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClickLabel = "Mail me a code", onClick = onMailCode)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .testTag("place.homeCard.mailCode"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        PantopusIconImage(
            PantopusIcon.Lock,
            null,
            size = 15.dp,
            strokeWidth = 2.25f,
            tint = PantopusColors.appTextMuted,
            modifier = Modifier.padding(top = 2.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                "Residency letters and home Mail need a mailed code.",
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = PantopusColors.appTextSecondary,
            )
            Text(
                "Mail me a code",
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary600,
            )
        }
    }
}

@Composable
private fun HomeFacts(facts: List<Pair<String, String>>) {
    Column(modifier = Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        facts.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                pair.forEach { (value, label) ->
                    Column(modifier = Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
                        Text(value, fontSize = 18.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                        Text(label, fontSize = 12.sp, lineHeight = 16.sp, color = PantopusColors.appTextMuted)
                    }
                }
                if (pair.size == 1) Box(modifier = Modifier.weight(1f))
            }
        }
    }
}

/** The property record can't show: locked (its reason), unavailable (why) or failed (Try again). */
@Composable
private fun HomeRecordLine(
    env: PlaceSectionEnvelope,
    onRetry: (() -> Unit)?,
) {
    val locked = env.access == PlaceSectionAccess.LOCKED
    val failed = env.status == PlaceSectionStatus.ERROR
    Text(
        when {
            locked -> PlacePresentation.lockReason(env)
            failed -> "Couldn't load the property record."
            else -> env.unavailableReason?.takeIf { it.isNotBlank() } ?: "Property details aren't available for this address yet."
        },
        fontSize = 13.sp,
        lineHeight = 18.sp,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.padding(top = 8.dp),
    )
    if (failed && onRetry != null) {
        PlaceTextButton("Try again", arrow = false, modifier = Modifier.clickable(role = Role.Button, onClick = onRetry))
    }
}

/**
 * The household's tools, sized to how many this person has (TPR brief 6.4): none = the "Home tools" row; one = that
 * tool's row and "All tools"; two to four = a strip ending in "All tools". Each opens what it opened before.
 */
@Composable
fun PlaceToolsRow(
    shortcuts: List<PlaceHomeShortcut>,
    onOpenHomeTools: () -> Unit,
    onOpenShortcut: (PlaceHomeShortcut) -> Unit,
) {
    when (shortcuts.size) {
        0 ->
            PlaceActionRowLabel(
                icon = PantopusIcon.Home,
                title = "Home tools",
                subtitle = "Tasks and tools for your household.",
                modifier = Modifier.clickable(role = Role.Button, onClick = onOpenHomeTools).testTag("place.homeTools"),
            )
        1 -> {
            val only = shortcuts.first()
            Row(verticalAlignment = Alignment.CenterVertically) {
                ToolRow(only.icon, only.title, { onOpenShortcut(only) }, "place.homeTools.${only.tag}", Modifier.weight(1f))
                ToolChip(PantopusIcon.LayoutGrid, "All tools", onOpenHomeTools, "place.homeTools", Modifier.padding(end = 6.dp))
            }
        }
        else ->
            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                // A strip while every label fits its cell on one line; at the largest text and display sizes the
                // tools stack as rows instead, so no label is cut short.
                val measurer = rememberTextMeasurer()
                // The label as `ToolChip` draws it: its size and weight on the theme's text style.
                val labelStyle = LocalTextStyle.current.merge(TextStyle(fontSize = TOOL_LABEL_SIZE, fontWeight = FontWeight.Medium))
                val labels = shortcuts.map { it.title } + "All tools"
                val cell = (maxWidth - TOOL_STRIP_INSET * 2) / labels.size - TOOL_CHIP_INSET * 2
                val cellPx = with(LocalDensity.current) { cell.toPx() }
                val fits = labels.all { measurer.measure(it, labelStyle, maxLines = 1).size.width <= cellPx }
                if (fits) {
                    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = TOOL_STRIP_INSET), verticalAlignment = Alignment.Top) {
                        shortcuts.forEach { shortcut ->
                            ToolChip(
                                icon = shortcut.icon,
                                title = shortcut.title,
                                onClick = { onOpenShortcut(shortcut) },
                                tag = "place.homeTools.${shortcut.tag}",
                                modifier = Modifier.weight(1f),
                            )
                        }
                        ToolChip(PantopusIcon.LayoutGrid, "All tools", onOpenHomeTools, "place.homeTools", Modifier.weight(1f))
                    }
                } else {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        shortcuts.forEachIndexed { index, shortcut ->
                            if (index > 0) PlaceHairline()
                            ToolRow(shortcut.icon, shortcut.title, { onOpenShortcut(shortcut) }, "place.homeTools.${shortcut.tag}")
                        }
                        PlaceHairline()
                        ToolRow(PantopusIcon.LayoutGrid, "All tools", onOpenHomeTools, "place.homeTools")
                    }
                }
            }
    }
}

/** The strip's side inset and each tool's own, around its label. */
private val TOOL_STRIP_INSET = 6.dp
private val TOOL_CHIP_INSET = 4.dp

/** A tool's label size in the strip. */
private val TOOL_LABEL_SIZE = 12.sp

/** A tool as a full-width row: its tile and name (the one tool, or every tool at the largest sizes). */
@Composable
private fun ToolRow(
    icon: PantopusIcon,
    title: String,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlaceIconTile(icon = icon, tone = PlaceTileTone.MUTED, size = 30.dp)
        Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    }
}

@Composable
private fun ToolChip(
    icon: PantopusIcon,
    title: String,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = TOOL_CHIP_INSET, vertical = 10.dp)
                .testTag(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PlaceIconTile(icon = icon, tone = PlaceTileTone.MUTED, size = 30.dp)
        Text(
            text = title,
            fontSize = TOOL_LABEL_SIZE,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextStrong,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
        )
    }
}

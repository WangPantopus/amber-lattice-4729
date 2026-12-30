@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.DeliveryPhotoDto
import app.pantopus.android.data.api.models.orders.DeliveryProofDto
import app.pantopus.android.data.api.models.orders.MissingReportDto
import app.pantopus.android.data.api.models.orders.OrderItemDto
import app.pantopus.android.data.api.models.orders.OrderSealDto
import app.pantopus.android.data.api.models.orders.SealPhotoDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The photo at the door, beside the seal where the shop reads a report. */
internal class DoorBeside(
    val proof: DeliveryProofDto,
    val load: suspend () -> NetworkResult<DeliveryPhotoDto>,
)

/**
 * The seal an order was closed with, for its buyer and for the shop: its number, how it was at the door, and on a tap the photo of what was
 * packed. It says what is seen, and nothing about anybody.
 */
@Composable
internal fun OrderSealRow(
    seal: OrderSealDto,
    tag: String,
    /** The shop's clock on the shop's ticket; null: the phone's. */
    timezone: String? = null,
    door: DoorBeside? = null,
    /** Their request for the money back still waits, and this person may answer it. */
    waits: Boolean = false,
    load: suspend () -> NetworkResult<SealPhotoDto>,
) {
    var open by remember { mutableStateOf(false) }
    val line =
        when {
            seal.saidText != null -> seal.saidText
            !seal.stands -> "Something was left out since"
            else -> clockWords(seal.at, timezone)?.let { "Sealed at $it" }
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                // Erased with the address: only the number is left.
                .clickable(enabled = seal.hasPhoto, role = Role.Button, onClickLabel = "Open the photo of what was packed") { open = true }
                .heightIn(min = 48.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Package, contentDescription = null, size = 20.dp, tint = commercePalette.accent)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Seal ${seal.number}", color = commercePalette.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            line?.let { Text(it, color = commercePalette.textSecondary, fontSize = 13.sp) }
        }
        if (seal.hasPhoto) {
            PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = commercePalette.textSecondary)
        }
    }
    if (open) SealSheet(timezone, door, waits, load) { open = false }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SealSheet(
    timezone: String?,
    door: DoorBeside?,
    waits: Boolean,
    load: suspend () -> NetworkResult<SealPhotoDto>,
    onClose: () -> Unit,
) {
    HiddenInRecents()
    var answer by remember { mutableStateOf<NetworkResult<SealPhotoDto>?>(null) }
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(tries) {
        answer = null
        answer = load()
    }
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = commercePalette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("orderSeal"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                "Packed and sealed",
                color = commercePalette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            when (val now = answer) {
                null -> Shimmer(width = 328.dp, height = 320.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                is NetworkResult.Success -> ShownSeal(now.data, timezone, door, waits)
                is NetworkResult.Failure -> {
                    CommerceBanner(
                        now.error.commerceProblem("The photo couldn't be shown. Try again.").message,
                        CommerceTone.Bad,
                        modifier = Modifier.testTag("orderSeal.problem").semantics { liveRegion = LiveRegionMode.Assertive },
                    )
                    CommerceButton(
                        "Try again",
                        { tries += 1 },
                        style = CommerceButtonStyle.Outline,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

@Composable
private fun ShownSeal(
    photo: SealPhotoDto,
    timezone: String?,
    door: DoorBeside?,
    waits: Boolean,
) {
    photo.report?.let { Reported(it, photo.counts?.lines.orEmpty(), timezone, waits) }
    photo.photoUrl?.let { DeliveryPhotoImage(it, "The photo of what was packed", "orderSeal.image") }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Plain("Seal ${photo.number}", bold = true)
        clockWords(photo.at, timezone)?.let { Plain("Sealed at $it${photo.sealedBy?.let { who -> " by $who" }.orEmpty()}") }
        photo.saidText?.let { Plain("$it at the door.", Modifier.testTag("orderSeal.said")) }
    }
    door?.let {
        HorizontalDivider(color = commercePalette.borderSubtle)
        DeliveryPhotoRow(it.proof, "orderSeal.door", timezone, it.load)
    }
}

@Composable
private fun Reported(
    report: MissingReportDto,
    counts: List<String>,
    timezone: String?,
    waits: Boolean,
) = Column(
    modifier =
        Modifier
            .fillMaxWidth()
            .border(1.dp, commercePalette.border, RoundedCornerShape(Radii.lg))
            .padding(Spacing.s3)
            .testTag("orderSeal.report"),
    verticalArrangement = Arrangement.spacedBy(3.dp),
) {
    Plain("Reported missing${clockWords(report.at, timezone)?.let { " at $it" }.orEmpty()}", bold = true)
    // Their words begin with the items.
    val words = report.words?.takeIf { it.isNotBlank() }
    if (words == null) report.items.orEmpty().forEach { Plain("${it.quantity} × ${it.name}") } else Quiet("\u201C$words\u201D")
    Quiet(
        when {
            !report.asksMoney -> "They told you, and asked for nothing."
            waits -> "They ask for the money back. You answer that on the order."
            else -> "They asked for the money back."
        },
    )
    if (counts.isNotEmpty()) {
        Column(
            modifier = Modifier.padding(top = Spacing.s2).testTag("orderSeal.counts").semantics(mergeDescendants = true) {},
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) { counts.forEach { Quiet(it) } }
    }
}

@Composable
private fun Plain(
    words: String,
    modifier: Modifier = Modifier,
    bold: Boolean = false,
) = Text(
    words,
    color = commercePalette.text,
    fontSize = 15.sp,
    lineHeight = 21.sp,
    fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
    modifier = modifier,
)

@Composable
private fun Quiet(words: String) = Text(words, color = commercePalette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)

/** How many of one item: the shop's "What isn't in it?" and the customer's "What was missing?". */
@Composable
@Suppress("LongParameterList")
internal fun OrderCountRow(
    item: OrderItemDto,
    detail: String,
    chosen: Int,
    most: Int,
    /** "left out", "missing": how the number is read. */
    word: String,
    changes: Boolean,
    onCount: (Int) -> Unit,
) {
    val palette = commercePalette
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Column(modifier = Modifier.weight(1f)) {
            Text(item.name, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            item.modifiersSummary?.takeIf { it.isNotBlank() }?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp) }
            Text(detail, color = palette.textSecondary, fontSize = 13.sp)
        }
        Nudge(PantopusIcon.Minus, "One ${item.name} less $word", changes && chosen > 0) { onCount(chosen - 1) }
        Text(
            "$chosen",
            color = palette.text,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { contentDescription = "${item.name} $word: $chosen" },
        )
        Nudge(PantopusIcon.Plus, "One more ${item.name} $word", changes && chosen < most) { onCount(chosen + 1) }
    }
}

@Composable
private fun Nudge(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
) = Box(
    modifier =
        Modifier
            .size(44.dp)
            .alpha(if (enabled) 1f else 0.4f)
            .clip(CircleShape)
            .border(1.dp, commercePalette.border, CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
    contentAlignment = Alignment.Center,
) {
    PantopusIconImage(icon = icon, contentDescription = label, size = 16.dp, strokeWidth = 2.2f, tint = commercePalette.text)
}

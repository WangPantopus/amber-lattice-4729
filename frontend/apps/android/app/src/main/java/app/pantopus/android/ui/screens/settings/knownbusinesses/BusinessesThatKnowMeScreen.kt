@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.settings.knownbusinesses

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessThatKnowsMeDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/** Test tag on the screen's root. */
const val BUSINESSES_THAT_KNOW_ME_TAG = "businessesThatKnowMe.screen"

private const val FALLBACK_NOTE =
    "These businesses keep a record of you because you paid, booked or joined something with them. They see your " +
        "first name and what you bought, and your whole name on a booking or an invoice. Never your address, phone or email."

/**
 * "Businesses that know me" (board U1), from Settings → Privacy: each business that keeps a record of the person, with
 * "Hide me", and a hidden one greyed with its date. "Hide me" opens a confirmation sheet that says what hiding does.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BusinessesThatKnowMeScreen(
    onBack: () -> Unit,
    viewModel: BusinessesThatKnowMeViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val confirming by viewModel.confirming.collectAsStateWithLifecycle()
    val hiding by viewModel.hiding.collectAsStateWithLifecycle()
    val hideError by viewModel.hideError.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }

    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(Unit) { viewModel.message.collect { toast.success(it) } }

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(BUSINESSES_THAT_KNOW_ME_TAG)) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Businesses that know me", onBack = onBack)
            when (val current = state) {
                BusinessesThatKnowMeUiState.Loading ->
                    Column(Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        Shimmer(width = 320.dp, height = 64.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth())
                        repeat(3) { Shimmer(width = 320.dp, height = 72.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
                    }
                BusinessesThatKnowMeUiState.Off ->
                    EmptyState(
                        icon = PantopusIcon.Store,
                        headline = "Nothing here yet",
                        subcopy = "Businesses you pay or book with will show here.",
                        modifier = Modifier.testTag("businessesThatKnowMe.off"),
                    )
                is BusinessesThatKnowMeUiState.Error ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load this",
                        subcopy = current.message,
                        ctaTitle = "Try again",
                        onCta = viewModel::load,
                        modifier = Modifier.testTag("businessesThatKnowMe.error"),
                    )
                is BusinessesThatKnowMeUiState.Loaded ->
                    Column(
                        modifier =
                            Modifier
                                .fillMaxSize()
                                .verticalScroll(rememberScrollState())
                                .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = Spacing.s10),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
                    ) {
                        Text(
                            current.note ?: FALLBACK_NOTE,
                            color = PantopusColors.appTextSecondary,
                            fontSize = 15.sp,
                            modifier = Modifier.testTag("businessesThatKnowMe.note"),
                        )
                        if (current.businesses.isEmpty()) {
                            Text(
                                "No business keeps a record of you yet.",
                                color = PantopusColors.appTextSecondary,
                                fontSize = 14.sp,
                                modifier = Modifier.testTag("businessesThatKnowMe.empty"),
                            )
                        } else {
                            Column(
                                modifier =
                                    Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(Radii.lg))
                                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                                        .background(PantopusColors.appSurface)
                                        .padding(horizontal = Spacing.s4),
                            ) {
                                current.businesses.forEachIndexed { index, business ->
                                    if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                                    BusinessRow(business, onHide = { viewModel.askToHide(business) })
                                }
                            }
                        }
                    }
            }
        }
        ToastHost(controller = toast)
    }

    confirming?.let { business ->
        ModalBottomSheet(
            onDismissRequest = viewModel::dismissConfirmation,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appSurface,
        ) {
            HideSheet(
                business = business,
                hiding = hiding,
                error = hideError,
                onHide = viewModel::confirmHide,
                onNotNow = viewModel::dismissConfirmation,
            )
        }
    }
}

@Composable
private fun Logo(
    business: BusinessThatKnowsMeDto,
    size: Int = 48,
) {
    Box(
        modifier = Modifier.size(size.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.businessBg),
        contentAlignment = Alignment.Center,
    ) {
        val logo = business.logoUrl
        if (logo != null) {
            AsyncImage(model = logo, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            PantopusIconImage(icon = PantopusIcon.Store, contentDescription = null, size = (size / 2).dp, tint = PantopusColors.business)
        }
    }
}

@Composable
private fun BusinessRow(
    business: BusinessThatKnowsMeDto,
    onHide: () -> Unit,
) {
    val hidden = business.hiddenAt != null
    val name = business.businessName ?: "A business"
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(vertical = Spacing.s3)
                .testTag("businessesThatKnowMe.row.${business.businessUserId}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(Modifier.alpha(if (hidden) 0.5f else 1f)) { Logo(business) }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                name,
                color = if (hidden) PantopusColors.appTextSecondary else PantopusColors.appText,
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                if (hidden) {
                    "Hidden on ${MoneyText.dayLabel(business.hiddenAt) ?: "an earlier day"}. It no longer sees you."
                } else {
                    listOfNotNull(
                        MoneyText.sinceLabel(business.firstMet)?.let { "Since $it" },
                        business.paidCount.takeIf { it > 0 }?.let { "$it paid" },
                    ).joinToString(" · ")
                },
                color = PantopusColors.appTextSecondary,
                fontSize = 14.sp,
            )
        }
        if (hidden) {
            StatusChip(text = "Hidden", variant = StatusChipVariant.Neutral, modifier = Modifier.testTag("businessesThatKnowMe.hidden"))
        } else {
            Text(
                "Hide me",
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .heightIn(min = 40.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .clickable(onClick = onHide)
                        .padding(horizontal = Spacing.s4, vertical = 10.dp)
                        .testTag("businessesThatKnowMe.hide.${business.businessUserId}"),
            )
        }
    }
}

@Composable
private fun HideSheet(
    business: BusinessThatKnowsMeDto,
    hiding: Boolean,
    error: String?,
    onHide: () -> Unit,
    onNotNow: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = Spacing.s5, vertical = Spacing.s3)
                .testTag("businessesThatKnowMe.sheet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Logo(business, size = 56)
            Column {
                Text(
                    business.businessName ?: "This business",
                    color = PantopusColors.appText,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    listOfNotNull(
                        business.knowsYouAs?.let { "Knows you as $it" },
                        MoneyText.sinceLabel(business.firstMet)?.let { "since $it" },
                    ).joinToString(" · "),
                    color = PantopusColors.appTextSecondary,
                    fontSize = 15.sp,
                )
            }
        }
        Point(PantopusIcon.Check, "You leave its customer list. It can't see what you bought any more.")
        Point(PantopusIcon.Check, "Your receipts and your messages with it stay where they are.")
        Point(
            PantopusIcon.Info,
            "Pantopus keeps a private note that you two have met, so the business is never charged twice for finding you.",
        )
        error?.let { Text(it, color = PantopusColors.error, fontSize = 14.sp, modifier = Modifier.testTag("businessesThatKnowMe.error")) }
        PrimaryButton(
            title = "Hide me from this business",
            onClick = onHide,
            isLoading = hiding,
            modifier = Modifier.fillMaxWidth().testTag("businessesThatKnowMe.confirm"),
        )
        TextButton(onClick = onNotNow, modifier = Modifier.fillMaxWidth().testTag("businessesThatKnowMe.notNow")) {
            Text("Not now", color = PantopusColors.primary600, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(Spacing.s2))
    }
}

@Composable
private fun Point(
    icon: PantopusIcon,
    text: String,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
        Text(text, color = PantopusColors.appTextSecondary, fontSize = 15.sp)
    }
}

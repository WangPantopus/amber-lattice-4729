package app.pantopus.android.ui.screens.place.verify

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The step for [homeId]'s [options]; null for everyone a sale doesn't ask, and for any answer but `version: 2`. */
@Composable
fun rememberSaleStep(
    homeId: String?,
    options: HomeVerifyOptions?,
): SaleStep? {
    val repository = rememberFastVerifyRepository()
    return remember(repository, homeId, options) {
        when {
            homeId == null || options?.confirmsWithoutDocuments != true -> null
            repository?.needsCheckAfterSale(homeId, options) == true -> SaleStep.ConfirmAgain
            else -> options.saleQuestion?.let { SaleStep.Question(it.saleDate) }
        }
    }
}

/** "December 3" (with the year when it isn't this one) for the county's `YYYY-MM-DD`; the raw day if it can't be read. */
private fun saleDay(date: String): String {
    val day = runCatching { LocalDate.parse(date) }.getOrNull() ?: return date
    val pattern = if (day.year == LocalDate.now().year) "MMMM d" else "MMMM d, yyyy"
    return day.format(DateTimeFormatter.ofPattern(pattern, Locale.US))
}

/**
 * After the county records a sale (VERIFY2, SPEC-2 3.6): does the person still live here? "I moved out" opens the existing
 * leave-this-home step ([onLeaveHome]) and changes nothing by itself. A mark that needs one more check asks for it.
 */
@Composable
fun SaleQuestionCard(
    homeId: String,
    step: SaleStep,
    onConfirm: () -> Unit,
    onLeaveHome: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val repository = rememberFastVerifyRepository()
    val scope = rememberCoroutineScope()
    var answering by remember(step) { mutableStateOf<Boolean?>(null) }
    var failed by remember(step) { mutableStateOf(false) }
    val answer: (Boolean, String) -> Unit = { stillHere, saleDate ->
        if (repository != null && answering == null) {
            answering = stillHere
            failed = false
            scope.launch {
                val result = repository.answerSale(homeId, stillHere, saleDate)
                failed = result is NetworkResult.Failure
                // Leaving opens over this page, which reads the options again when the person comes back to it.
                if (!failed) {
                    if (stillHere) repository.refresh(homeId) else onLeaveHome()
                }
                answering = null
            }
        }
    }
    Column(
        modifier = modifier.fillMaxWidth().placeCard().padding(16.dp).testTag("place.saleQuestion"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            PlaceIconTile(icon = if (step is SaleStep.Question) PantopusIcon.Home else PantopusIcon.BadgeCheck, tone = PlaceTileTone.SKY)
            Text(
                when (step) {
                    is SaleStep.Question ->
                        "County records show this home was sold on ${saleDay(step.saleDate)}. Do you still live here?"
                    SaleStep.ConfirmAgain -> "Confirm once more to keep your Verified mark."
                },
                fontSize = 15.sp,
                lineHeight = 21.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appText,
                modifier = Modifier.weight(1f),
            )
        }
        when (step) {
            is SaleStep.Question ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    PrimaryButton(
                        title = "Yes, I live here",
                        onClick = { answer(true, step.saleDate) },
                        modifier = Modifier.fillMaxWidth().testTag("place.saleQuestion.yes"),
                        isLoading = answering == true,
                        isEnabled = answering == null,
                    )
                    GhostButton(
                        title = "I moved out",
                        onClick = { answer(false, step.saleDate) },
                        modifier = Modifier.fillMaxWidth().testTag("place.saleQuestion.no"),
                        isLoading = answering == false,
                        isEnabled = answering == null,
                    )
                }
            SaleStep.ConfirmAgain ->
                PrimaryButton(
                    title = "Confirm I live here",
                    onClick = onConfirm,
                    modifier = Modifier.fillMaxWidth().testTag("place.saleQuestion.confirm"),
                )
        }
        if (failed) {
            Text(
                "That didn't go through. Try again.",
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = PantopusColors.error,
                modifier = Modifier.testTag("place.saleQuestion.error"),
            )
        }
    }
}

/**
 * The same card on the Home page, where the sale's notification opens, with the verify sheet it leads to. Nothing is
 * drawn for a home without the question.
 */
@Composable
fun HomeSaleQuestion(
    homeId: String,
    address: String,
    onStartVerify: (PlaceVerifyMethod) -> Unit,
    onOpenVerificationStatus: () -> Unit,
    onLeaveHome: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val options = rememberVerifyOptions(homeId)
    val step = rememberSaleStep(homeId, options)
    var showVerify by remember { mutableStateOf(false) }
    step?.let {
        SaleQuestionCard(homeId, it, onConfirm = { showVerify = true }, onLeaveHome = onLeaveHome, modifier = modifier)
    }
    if (showVerify) {
        PlaceVerifySheet(
            address = address,
            homeId = homeId,
            onStart = { method ->
                showVerify = false
                onStartVerify(method)
            },
            onDismiss = { showVerify = false },
            onOpenDocumentStatus = {
                showVerify = false
                onOpenVerificationStatus()
            },
        )
    }
}

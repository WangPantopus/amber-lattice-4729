package app.pantopus.android.ui.screens.dispatch.goods

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.dispatch.PickupWindowDto
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.dispatch.AccessChip
import app.pantopus.android.ui.screens.dispatch.CheckMark
import app.pantopus.android.ui.screens.dispatch.DispatchPhotoRow
import app.pantopus.android.ui.screens.dispatch.PrivacyLine
import app.pantopus.android.ui.screens.dispatch.rememberDispatchPhotoPicker
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale

/** The pickup times offered as one tap each: the day and a part of it, on the home's clock. */
private val WEEKDAYS = listOf(1 to "Mon", 2 to "Tue", 3 to "Wed", 4 to "Thu", 5 to "Fri", 6 to "Sat", 7 to "Sun")
private val DAY_PARTS =
    listOf(
        Triple("09:00", "12:00", "Morning"),
        Triple("12:00", "17:00", "Afternoon"),
        Triple("17:00", "20:00", "Evening"),
    )

/** "Sell, rent out or give away": photos first, then the words and terms; [onDone] opens the item's page. */
@Composable
fun SellItemScreen(
    onBack: () -> Unit,
    onDone: (itemId: String) -> Unit,
    viewModel: SellItemViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val photos by viewModel.photos.photos.collectAsStateWithLifecycle()
    val pick = rememberDispatchPhotoPicker(viewModel.photos::add)
    LaunchedEffect(Unit) { viewModel.done.collect(onDone) }
    LaunchedEffect(ui.off) { if (ui.off) onBack() }
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("sellItem")) {
        ContentDetailTopBar(title = "Sell, rent out or give away", onBack = onBack)
        Box(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                Heading("Photos")
                DispatchPhotoRow(photos, onAdd = pick, onRemove = viewModel.photos::remove, onRetry = viewModel.photos::retry)
                if (!ui.suggested) {
                    PantopusTextField(
                        label = "What is it? (optional)",
                        value = ui.hint,
                        onValueChange = viewModel::setHint,
                        placeholder = "Jogging stroller",
                        fieldTestTag = "sellItem.hint",
                        modifier = Modifier.fillMaxWidth(),
                    )
                    PrimaryButton(
                        title = "Continue",
                        onClick = viewModel::suggest,
                        isLoading = ui.drafting,
                        modifier = Modifier.fillMaxWidth().testTag("sellItem.suggest"),
                    )
                    GhostButton(title = "Write it myself", onClick = viewModel::writeMyself, modifier = Modifier.fillMaxWidth())
                    PrivacyLine("Photos are saved without their location. Nobody sees your address until a pickup is booked and paid.")
                } else {
                    ItemForm(ui, viewModel)
                }
                ui.error?.let {
                    Text(
                        it,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.error,
                        modifier = Modifier.testTag("sellItem.error"),
                    )
                }
                Spacer(Modifier.height(Spacing.s10))
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ItemForm(
    ui: SellItemUi,
    viewModel: SellItemViewModel,
) {
    if (ui.aiOff) Text("Fill in the details below.", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
    Heading("What you'd like to do")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        ui.modes.forEach { m ->
            AccessChip(m.label ?: m.key.orEmpty(), ui.mode == m.key, "sellItem.mode.${m.key}") { m.key?.let(viewModel::setMode) }
        }
    }
    PantopusTextField(
        label = "Title",
        value = ui.title,
        onValueChange = viewModel::setTitle,
        fieldTestTag = "sellItem.title",
        modifier = Modifier.fillMaxWidth(),
    )
    Heading("Category")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        ui.categories.forEach { c ->
            AccessChip(c.label ?: c.key.orEmpty(), ui.category == c.key, "sellItem.category.${c.key}") {
                c.key?.let(viewModel::setCategory)
            }
        }
    }
    Heading("Condition")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        ui.conditions.forEach { c ->
            AccessChip(c.label ?: c.key.orEmpty(), ui.condition == c.key, "sellItem.condition.${c.key}") {
                c.key?.let(viewModel::setCondition)
            }
        }
    }
    PantopusTextField(
        label = "Description (optional)",
        value = ui.description,
        onValueChange = viewModel::setDescription,
        minLines = 3,
        modifier = Modifier.fillMaxWidth(),
    )
    Terms(ui, viewModel)
    PickupTimes(ui, viewModel)
    PrimaryButton(
        title = "Put it up",
        onClick = viewModel::publish,
        isLoading = ui.saving,
        modifier = Modifier.fillMaxWidth().testTag("sellItem.publish"),
    )
    PrivacyLine("It isn't listed anywhere. People nearby who are looking for one are told privately, and you approve every offer.")
}

/** Price, rent and deposit, days, and the private floor for a sale. */
@Composable
private fun Terms(
    ui: SellItemUi,
    viewModel: SellItemViewModel,
) {
    ui.comps?.let { comps ->
        val low = comps.lowCents
        val high = comps.highCents
        if (low != null && high != null) {
            Text(
                "Similar items nearby: ${dollarText(low)} to ${dollarText(high)}",
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.testTag("sellItem.comps"),
            )
        }
    }
    when (ui.mode) {
        GoodsRepository.MODE_SALE -> {
            MoneyField("Price (dollars)", ui.ask, viewModel::setAsk, "sellItem.ask")
            MoneyField("Turn away offers under (optional)", ui.floor, viewModel::setFloor, "sellItem.floor")
            Text(
                "Only you see this. Lower offers get a kind no, and you're never asked about them.",
                fontSize = 12.5.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
        GoodsRepository.MODE_RENT -> {
            MoneyField("Rent a day (dollars)", ui.rentDay, viewModel::setRentDay, "sellItem.rentDay")
            MoneyField("Refundable deposit (optional)", ui.deposit, viewModel::setDeposit, "sellItem.deposit")
            DaysChips(ui, viewModel)
        }
        GoodsRepository.MODE_BORROW -> DaysChips(ui, viewModel)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DaysChips(
    ui: SellItemUi,
    viewModel: SellItemViewModel,
) {
    Heading("For up to")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        (1..SellItemUi.MAX_DAYS).forEach { d ->
            AccessChip(if (d == 1) "1 day" else "$d days", ui.maxDays == d, "sellItem.days.$d") { viewModel.setMaxDays(d) }
        }
    }
}

/** The pickup times, set once and kept for next time; and whether a helper may collect it for the other person. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PickupTimes(
    ui: SellItemUi,
    viewModel: SellItemViewModel,
) {
    Heading("When it can be picked up")
    WEEKDAYS.forEach { (day, label) ->
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                label,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.widthIn(min = 40.dp).padding(top = Spacing.s2),
            )
            DAY_PARTS.forEach { (start, end, part) ->
                val on = ui.windows.any { it.weekday == day && it.startLocal == start }
                AccessChip(part, on, "sellItem.window.$day.$start") { viewModel.toggleWindow(PickupWindowDto(day, start, end)) }
            }
        }
    }
    if (ui.mode == GoodsRepository.MODE_SALE || ui.mode == GoodsRepository.MODE_FREE) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(top = Spacing.s2)
                    .toggleable(value = ui.allowRunner, role = Role.Checkbox, onValueChange = viewModel::setAllowRunner)
                    .testTag("sellItem.allowRunner"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("A helper may collect it for them", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                Text(
                    "A verified person nearby can pick it up on their behalf.",
                    fontSize = 12.5.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            CheckMark(ui.allowRunner)
        }
    }
}

@Composable
private fun MoneyField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    tag: String,
) = PantopusTextField(
    label = label,
    value = value,
    onValueChange = onChange,
    placeholder = "0.00",
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
    fieldTestTag = tag,
    modifier = Modifier.fillMaxWidth(),
)

@Composable
private fun Heading(text: String) =
    Text(
        text,
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )

internal fun dollarText(cents: Int): String = "$" + String.format(Locale.US, "%,.2f", cents / CENTS_PER_DOLLAR)

private const val CENTS_PER_DOLLAR = 100.0

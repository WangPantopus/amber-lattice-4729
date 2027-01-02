@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.ReturnSettingsDto
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.ReturnPickRow
import app.pantopus.android.ui.screens.orders.commercePalette

private const val MOST_NAMED = 5

/** The way in among the ordering settings; nothing from a server without returns. */
@Composable
internal fun ReturnSettingsWayIn(
    ui: ReturnSettingsUi,
    onOpen: () -> Unit,
) {
    val returns = ui.returns ?: return
    val words =
        when (val days = returns.days) {
            null -> "Not chosen yet"
            0 -> "No returns"
            else -> "Within $days days"
        }
    SettingWayIn("Returns", words, "businessOrders.settings.returns", onOpen)
}

/** "Returns": whether people can change their mind, who pays the postage, how it comes back, and what can't. */
@Composable
internal fun ReturnSettingsSheet(
    ui: ReturnSettingsUi,
    viewModel: ReturnSettingsViewModel,
) {
    SettingPage(
        page =
            SettingPageUi(
                title = "Returns",
                tag = "returnSettings",
                ready = ui.ready,
                failed = ui.failed,
                saving = ui.saving,
                changed = ui.changed,
                refusals = ui.refusals,
                firstProblem = ui.problem?.second,
                done = ui.done,
            ),
        onRetry = viewModel::open,
        onClose = viewModel::close,
        foot = { modifier ->
            SettingFoot(
                foot =
                    SettingFootUi(
                        tag = "returnSettings",
                        problem = ui.problem?.second,
                        note =
                            when {
                                !ui.canEditMoney && ui.canEditItems ->
                                    "Only someone who manages the money can change these. You can choose which items can go back."
                                !ui.canEditMoney -> ROLE_CAN_SEE
                                ui.done != null -> ui.done
                                else -> "Orders you already have keep their old rules."
                            },
                        isDone = ui.done != null,
                        canSave = ui.canEditMoney,
                        saving = ui.saving,
                    ),
                onSave = viewModel::save,
                modifier = modifier,
            )
        },
    ) {
        val returns = ui.returns ?: return@SettingPage
        ReturnDays(ui, viewModel)
        returns.customersReadIf?.get(ui.form.readsAs)?.let { read ->
            CommerceCard(modifier = Modifier.testTag("returnSettings.customersRead")) {
                SettingSmall("Customers read")
                read.title?.let { Text(it, color = commercePalette.text, fontSize = 14.sp) }
                read.line?.let { SettingSmall(it) }
            }
        }
        if ((ui.form.days ?: 0) > 0) {
            Postage(ui, viewModel)
            HowBack(returns, ui, viewModel)
            CantBeReturned(returns, ui, viewModel)
        }
    }
    ui.choosing?.let { ReturnableItems(ui, it, viewModel) }
}

@Composable
private fun Wrong(
    ui: ReturnSettingsUi,
    vararg fields: String,
) {
    val problem = ui.problem?.takeIf { it.first in fields } ?: return
    Text(problem.second, color = commercePalette.down, fontSize = 13.sp)
}

@Composable
private fun ReturnDays(
    ui: ReturnSettingsUi,
    viewModel: ReturnSettingsViewModel,
) = CommerceCard {
    SettingTitle("Can people change their mind?")
    val enabled = ui.canEditMoney && !ui.saving
    listOf(
        Triple(0, "No returns", "Broken or wrong orders still count"),
        Triple(14, "Within 14 days", null),
        Triple(30, "Within 30 days", null),
    ).forEach { (days, label, detail) ->
        ReturnPickRow(
            label,
            ui.form.days == days,
            "returnSettings.days.$days",
            { viewModel.change { it.copy(days = days) } },
            detail = detail,
            enabled = enabled,
        )
    }
    Wrong(ui, ReturnSettingsField.DAYS)
}

@Composable
private fun Postage(
    ui: ReturnSettingsUi,
    viewModel: ReturnSettingsViewModel,
) = CommerceCard {
    SettingTitle("Who pays the postage?")
    MoneySegmented(
        options = listOf("The customer", "We do"),
        selectedIndex = if (ui.form.postage == "shop") 1 else 0,
        onSelect = { index ->
            if (ui.canEditMoney && !ui.saving) viewModel.change { it.copy(postage = if (index == 1) "shop" else "customer") }
        },
        testTagPrefix = "returnSettings.postage",
    )
    if (ui.form.postage == "shop") SettingSmall("You send a label by message")
    Wrong(ui, ReturnSettingsField.POSTAGE)
}

@Composable
private fun HowBack(
    returns: ReturnSettingsDto,
    ui: ReturnSettingsUi,
    viewModel: ReturnSettingsViewModel,
) = CommerceCard {
    val enabled = ui.canEditMoney && !ui.saving
    SettingTitle("How it comes back")
    ReturnPickRow(
        "By mail",
        ui.form.byMail,
        "returnSettings.byMail",
        { viewModel.change { it.copy(byMail = !it.byMail) } },
        many = true,
        enabled = enabled,
    )
    ReturnPickRow(
        "Brought to the shop",
        ui.form.inPerson,
        "returnSettings.inPerson",
        { viewModel.change { it.copy(inPerson = !it.inPerson) } },
        many = true,
        enabled = enabled,
    )
    Wrong(ui, ReturnSettingsField.BY_MAIL, ReturnSettingsField.IN_PERSON)
    SettingTitle("Return address")
    val places = returns.places.orEmpty()
    if (places.isEmpty()) SettingSmall("Add a place with an address first.")
    places.forEach { place ->
        val id = place.id ?: return@forEach
        ReturnPickRow(
            place.name ?: place.address.orEmpty(),
            ui.form.locationId == id,
            "returnSettings.place.$id",
            { viewModel.change { it.copy(locationId = id) } },
            detail = place.address.takeIf { place.name != null },
            enabled = enabled,
        )
    }
    SettingSmall("A customer sees it once you say yes.")
    Wrong(ui, ReturnSettingsField.LOCATION)
}

@Composable
private fun CantBeReturned(
    returns: ReturnSettingsDto,
    ui: ReturnSettingsUi,
    viewModel: ReturnSettingsViewModel,
) = CommerceCard {
    SettingTitle("Can’t be returned")
    val items = returns.items.orEmpty()
    val cant = items.filter { it.returnable != true }.mapNotNull { it.name }
    val more = cant.size - MOST_NAMED
    val named = cant.take(MOST_NAMED).joinToString(", ") + if (more > 0) " and $more more" else ""
    Text(
        if (cant.isEmpty()) "Everything can be returned." else named,
        color = commercePalette.text,
        fontSize = 14.sp,
        modifier = Modifier.testTag("returnSettings.cant"),
    )
    SettingSmall("Food can’t be returned unless you allow it.")
    if (ui.canEditItems && items.isNotEmpty()) {
        CommerceButton(
            title = "Choose items",
            onClick = viewModel::chooseItems,
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.fillMaxWidth().testTag("returnSettings.choose"),
        )
    }
}

@Composable
private fun ReturnableItems(
    ui: ReturnSettingsUi,
    choosing: ReturnItemsUi,
    viewModel: ReturnSettingsViewModel,
) = OrdersSheetFrame(
    title = "What can go back",
    onDismiss = viewModel::closeItems,
    tag = "returnSettings.items",
    text = "Tick what people may send back. Food can’t be returned unless you allow it.",
    error = choosing.error,
    busy = choosing.saving,
) {
    ui.returns?.items.orEmpty().forEach { item ->
        val id = item.id ?: return@forEach
        val on = choosing.tapped[id] ?: (item.returnable == true)
        val canChange = item.canChange != false
        ReturnPickRow(
            item.name.orEmpty(),
            on,
            "returnSettings.item.$id",
            { viewModel.tick(id, !on) },
            detail = "Sold in batches, so it can’t be returned".takeUnless { canChange },
            many = true,
            enabled = canChange && !choosing.saving,
        )
    }
    CommerceButton(
        title = "Save",
        onClick = viewModel::saveItems,
        loading = choosing.saving,
        modifier = Modifier.fillMaxWidth().testTag("returnSettings.items.save"),
    )
}

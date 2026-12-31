@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.businesses.catalog.importer

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.PosProviderDto
import app.pantopus.android.data.api.models.businesses.PosSettingsRequest
import app.pantopus.android.data.api.models.businesses.RegisterPlaceDto
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.wallet.scheduling.openStripeHostedUrl
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** "Connect your POS": each provider with what it takes to connect it, or how its sync stands and its switches. */
@Composable
internal fun BusinessPosPanel(
    viewModel: BusinessPosViewModel,
    /** `catalog.manage`: connecting, switching and disconnecting. Syncing needs only `catalog.edit`. */
    canManage: Boolean,
    onOpenPayments: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val context = LocalContext.current
    // Every return to the app: a sign-in may have finished, or been given up, in the browser.
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.pages.collect { page -> runCatching { openStripeHostedUrl(context, page) } } }
    Column(modifier = modifier.fillMaxWidth().testTag("catalogImport.pos"), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        ui.note?.let { CommerceBanner(it, CommerceTone.Good, modifier = Modifier.testTag("catalogImport.pos.note")) }
        ui.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("catalogImport.pos.error")) }
        val providers = ui.providers
        val failed = ui.failed
        when {
            providers != null ->
                providers.forEach { provider ->
                    if (provider.connected) {
                        ConnectedCard(provider, ui.working == provider.provider, canManage, viewModel)
                    } else {
                        ConnectCard(provider, ui.working, canManage, viewModel, onOpenPayments)
                    }
                }
            failed != null -> {
                CommerceBanner(failed, CommerceTone.Bad)
                CommerceButton("Try again", viewModel::refresh, style = CommerceButtonStyle.Outline, modifier = Modifier.fillMaxWidth())
            }
            else -> repeat(3) { Shimmer(width = 320.dp, height = 72.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth()) }
        }
    }
    ui.placeMove?.let { move -> PlaceMoveDialog(move, viewModel) }
}

/** Asked before items somebody set to other places move to the register's. */
@Composable
private fun PlaceMoveDialog(
    move: PlaceMove,
    viewModel: BusinessPosViewModel,
) = AlertDialog(
    onDismissRequest = viewModel::leavePlaces,
    title = { Text("Sell ${if (move.count == 1) "it" else "them"} at ${move.place} only?") },
    text = { Text(move.words) },
    confirmButton = {
        TextButton(
            onClick = { viewModel.choosePlace(move.provider, move.placeId, move.count) },
            modifier = Modifier.testTag("catalogImport.pos.place.yes"),
        ) { Text("Yes, only there") }
    },
    dismissButton = { TextButton(onClick = viewModel::leavePlaces) { Text("Change nothing") } },
)

/** "Which of your places is this register's?" Every sentence is the server's. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RegisterPlacePicker(
    place: RegisterPlaceDto,
    enabled: Boolean,
    onChoose: (String) -> Unit,
) {
    val palette = commercePalette
    Text(place.question, color = palette.text, fontSize = 13.sp, fontWeight = FontWeight.Bold)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        (place.places.map { it.id to (it.name ?: it.id) } + (RegisterPlaceDto.ALL to "All of my places")).forEach { (id, name) ->
            CommerceChip(
                text = name,
                selected = place.problem == null && id == place.chosen,
                onClick = { onChoose(id) },
                enabled = enabled,
                modifier = Modifier.testTag("catalogImport.pos.place.$id"),
            )
        }
    }
    place.text?.let { Text(it, color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp) }
    place.problem?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("catalogImport.pos.place.closed")) }
}

@Composable
private fun ConnectCard(
    provider: PosProviderDto,
    working: String?,
    canManage: Boolean,
    viewModel: BusinessPosViewModel,
    onOpenPayments: () -> Unit,
) {
    val palette = commercePalette
    var shop by rememberSaveable(provider.provider) { mutableStateOf("") }
    var asksShop by rememberSaveable(provider.provider) { mutableStateOf(false) }
    val needsPayouts = provider.unavailableReason == "payouts_not_ready"
    CommerceCard(modifier = Modifier.testTag("catalogImport.pos.${provider.provider}")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Column(modifier = Modifier.weight(1f)) {
                Text(provider.label, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                Text(
                    when {
                        needsPayouts -> "Finish setting up payouts first."
                        provider.provider == "stripe_products" -> "Brings in the products you already have in Stripe."
                        else -> "Items, prices and stock, kept in step."
                    },
                    color = palette.textSecondary,
                    fontSize = 12.5.sp,
                )
            }
            when {
                !provider.configured && !needsPayouts -> CommercePill("Coming soon", CommerceTone.Plain)
                needsPayouts ->
                    CommerceButton("Payouts", onOpenPayments, style = CommerceButtonStyle.Outline, minHeight = 44.dp)
                canManage && !asksShop ->
                    CommerceButton(
                        title = if (provider.provider == "stripe_products") "Bring in" else "Connect",
                        onClick = { if (provider.needsShopDomain == true) asksShop = true else viewModel.connect(provider) },
                        loading = working == provider.provider,
                        enabled = working == null,
                        minHeight = 44.dp,
                        modifier = Modifier.testTag("catalogImport.pos.${provider.provider}.connect"),
                    )
            }
        }
        if (asksShop) {
            PantopusTextField(
                label = "Your shop's address",
                value = shop,
                onValueChange = { shop = it },
                placeholder = "your-shop.myshopify.com",
                keyboardType = KeyboardType.Uri,
                fieldTestTag = "catalogImport.pos.shop",
            )
            CommerceButton(
                title = "Continue to ${provider.label}",
                onClick = { viewModel.connect(provider, shop) },
                loading = working == provider.provider,
                enabled = shop.isNotBlank() && working == null,
                modifier = Modifier.fillMaxWidth().testTag("catalogImport.pos.shop.continue"),
            )
        }
        if (!canManage && provider.configured) {
            Text("The owner or an admin can connect it.", color = palette.textSecondary, fontSize = 12.5.sp)
        }
    }
}

/** What a connected till also does: keep the stock, and take accepted orders where it can. */
@Composable
private fun PosSwitches(
    provider: PosProviderDto,
    enabled: Boolean,
    viewModel: BusinessPosViewModel,
) {
    if (provider.provider != "stripe_products") {
        MoneySwitchRow(
            title = "Keep stock in step",
            subtitle = "Sold out there shows as sold out here",
            checked = provider.syncInventory == true,
            onCheckedChange = { viewModel.change(provider, PosSettingsRequest(syncInventory = it)) },
            testTag = "catalogImport.pos.${provider.provider}.inventory",
            enabled = enabled,
        )
    }
    if (provider.pushOrdersAvailable == true) {
        MoneySwitchRow(
            title = "Send accepted orders there",
            subtitle = "With a first name and the order code only",
            checked = provider.pushOrders == true,
            onCheckedChange = { viewModel.change(provider, PosSettingsRequest(pushOrders = it)) },
            testTag = "catalogImport.pos.${provider.provider}.push",
            enabled = enabled,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ConnectedCard(
    provider: PosProviderDto,
    working: Boolean,
    canManage: Boolean,
    viewModel: BusinessPosViewModel,
) {
    val palette = commercePalette
    var leaving by remember { mutableStateOf(false) }
    val lost = provider.status == "needs_reauth"
    val syncing = provider.lastSyncStatus == "syncing"
    CommerceCard(modifier = Modifier.testTag("catalogImport.pos.${provider.provider}"), strong = true) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            val middle = Modifier.align(Alignment.CenterVertically)
            Text(provider.label, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = middle)
            when {
                lost -> CommercePill("Reconnect", CommerceTone.Bad, modifier = middle)
                syncing -> CommercePill("Syncing", CommerceTone.Wait, modifier = middle)
                else -> CommercePill("Connected", CommerceTone.Good, modifier = middle)
            }
        }
        val line =
            listOfNotNull(
                provider.merchantLabel,
                provider.syncedItemsCount?.let { if (it == 1) "1 item" else "$it items" },
                clockWords(provider.lastSyncedAt)?.let { "synced $it" },
            ).joinToString(" · ")
        if (line.isNotEmpty()) Text(line, color = palette.textSecondary, fontSize = 13.sp)
        provider.lastSyncError?.let { CommerceBanner(it, CommerceTone.Bad) }
        val locations = provider.availableLocations.orEmpty()
        if (locations.size > 1) {
            Text(
                if (provider.externalLocationId == null) "Which location is this?" else "Location",
                color = palette.text,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                locations.forEach { place ->
                    CommerceChip(
                        text = place.name ?: place.id,
                        selected = place.id == provider.externalLocationId,
                        onClick = { viewModel.change(provider, PosSettingsRequest(externalLocationId = place.id)) },
                        enabled = canManage && !working,
                        modifier = Modifier.testTag("catalogImport.pos.location.${place.id}"),
                    )
                }
            }
        }
        provider.place?.takeIf { !lost }?.let { place ->
            RegisterPlacePicker(place, enabled = canManage && !working) { viewModel.choosePlace(provider, it) }
        }
        if (!lost) PosSwitches(provider, enabled = canManage && !working, viewModel)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (lost) {
                CommerceButton(
                    "Reconnect",
                    { viewModel.connect(provider, provider.shopDomain) },
                    loading = working,
                    enabled = canManage,
                    minHeight = 44.dp,
                )
            } else {
                CommerceButton(
                    title = "Sync now",
                    icon = PantopusIcon.RefreshCw,
                    onClick = { viewModel.sync(provider) },
                    style = CommerceButtonStyle.Outline,
                    loading = working || syncing,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("catalogImport.pos.${provider.provider}.sync"),
                )
            }
            if (canManage) {
                CommerceButton(
                    title = "Disconnect",
                    onClick = { leaving = true },
                    style = CommerceButtonStyle.Danger,
                    enabled = !working,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("catalogImport.pos.${provider.provider}.disconnect"),
                )
            }
        }
    }
    if (leaving) {
        AlertDialog(
            onDismissRequest = { leaving = false },
            title = { Text("Disconnect ${provider.label}?") },
            text = { Text("Pantopus stops reading it and forgets its access. The items it brought in can stay here for you to edit.") },
            confirmButton = {
                Column(horizontalAlignment = Alignment.End) {
                    TextButton(
                        onClick = {
                            leaving = false
                            viewModel.disconnect(provider, keepItems = true)
                        },
                        modifier = Modifier.testTag("catalogImport.pos.disconnect.keep"),
                    ) { Text("Disconnect, keep the items", color = PantopusColors.error) }
                    TextButton(onClick = {
                        leaving = false
                        viewModel.disconnect(provider, keepItems = false)
                    }) { Text("Disconnect, take its items off", color = PantopusColors.error) }
                    TextButton(onClick = { leaving = false }) { Text("Cancel") }
                }
            },
        )
    }
}

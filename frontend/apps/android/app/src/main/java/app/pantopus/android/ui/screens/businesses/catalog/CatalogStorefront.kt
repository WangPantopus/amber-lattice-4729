@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.PosProviderDto
import app.pantopus.android.data.api.models.orders.ItemOptionRef
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportCard
import app.pantopus.android.ui.screens.businesses.catalog.importer.CatalogImportRow
import app.pantopus.android.ui.screens.businesses.catalog.importer.ImportLane
import app.pantopus.android.ui.screens.businesses.orders.StockSwitch
import app.pantopus.android.ui.screens.businesses.orders.providerName
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/** What Wave D adds to the catalog: bringing items in, the POS that keeps them, and "Sold out" on each. */
internal data class CatalogStorefrontActions(
    /** The server can read a catalog for the business; off draws no importer. */
    val canImport: Boolean,
    val onImport: (ImportLane) -> Unit,
    val onImportChoices: () -> Unit,
    val connected: List<PosProviderDto>,
    val stockWorking: Set<String>,
    /** With an option, only that size or extra. */
    val onSetInStock: (itemId: String, inStock: Boolean, option: ItemOptionRef?) -> Unit,
    /** How many of a size that ran out there are now, and the number it showed. */
    val onCountSize: (itemId: String, option: ItemOptionRef, count: Int, seen: Int) -> Unit = { _, _, _, _ -> },
    /** Counted by size with none left, its switch asks how many of each. */
    val onRestock: (BusinessCatalogItemRow) -> Unit = {},
    /** May change items (`catalog.edit`): only then can a count be given for every size at once. */
    val editsItems: Boolean = false,
    /** Counts to confirm or change; null while the business takes no orders. */
    val counts: OldCountActions? = null,
)

/** Above the items: the importer in one line, and how each connected POS stands. */
@Composable
internal fun CatalogStorefrontHead(actions: CatalogStorefrontActions) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (actions.canImport) CatalogImportRow(onOpen = actions.onImportChoices)
        actions.connected.forEach { provider ->
            val lost = provider.status == "needs_reauth"
            CatalogImportRow(
                onOpen = { actions.onImport(ImportLane.Pos) },
                title = if (lost) "Reconnect ${provider.label}" else "${provider.label} connected",
                text =
                    if (lost) {
                        "It stopped letting us in, so your items aren't kept in step."
                    } else {
                        // Its place is closed: nothing of it is sold, which is what the shop has to know first.
                        provider.place?.problem ?: listOfNotNull(
                            provider.syncedItemsCount?.let { if (it == 1) "1 item" else "$it items" },
                            if (provider.lastSyncStatus == "syncing") {
                                "syncing now"
                            } else {
                                clockWords(
                                    provider.lastSyncedAt,
                                )?.let { "synced $it" }
                            },
                        ).joinToString(" · ").ifEmpty { "Keeps your items in step" }
                    },
                icon = if (lost || provider.place?.problem != null) PantopusIcon.AlertTriangle else PantopusIcon.Zap,
                tag = "catalogImport.connected.${provider.provider}",
            )
        }
    }
}

/** A catalog with nothing in it yet: the importer's four ways in, then adding one by hand (the dock's button). */
@Composable
internal fun EmptyCatalogWithImport(actions: CatalogStorefrontActions) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .padding(bottom = 88.dp)
                .testTag("businessCatalog.empty"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        CatalogImportCard(onOpen = actions.onImport)
        Text(
            "No catalog items yet",
            color = PantopusColors.appText,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(top = Spacing.s2),
        )
        Text(
            "You can also add them one at a time with Add item.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.5.sp,
        )
    }
}

/** Under an item: the POS that keeps it, and whether there is any now. */
@Composable
internal fun CatalogItemStock(
    row: BusinessCatalogItemRow,
    actions: CatalogStorefrontActions,
    /** Opens its batch, where it has one. */
    onBatch: (() -> Unit)? = null,
) {
    // For someone who may not change items: the sizes are asked one by one instead.
    var askSizes by remember(row.id) { mutableStateOf(0) }
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        row.syncedBy?.let { CommercePill("${providerName(it)} synced", CommerceTone.Plain) }
        row.stockLeft?.let { Text("$it left", color = PantopusColors.appTextSecondary, fontSize = 12.sp) }
        Spacer(Modifier.weight(1f))
        if (row.orderable == true) {
            StockSwitch(
                name = row.name,
                inStock = row.inStock,
                working = row.id in actions.stockWorking,
                tag = "businessCatalog.stock.${row.id}",
                onToggle = {
                    // A batch is so many: back in stock, it asks how many. Counted by size, how many of each.
                    val asksHowMany = !row.inStock && row.batch != null && (row.stockLeft ?: 0) == 0
                    when {
                        asksHowMany && onBatch != null -> onBatch()
                        row.inStock || !row.asksBySize -> actions.onSetInStock(row.id, !row.inStock, null)
                        actions.editsItems -> actions.onRestock(row)
                        else -> askSizes += 1
                    }
                },
            )
        }
    }
    row.optionCounts?.let { CatalogSizeLine(it, Modifier.testTag("businessCatalog.sizes.${row.id}")) }
    if (row.orderable == true) {
        OptionStockMenu(
            row.id,
            row.name,
            row.options,
            working = row.id in actions.stockWorking,
            sizes = SizeStock(row.optionCounts, askSizes) { count, seen, option -> actions.onCountSize(row.id, option, count, seen) },
        ) { inStock, option ->
            actions.onSetInStock(row.id, inStock, option)
        }
    }
}

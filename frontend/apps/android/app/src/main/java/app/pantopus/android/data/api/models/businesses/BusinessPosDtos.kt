package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Wave D: a catalog kept in step with Square, Shopify or Stripe Products (`backend/routes/businessPosSync.js`).

@JsonClass(generateAdapter = true)
data class PosLocationDto(
    val id: String,
    val name: String? = null,
)

/** One provider: what it would take to connect it, or how the connection stands. */
@JsonClass(generateAdapter = true)
data class PosProviderDto(
    /** `square`, `shopify` or `stripe_products`. */
    val provider: String,
    val label: String = "",
    val configured: Boolean = false,
    val connected: Boolean = false,
    /** `active` or `needs_reauth`; null while not connected. */
    val status: String? = null,
    @Json(name = "needs_shop_domain") val needsShopDomain: Boolean? = null,
    /** `not_configured` or `payouts_not_ready`. */
    @Json(name = "unavailable_reason") val unavailableReason: String? = null,
    @Json(name = "merchant_label") val merchantLabel: String? = null,
    @Json(name = "shop_domain") val shopDomain: String? = null,
    @Json(name = "external_location_id") val externalLocationId: String? = null,
    @Json(name = "available_locations") val availableLocations: List<PosLocationDto>? = null,
    @Json(name = "sync_catalog") val syncCatalog: Boolean? = null,
    @Json(name = "sync_inventory") val syncInventory: Boolean? = null,
    @Json(name = "push_orders") val pushOrders: Boolean? = null,
    @Json(name = "push_orders_available") val pushOrdersAvailable: Boolean? = null,
    @Json(name = "synced_items_count") val syncedItemsCount: Int? = null,
    @Json(name = "last_synced_at") val lastSyncedAt: String? = null,
    /** `ok`, `syncing`, `error`, or null before the first sync. */
    @Json(name = "last_sync_status") val lastSyncStatus: String? = null,
    @Json(name = "last_sync_error") val lastSyncError: String? = null,
)

@JsonClass(generateAdapter = true)
data class PosConnectionsResponse(
    val providers: List<PosProviderDto>? = null,
)

@JsonClass(generateAdapter = true)
data class PosConnectRequest(
    @Json(name = "shop_domain") val shopDomain: String? = null,
    /** The provider's page comes back to the app (`pantopus://pos-connected?…`). */
    @Json(name = "return_to") val returnTo: String = "app",
)

/** The one-time ticket the provider's page came back with: only the person who began the connection can hand it in. */
@JsonClass(generateAdapter = true)
data class PosFinishRequest(
    val ticket: String,
) {
    override fun toString(): String = "PosFinishRequest(ticket=hidden)"
}

/** Where to sign in to the provider; or, for Stripe Products, what the sync that just ran did. */
@JsonClass(generateAdapter = true)
data class PosConnectResponse(
    @Json(name = "authorize_url") val authorizeUrl: String? = null,
    @Json(name = "synced_items_count") val syncedItemsCount: Int? = null,
)

@JsonClass(generateAdapter = true)
data class PosSyncResponse(
    @Json(name = "created_count") val createdCount: Int = 0,
    @Json(name = "updated_count") val updatedCount: Int = 0,
    @Json(name = "archived_count") val archivedCount: Int = 0,
)

/** Only the keys that are set change. */
@JsonClass(generateAdapter = true)
data class PosSettingsRequest(
    @Json(name = "external_location_id") val externalLocationId: String? = null,
    @Json(name = "sync_catalog") val syncCatalog: Boolean? = null,
    @Json(name = "sync_inventory") val syncInventory: Boolean? = null,
    @Json(name = "push_orders") val pushOrders: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class PosConnectionResponse(
    val connection: PosProviderDto,
)

@JsonClass(generateAdapter = true)
data class PosDisconnectResponse(
    val disconnected: Boolean = false,
)

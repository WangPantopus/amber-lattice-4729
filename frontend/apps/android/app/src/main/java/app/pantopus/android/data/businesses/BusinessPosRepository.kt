package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.PosConnectRequest
import app.pantopus.android.data.api.models.businesses.PosConnectResponse
import app.pantopus.android.data.api.models.businesses.PosFinishRequest
import app.pantopus.android.data.api.models.businesses.PosProviderDto
import app.pantopus.android.data.api.models.businesses.PosSettingsRequest
import app.pantopus.android.data.api.models.businesses.PosSyncResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessPosApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/** The end of a sign-in at Square or Shopify (`pantopus://pos-connected`). Its ticket is used once and never logged. */
data class PosReturn(
    val businessId: String,
    val provider: String,
    val connected: Boolean,
    val ticket: String?,
    /** Why it didn't connect, in the server's words. */
    val message: String?,
) {
    override fun toString(): String = "PosReturn(provider=$provider, connected=$connected)"
}

/** Wave D: Square, Shopify and Stripe Products, connected from the phone. The app never sees a provider's token. */
@Singleton
open class BusinessPosRepository
    @Inject
    constructor(
        private val api: BusinessPosApi,
    ) {
        private val _returns = MutableStateFlow<PosReturn?>(null)

        /** What the provider's page came back with, until the catalog that began it has read it. */
        val returns: StateFlow<PosReturn?> = _returns.asStateFlow()

        fun cameBack(answer: PosReturn) {
            _returns.value = answer
        }

        fun returnRead() {
            _returns.value = null
        }

        open suspend fun connections(businessId: String): NetworkResult<List<PosProviderDto>> =
            safeApiCall { api.connections(businessId).providers.orEmpty() }

        open suspend fun connect(
            businessId: String,
            provider: String,
            shopDomain: String?,
        ): NetworkResult<PosConnectResponse> = safeApiCall { api.connect(businessId, provider, PosConnectRequest(shopDomain)) }

        /** The provider said yes and its page came back here: the connection goes live, and its first sync starts. */
        open suspend fun finish(
            businessId: String,
            provider: String,
            ticket: String,
        ): NetworkResult<PosProviderDto> = safeApiCall { api.finish(businessId, provider, PosFinishRequest(ticket)).connection }

        open suspend fun sync(
            businessId: String,
            provider: String,
        ): NetworkResult<PosSyncResponse> = safeApiCall { api.sync(businessId, provider) }

        open suspend fun update(
            businessId: String,
            provider: String,
            change: PosSettingsRequest,
        ): NetworkResult<PosProviderDto> = safeApiCall { api.update(businessId, provider, change).connection }

        /** Its items stay in the catalog, editable here, unless [keepItems] is false. */
        open suspend fun disconnect(
            businessId: String,
            provider: String,
            keepItems: Boolean,
        ): NetworkResult<Boolean> = safeApiCall { api.disconnect(businessId, provider, keepItems).disconnected }
    }

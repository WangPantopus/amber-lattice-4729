package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.BusinessEnrichPreviewRequest
import app.pantopus.android.data.api.models.businesses.BusinessEnrichPreviewResponse
import app.pantopus.android.data.api.models.businesses.BusinessFilePatchRequest
import app.pantopus.android.data.api.models.businesses.BusinessFileResponse
import app.pantopus.android.data.api.models.businesses.BusinessFindResponse
import app.pantopus.android.data.api.models.businesses.BusinessFromWebsiteRequest
import app.pantopus.android.data.api.models.businesses.BusinessWebsiteCheck
import app.pantopus.android.data.api.models.businesses.ClaimConfirmRequest
import app.pantopus.android.data.api.models.businesses.ClaimDomainStartRequest
import app.pantopus.android.data.api.models.businesses.ClaimPhoneStartRequest
import app.pantopus.android.data.api.models.businesses.ClaimRecordRequest
import app.pantopus.android.data.api.models.businesses.ClaimResult
import app.pantopus.android.data.api.models.businesses.ClaimStartResponse
import app.pantopus.android.data.api.models.businesses.ClaimStatusResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessClaimApi
import app.pantopus.android.data.auth.AuthRepository
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** The two switches fast business onboarding ships behind (FeatureFlag rows, off by default). */
enum class BusinessSwitch(val flagName: String) {
    /** Find your business, the proof ladder, the claim banner and the public trust card. */
    Claim("business_claim"),

    /** "Your business file" and its expiry notices. */
    File("business_file"),
}

/** How a proof is done; the wire names `available_proofs` lists, fastest first. */
enum class ClaimProof(val wire: String) {
    RegistryPhone("registry_phone"),
    DomainEmail("domain_email"),
    DnsTxt("dns_txt"),
    CatalogPhone("catalog_phone"),
    MailCode("mail_code"),
    Document("document"),
    ;

    val isPhone: Boolean get() = this == RegistryPhone || this == CatalogPhone

    companion object {
        fun from(wire: String?): ClaimProof? = entries.firstOrNull { it.wire == wire }
    }
}

/**
 * A claim route's refusal: the server's plain sentence and its code, plus the extras some codes carry
 * (`tries_left`, `retry_after_s`, `support_url`). Null [code] means the request never got a refusal (offline, 5xx
 * without a body).
 */
data class ClaimRefusal(
    val code: String?,
    val message: String,
    val triesLeft: Int? = null,
    val retryAfterS: Int? = null,
    val supportUrl: String? = null,
) {
    companion object {
        /** Reads a refusal out of any failure; falls back to the error's own message. */
        fun from(error: NetworkError): ClaimRefusal {
            val body =
                when (error) {
                    is NetworkError.ClientError -> error.body
                    is NetworkError.Server -> error.body
                    is NetworkError.Forbidden -> error.body
                    else -> null
                }
            val json = body?.let { runCatching { JSONObject(it) }.getOrNull() }
            val sentence = json?.optString("error")?.takeIf { it.isNotBlank() && !NetworkError.ClientError.isMachineCode(it) }
            return ClaimRefusal(
                code = json?.optString("code")?.takeIf { it.isNotBlank() } ?: (if (error is NetworkError.NotFound) "not_found" else null),
                message = sentence ?: error.message,
                triesLeft = json?.takeIf { it.has("tries_left") }?.optInt("tries_left"),
                retryAfterS = json?.takeIf { it.has("retry_after_s") }?.optInt("retry_after_s"),
                supportUrl = json?.optString("support_url")?.takeIf { it.isNotBlank() },
            )
        }
    }
}

/**
 * Fast business onboarding's routes in the [NetworkResult] taxonomy, and the two switches, read once per person and
 * kept for the session so screens can draw at once (a failed read keeps the last answer, or off).
 */
@Singleton
@Suppress("TooManyFunctions") // one function per claim route
open class BusinessClaimRepository
    @Inject
    constructor(
        private val api: BusinessClaimApi,
        private val auth: AuthRepository,
    ) {
        private val switches = ConcurrentHashMap<String, Boolean>()

        private fun switchKey(switch: BusinessSwitch): String? =
            (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id?.let { "$it:${switch.flagName}" }

        /** The last answer for [switch] this session, or null before the first read. */
        open fun peek(switch: BusinessSwitch): Boolean? = switchKey(switch)?.let { switches[it] }

        /** Reads [switch] from the server. Off when signed out, and off when the read fails (never a cached "on"). */
        open suspend fun isOn(switch: BusinessSwitch): Boolean {
            val key = switchKey(switch) ?: return false
            val on = (safeApiCall { api.flag(switch.flagName) } as? NetworkResult.Success)?.data?.enabled == true
            switches[key] = on
            return on
        }

        /** The signed-in person's own email: create-full takes it for a business since the December 2026 fix. */
        open fun accountEmail(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.email

        open suspend fun find(
            query: String,
            lat: Double? = null,
            lng: Double? = null,
            businessId: String? = null,
        ): NetworkResult<BusinessFindResponse> = safeApiCall { api.find(query = query, lat = lat, lng = lng, businessId = businessId) }

        /** The one candidate a business map card chose (`cat:<pantopus_id>`), in Find's own shape. */
        open suspend fun findCandidate(candidate: String): NetworkResult<BusinessFindResponse> =
            safeApiCall { api.findCandidate(candidate) }

        /** The business at this website, in Find's own shape; a refusal says why the site couldn't be read. */
        open suspend fun fromWebsite(url: String): NetworkResult<BusinessFindResponse> =
            safeApiCall { api.fromWebsite(BusinessFromWebsiteRequest(url)) }

        open suspend fun enrichPreview(body: BusinessEnrichPreviewRequest): NetworkResult<BusinessEnrichPreviewResponse> =
            safeApiCall { api.enrichPreview(body) }

        open suspend fun startPhone(
            businessId: String,
            body: ClaimPhoneStartRequest,
        ): NetworkResult<ClaimStartResponse> =
            safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true) {
                api.startPhone(businessId, body)
            }

        open suspend fun startDomain(
            businessId: String,
            body: ClaimDomainStartRequest,
        ): NetworkResult<ClaimStartResponse> =
            safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true) {
                api.startDomain(businessId, body)
            }

        open suspend fun startDns(
            businessId: String,
            body: ClaimRecordRequest,
        ): NetworkResult<ClaimStartResponse> =
            safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true) {
                api.startDns(businessId, body)
            }

        open suspend fun startMail(
            businessId: String,
            body: ClaimRecordRequest,
        ): NetworkResult<ClaimStartResponse> =
            safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true) {
                api.startMail(businessId, body)
            }

        /** Confirms a code (or, for DNS, checks the record) by the proof's method. */
        open suspend fun confirm(
            businessId: String,
            proof: ClaimProof,
            body: ClaimConfirmRequest,
        ): NetworkResult<ClaimResult> =
            safeApiCall(surfaceForbiddenBody = true, surfaceNotFoundBody = true) {
                when (proof) {
                    ClaimProof.RegistryPhone, ClaimProof.CatalogPhone -> api.confirmPhone(businessId, body)
                    ClaimProof.DomainEmail -> api.confirmDomain(businessId, body)
                    ClaimProof.DnsTxt -> api.confirmDns(businessId, body)
                    ClaimProof.MailCode, ClaimProof.Document -> api.confirmMail(businessId, body)
                }
            }

        open suspend fun claimStatus(businessId: String): NetworkResult<ClaimStatusResponse> = safeApiCall { api.claimStatus(businessId) }

        open suspend fun businessFile(businessId: String): NetworkResult<BusinessFileResponse> =
            safeApiCall {
                api.businessFile(
                    businessId,
                )
            }

        open suspend fun updateBusinessFile(
            businessId: String,
            body: BusinessFilePatchRequest,
        ): NetworkResult<BusinessFileResponse> = safeApiCall(surfaceForbiddenBody = true) { api.updateBusinessFile(businessId, body) }

        /** What the business's own website says differently from its page. */
        open suspend fun checkWebsite(businessId: String): NetworkResult<BusinessWebsiteCheck> =
            safeApiCall(surfaceForbiddenBody = true) { api.checkWebsite(businessId) }
    }

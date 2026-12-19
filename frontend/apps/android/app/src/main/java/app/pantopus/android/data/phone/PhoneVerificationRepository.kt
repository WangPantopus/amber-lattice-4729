package app.pantopus.android.data.phone

import app.pantopus.android.data.api.models.phone.PhoneStartRequest
import app.pantopus.android.data.api.models.phone.PhoneStartResponse
import app.pantopus.android.data.api.models.phone.PhoneVerifyRequest
import app.pantopus.android.data.api.models.phone.PhoneVerifyResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.PhoneVerificationApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import javax.inject.Inject
import javax.inject.Singleton

/** The number on the account, as its owner's profile says it. */
data class AccountPhone(
    val verified: Boolean,
    /** "+1 (***) ***-0123"; null while there is no number. */
    val masked: String?,
    /** This server can send a code now. */
    val canVerify: Boolean,
)

/** The account's own mobile number: a code sent to it, and the code back. Nothing here logs or keeps either. */
@Singleton
open class PhoneVerificationRepository
    @Inject
    constructor(
        private val api: PhoneVerificationApi,
        private val store: ScreenStore,
    ) {
        /** Where the account's number stands; null when there is nothing to show of it, or it couldn't be asked. */
        open suspend fun account(): AccountPhone? {
            val user = (safeApiCall { api.account() } as? NetworkResult.Success)?.data?.user ?: return null
            val phone =
                AccountPhone(
                    verified = !(user[VERIFIED_AT] as? String).isNullOrBlank(),
                    masked = (user[MASKED] as? String)?.takeIf { it.isNotBlank() },
                    canVerify = user[AVAILABLE] == true,
                )
            return phone.takeIf { it.canVerify || it.verified }
        }

        open suspend fun start(
            phone: String,
            channel: String,
        ): NetworkResult<PhoneStartResponse> = safeApiCall { api.start(PhoneStartRequest(phone, channel)) }

        open suspend fun verify(
            phone: String,
            code: String,
        ): NetworkResult<PhoneVerifyResponse> =
            safeApiCall { api.verify(PhoneVerifyRequest(phone, code)) }
                // The profile's number is the proven one from here on.
                .also { if (it is NetworkResult.Success) store.markEdited(StoreTopics.PROFILE_ME) }

        private companion object {
            const val VERIFIED_AT = "phone_verified_at"
            const val MASKED = "masked_phone"
            const val AVAILABLE = "phone_verify_available"
        }
    }

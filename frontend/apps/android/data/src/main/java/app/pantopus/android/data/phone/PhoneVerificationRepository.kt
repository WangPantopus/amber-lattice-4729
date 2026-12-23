package app.pantopus.android.data.phone

import android.os.SystemClock
import app.pantopus.android.data.api.models.phone.PhoneStartRequest
import app.pantopus.android.data.api.models.phone.PhoneStartResponse
import app.pantopus.android.data.api.models.phone.PhoneVerifyRequest
import app.pantopus.android.data.api.models.phone.PhoneVerifyResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.PhoneVerificationApi
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreTopics
import com.squareup.moshi.JsonDataException
import kotlinx.coroutines.withTimeoutOrNull
import retrofit2.HttpException
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** The number on the account, as its owner's profile says it. */
data class AccountPhone(
    val verified: Boolean,
    /** "+1 (***) ***-0123"; null while there is no number. */
    val masked: String?,
    /** This server can send a code now. */
    val canVerify: Boolean,
    /** When it was proven (ISO-8601); null while it isn't. */
    val verifiedAt: String? = null,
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
        open suspend fun account(): AccountPhone? = readAccount()?.first?.takeIf { it.canVerify || it.verified }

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

        /**
         * After a check whose answer never came (it ran too long) or that says the code has expired (it was used up by
         * that check): whether the account's proven number now ends in [lastFour] and was proven after the code went
         * out ([sinceElapsedMs], elapsed realtime), so a number the server did verify isn't asked for again while an
         * earlier number sharing the last four digits isn't mistaken for it.
         */
        open suspend fun provenEndingIn(
            lastFour: String,
            sinceElapsedMs: Long,
        ): Boolean {
            if (lastFour.length != LAST_FOUR || !lastFour.all(Char::isDigit) || sinceElapsedMs <= 0L) return false
            val (phone, serverDate) = withTimeoutOrNull(ACCOUNT_WAIT_MS) { readAccount() } ?: return false
            val verifiedAt = commerceInstant(phone.verifiedAt)
            val elapsedMs = (SystemClock.elapsedRealtime() - sinceElapsedMs).coerceAtLeast(0L)
            val earliest = (serverDate ?: Instant.now()).minusMillis(elapsedMs + CLOCK_SKEW_MS)
            val proven =
                phone.verified &&
                    verifiedAt != null &&
                    !verifiedAt.isBefore(earliest) &&
                    phone.masked?.filter(Char::isDigit)?.endsWith(lastFour) == true
            if (proven) store.markEdited(StoreTopics.PROFILE_ME)
            return proven
        }

        private suspend fun readAccount(): Pair<AccountPhone, Instant?>? {
            val result =
                safeApiCall {
                    val response = api.account()
                    if (!response.isSuccessful) throw HttpException(response)
                    val body = response.body() ?: throw JsonDataException("Empty reply")
                    body to response.headers().getDate("Date")?.toInstant()
                }
            val reply = (result as? NetworkResult.Success)?.data ?: return null
            val user = reply.first.user
            val verifiedAt = (user[VERIFIED_AT] as? String)?.takeIf { it.isNotBlank() }
            val phone =
                AccountPhone(
                    verified = verifiedAt != null,
                    masked = (user[MASKED] as? String)?.takeIf { it.isNotBlank() },
                    canVerify = user[AVAILABLE] == true,
                    verifiedAt = verifiedAt,
                )
            return phone to reply.second
        }

        private companion object {
            const val ACCOUNT_WAIT_MS = 10_000L
            const val CLOCK_SKEW_MS = 5_000L
            const val LAST_FOUR = 4
            const val VERIFIED_AT = "phone_verified_at"
            const val MASKED = "masked_phone"
            const val AVAILABLE = "phone_verify_available"
        }
    }

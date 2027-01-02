@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.core.security.StepUpCoordinator
import app.pantopus.android.data.api.models.auth.AuthErrorBodyParser
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.HoldsRepository
import app.pantopus.android.data.deals.isUnheard
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import javax.inject.Inject

/**
 * A yes to a permission, the first one and one to other hours: they prove who they are for this alone, and a proof is good once
 * (docs/product/deal-agent/09-commitment-contract.md, section 10.3). An answer that got lost is looked up, never taken for a yes.
 */
class HoldProof
    @Inject
    constructor(
        private val stepUp: StepUpCoordinator,
        private val lock: AppLockManager,
    ) {
        sealed interface Outcome {
            data object Went : Outcome

            /** They closed the proof: nothing was sent. */
            data object Closed : Outcome

            /** The proof itself didn't work: nothing was sent either. */
            data class NotProven(
                val message: String,
            ) : Outcome

            data class Refused(
                val error: NetworkError,
            ) : Outcome
        }

        /**
         * [send] is given the proof, and how the phone knew them. [stands] says whether what stands now is what they said yes to;
         * null when nothing is left that could be asked for.
         */
        suspend fun <T> ask(
            stands: suspend () -> Boolean?,
            /** Over the proof: "Allow one automatic booking". */
            title: String? = null,
            send: suspend (proof: String, verifiedBy: String?) -> NetworkResult<T>,
        ): Outcome = once(null, title, stands, send)

        private suspend fun <T> once(
            ways: List<String>?,
            title: String?,
            stands: suspend () -> Boolean?,
            send: suspend (proof: String, verifiedBy: String?) -> NetworkResult<T>,
        ): Outcome =
            when (
                val proof =
                    stepUp.obtainToken(
                        HoldsRepository.PURPOSE,
                        ways,
                        reason = title ?: StepUpCoordinator.reasonFor(HoldsRepository.PURPOSE),
                    )
            ) {
                StepUpCoordinator.Outcome.Cancelled -> Outcome.Closed
                is StepUpCoordinator.Outcome.Failed -> Outcome.NotProven(proof.message)
                is StepUpCoordinator.Outcome.Token -> {
                    val byPhone = proof.method == StepUpCoordinator.METHOD_DEVICE_KEY
                    // Whoever leaves the page meanwhile has still sent it.
                    val (error, stood) =
                        withContext(NonCancellable) {
                            val error = (send(proof.stepUpToken, sensor().takeIf { byPhone }) as? NetworkResult.Failure)?.error
                            // Only the answer may have been lost. A phone sends such a request again by itself, and a proof is good
                            // once: then the second one is refused, although the first went through.
                            val asks = error != null && (error.isUnheard || error is NetworkError.Server || error.code == FORBIDDEN)
                            error to if (asks) stands() else false
                        }
                    when {
                        error == null || stood == true -> Outcome.Went
                        // The phone's own check wasn't enough: once, they sign in again.
                        byPhone && stood != null && error.wantsPassword -> once(BY_PASSWORD, title, stands, send)
                        else -> Outcome.Refused(error)
                    }
                }
            }

        /** Which sensor a strong proof of this phone comes from. A phone with both doesn't tell an app which one it was. */
        private fun sensor(): String = SENSORS[lock.biometricLabel.value] ?: EITHER

        private companion object {
            const val FORBIDDEN = 403
            const val EITHER = "biometric"
            val BY_PASSWORD = listOf(StepUpCoordinator.METHOD_PASSWORD)
            val SENSORS = mapOf("Fingerprint" to "fingerprint", "Face Unlock" to "face")

            /** `403 STEP_UP_REQUIRED`, and signing in again is the way. */
            val NetworkError.wantsPassword: Boolean
                get() {
                    val body = (this as? NetworkError.Forbidden)?.body
                    return StepUpCoordinator.METHOD_PASSWORD in AuthErrorBodyParser.parseStepUp(body)?.methods.orEmpty()
                }
        }
    }

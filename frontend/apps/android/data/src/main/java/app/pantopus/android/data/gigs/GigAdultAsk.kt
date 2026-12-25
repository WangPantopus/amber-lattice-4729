package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.money.MoneyRepository
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Posting, bidding on and taking a task are for people 18 and older. When the server has no answer yet it refuses with
 * 403 `ADULT_CONFIRM_NEEDED`; this asks once ("Are you 18 or older?", drawn over every screen by `GigAdultAskHost`),
 * saves the answer (the one Pulse, Moments and money between people use) and sends the request again. "Not now", and
 * any other refusal, reaches the caller as before. The web asks the same (`askingAdult.ts`), and the iPhone
 * (`GigAdultAsk.swift`).
 */
@Singleton
class GigAdultAsk
    @Inject
    constructor(
        private val money: MoneyRepository,
    ) {
        /** The server's sentence, waiting for an answer. */
        class Question(val message: String) {
            internal val answer = CompletableDeferred<Boolean>()
        }

        private val _question = MutableStateFlow<Question?>(null)

        /** The question to show, or null. */
        val question: StateFlow<Question?> = _question.asStateFlow()

        fun answer(adult: Boolean) {
            _question.value?.answer?.complete(adult)
        }

        internal suspend fun <T> asking(send: suspend () -> NetworkResult<T>): NetworkResult<T> {
            val first = send()
            if (first !is NetworkResult.Failure || first.error.serverCode != ADULT_CONFIRM_NEEDED) return first
            val question = Question(first.error.message)
            // One question at a time: a second request waiting on the same answer keeps its refusal.
            if (!_question.compareAndSet(null, question)) return first
            val adult =
                try {
                    question.answer.await()
                } finally {
                    _question.value = null
                }
            if (!adult) return first
            return when (val saved = money.adultConfirm()) {
                is NetworkResult.Success -> send()
                is NetworkResult.Failure -> saved
            }
        }

        /** The same question for an answer that names it instead of refusing: true once they said yes and it is saved. */
        internal suspend fun confirmed(message: String): Boolean {
            val question = Question(message)
            if (!_question.compareAndSet(null, question)) return false
            val adult =
                try {
                    question.answer.await()
                } finally {
                    _question.value = null
                }
            return adult && money.adultConfirm() is NetworkResult.Success
        }

        internal companion object {
            const val ADULT_CONFIRM_NEEDED = "ADULT_CONFIRM_NEEDED"
        }
    }

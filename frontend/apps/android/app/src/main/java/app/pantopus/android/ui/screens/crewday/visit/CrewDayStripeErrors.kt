package app.pantopus.android.ui.screens.crewday.visit

import com.stripe.android.core.exception.AuthenticationException
import com.stripe.android.core.exception.InvalidRequestException
import com.stripe.android.core.exception.LocalStripeException
import com.stripe.android.core.exception.RateLimitException
import com.stripe.android.core.exception.StripeException
import com.stripe.android.exception.CardException
import timber.log.Timber

/**
 * What a visit's page says where Stripe answers with an error, in one place. Stripe's words are for the person only where they are about the
 * card itself. That nothing was taken is said only where Stripe refused the request as such; what became of anything else our server says.
 */
internal object CrewDayStripeErrors {
    const val NOT_APPROVED = "This wasn't approved with your bank. Try again or use another card."
    const val CARD_NOT_SAVED = "Your card couldn't be saved. Try again or use another card."
    const val UNSEEN = "We couldn't see how this ended. Close this visit and open it again before you try again."
    private const val BANK_NOT_LINKED = "Your bank account wasn't linked. Nothing changed, and your card still stands."
    const val BANK_NOT_CHECKED = "Your bank account couldn't be checked just now."
    private const val NOT_CHECKED = "Your card couldn't be checked just now. Nothing was taken. Please try again."
    private const val CARD_LATER = "We couldn't save your card just now. Please try again."

    private enum class Kind { Card, NotApproved, Unseen, Turned, Unknown }

    /** The bank's page for a payment. Without words: only our server knows. */
    fun atBank(error: Throwable): CrewDayCardResult.Refused =
        CrewDayCardResult.Refused(
            when (kindOf(error)) {
                Kind.Card -> error.message?.takeIf(String::isNotBlank) ?: NOT_APPROVED
                Kind.NotApproved -> NOT_APPROVED
                Kind.Unseen -> UNSEEN
                Kind.Turned -> NOT_CHECKED
                // How the kit itself tells that the approval failed. True once our server has said that the payment didn't go through.
                Kind.Unknown -> NOT_APPROVED.takeIf { error is LocalStripeException }
            },
        )

    /** The form that only saves a card: no payment hangs on it. */
    fun atForm(error: Throwable): CrewDayCardResult.Refused =
        CrewDayCardResult.Refused(
            when (kindOf(error)) {
                Kind.Card -> error.message?.takeIf(String::isNotBlank) ?: CARD_NOT_SAVED
                Kind.NotApproved -> CARD_NOT_SAVED
                Kind.Unseen -> UNSEEN
                Kind.Turned -> NOT_CHECKED
                Kind.Unknown -> CARD_LATER
            },
        )

    /** The page that links a bank account. The card stays what pays. */
    fun bankNotLinked(error: Throwable): String = BANK_NOT_LINKED.also { kindOf(error) }

    private fun kindOf(error: Throwable): Kind {
        val said = (error as? StripeException)?.stripeError
        val code = said?.code.orEmpty()
        // Never Stripe's message: it can hold a part of a key.
        Timber.w("Stripe at a visit: %s, type %s, code %s", error.javaClass.simpleName, said?.type, code)
        return when {
            code.endsWith("_authentication_failure") -> Kind.NotApproved
            code.endsWith("_unexpected_state") -> Kind.Unseen
            said?.type in ABOUT_THE_CARD || error is CardException -> Kind.Card
            said?.type in TURNED_AWAY || (said?.type == null && error.isTurnedAway) -> Kind.Turned
            else -> Kind.Unknown
        }
    }

    private val Throwable.isTurnedAway: Boolean
        get() = this is AuthenticationException || this is RateLimitException || this is InvalidRequestException

    private val ABOUT_THE_CARD = setOf("card_error", "validation_error")
    private val TURNED_AWAY = setOf("authentication_error", "rate_limit_error", "invalid_request_error")
}

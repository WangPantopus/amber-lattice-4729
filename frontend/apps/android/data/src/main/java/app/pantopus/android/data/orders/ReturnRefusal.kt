package app.pantopus.android.data.orders

import app.pantopus.android.data.api.net.NetworkError
import org.json.JSONObject

private const val CONFLICT = 409
private const val TIMED_OUT = 408
private const val UNAVAILABLE = 503
private val SAID_NO = 400..499

/** The server said no in words about a return ([carriedOrder]: the order came with it); anything else may have gone through. */
fun NetworkError.refusesReturn(carriedOrder: Boolean): Boolean =
    ((code ?: 0) in SAID_NO && code != TIMED_OUT) || (code == UNAVAILABLE && carriedOrder)

/** A refusal of 409 can also answer a request that went through already: the order is read again then. */
val NetworkError.isReturnConflict: Boolean get() = code == CONFLICT

/** The server's own sentence, also with a 503; [fallback] when it sent none. */
fun NetworkError.returnWords(fallback: String): String {
    val unavailable = (this as? NetworkError.Server)?.takeIf { it.code == UNAVAILABLE }?.body
    val said = unavailable?.let { runCatching { JSONObject(it).opt("error") as? String }.getOrNull() }
    return said?.takeIf { it.isNotBlank() && ' ' in it } ?: commerceProblem(fallback).message
}

/** Whether what was sent may have gone through all the same: nobody said no to it. */
fun NetworkError.mayHaveGone(carriedOrder: Boolean): Boolean = !refusesReturn(carriedOrder) || isReturnConflict

/**
 * What to say after a return's call: nothing where it [worked]. Otherwise the server's own words for a no; [notSent] where the
 * order was read and shows it didn't go ([read]), and [unsure] where it couldn't be read.
 */
fun NetworkError?.returnProblem(
    worked: Boolean,
    carriedOrder: Boolean,
    read: Boolean,
    notSent: String,
    unsure: String,
): String? =
    when {
        worked -> null
        this != null && refusesReturn(carriedOrder) -> returnWords(notSent)
        read -> notSent
        else -> unsure
    }

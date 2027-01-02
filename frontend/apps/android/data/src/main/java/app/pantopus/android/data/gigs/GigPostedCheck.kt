package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.gigs.AlreadyPostedDto
import app.pantopus.android.data.api.models.gigs.GigPostedResponse
import app.pantopus.android.data.api.models.gigs.MagicPostGigDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult

/** What is known of a form that was sent and got no answer. It stays with the form: later it can't be found out. */
enum class GigFormReply {
    /** Nothing yet. */
    Waiting,

    /** The server keeps the ids and has no such task: sent again, it is one task. */
    NotThere,

    /** It went to a server that doesn't keep the ids. This stays, also once a newer one would say there is no such task. */
    Unknowable,
}

/** Whether a form's task is there already. */
sealed interface GigFound {
    data class Posted(
        val gig: MagicPostGigDto,
        val before: AlreadyPostedDto,
    ) : GigFound

    data object SafeToSend : GigFound

    /** Only the person can find out, in My tasks. */
    data object Unknown : GigFound
}

data class GigPostedCheck(
    val found: GigFound,
    val reply: GigFormReply?,
) {
    companion object {
        fun of(
            answer: NetworkResult<GigPostedResponse>,
            reply: GigFormReply?,
        ): GigPostedCheck =
            when (answer) {
                is NetworkResult.Success -> read(answer.data, reply)
                is NetworkResult.Failure ->
                    when {
                        reply == GigFormReply.NotThere -> GigPostedCheck(GigFound.SafeToSend, reply)
                        answer.error is NetworkError.NotFound -> GigPostedCheck(GigFound.Unknown, GigFormReply.Unknowable)
                        else -> GigPostedCheck(GigFound.Unknown, reply)
                    }
            }

        private fun read(
            answer: GigPostedResponse,
            reply: GigFormReply?,
        ): GigPostedCheck {
            val gig = answer.gig
            val before = answer.alreadyPosted
            return when {
                answer.posted && gig != null && before != null -> GigPostedCheck(GigFound.Posted(gig, before), null)
                answer.posted || reply == GigFormReply.Unknowable -> GigPostedCheck(GigFound.Unknown, reply)
                else -> GigPostedCheck(GigFound.SafeToSend, GigFormReply.NotThere)
            }
        }
    }
}

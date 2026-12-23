package app.pantopus.android.data.profile

import android.net.Uri
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The way back from a link's site (`pantopus://link-proof?piece=…&link=…&ticket=…`), from `MainActivity` to the piece
 * editor that is open on that piece. It waits here while Android brings back an app it had stopped behind the browser.
 *
 * Any app can send this address. It proves nothing by itself: the ticket works once, for the one link it was made for,
 * and only for the person who started, and the server checks all three.
 */
object LinkProofReturns {
    data class Return(
        val pieceId: String,
        val linkId: String,
        /** Empty when the sign-in ran out or was already used: the server then says so. */
        val ticket: String,
        val at: Long = SystemClock.elapsedRealtime(),
    )

    /** As long as the server keeps a sign-in. */
    private const val KEPT_MS = 10 * 60 * 1000L
    private val ID = Regex("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
    private val TICKET = Regex("[A-Za-z0-9_-]{1,64}")

    private val _waiting = MutableStateFlow<Return?>(null)
    val waiting: StateFlow<Return?> = _waiting.asStateFlow()

    fun isReturn(uri: Uri): Boolean = uri.scheme.equals("pantopus", true) && uri.host.equals("link-proof", true)

    fun deliver(uri: Uri) {
        val piece = uri.getQueryParameter("piece")?.takeIf(ID::matches) ?: return
        val link = uri.getQueryParameter("link")?.takeIf(ID::matches) ?: return
        _waiting.value = Return(piece.lowercase(), link.lowercase(), uri.getQueryParameter("ticket")?.takeIf(TICKET::matches).orEmpty())
    }

    /** Whether [back] is a return for this piece. One for another piece waits for that piece's editor, or is replaced. */
    fun isFor(
        back: Return?,
        pieceId: String?,
    ): Boolean = back != null && pieceId != null && back.pieceId == pieceId.lowercase()

    /** The return for this piece, handed out once; null when there is none. */
    fun take(pieceId: String): Return? {
        val found = _waiting.value?.takeIf { it.pieceId == pieceId.lowercase() } ?: return null
        if (!_waiting.compareAndSet(found, null)) return null
        return found.takeIf { SystemClock.elapsedRealtime() - it.at < KEPT_MS }
    }
}

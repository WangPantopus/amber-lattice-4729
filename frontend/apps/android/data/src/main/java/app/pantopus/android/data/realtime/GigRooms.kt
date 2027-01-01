package app.pantopus.android.data.realtime

import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Who follows a task live. The task's own page, Compare bids and a bid's page share one room on the server, and the one that
 * is left closes only after the next has opened: the room is left with the last of them, not with the first.
 */
@Singleton
class GigRooms
    @Inject
    constructor(
        private val socket: SocketManager,
    ) {
        private val inside = mutableMapOf<String, Int>()

        @Synchronized
        fun enter(gigId: String) {
            inside[gigId] = (inside[gigId] ?: 0) + 1
        }

        /** Asked for on every connection: the server forgets rooms with the old one. */
        fun join(gigId: String) = socket.emit("gig:join", JSONObject().put("gigId", gigId))

        @Synchronized
        fun leave(gigId: String) {
            val left = (inside[gigId] ?: 1) - 1
            if (left > 0) {
                inside[gigId] = left
            } else {
                inside.remove(gigId)
                socket.emit("gig:leave", JSONObject().put("gigId", gigId))
            }
        }
    }

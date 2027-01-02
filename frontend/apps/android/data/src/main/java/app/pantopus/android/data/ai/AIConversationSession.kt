package app.pantopus.android.data.ai

import javax.inject.Inject
import javax.inject.Singleton

/**
 * App-session memory for the Pantopus AI thread's conversation id. The id
 * arrives on the SSE stream ([AIChatStreamEvent.Conversation]) and must
 * outlive the conversation screen's ViewModel so reopening the AI thread
 * continues the same backend conversation instead of forking a new one.
 * It is kept with the account it belongs to, as iOS keys its store by user:
 * after signing out and into another account in the same app process, that
 * account restores its own latest conversation instead of asking for this one.
 */
@Singleton
class AIConversationSession
    @Inject
    constructor() {
        /** Last conversation id yielded by the AI chat stream, if any. */
        @Volatile
        var conversationId: String? = null
            private set

        private val conversations = mutableMapOf<String, String>()
        private val freshStarts = mutableSetOf<String>()

        /** The conversation [owner] has open in this app session; another account's, or place's, is never handed out. */
        @Synchronized
        fun conversationIdFor(owner: String): String? = conversations[owner]

        /** Remember [id] as [owner]'s conversation. */
        @Synchronized
        fun setConversation(
            id: String,
            owner: String,
        ) {
            conversationId = id
            conversations[owner] = id
            freshStarts -= owner
        }

        /** "New chat": reopening the thread must not resume [owner]'s previous conversation. */
        @Synchronized
        fun startFresh(owner: String) {
            if (conversationId == conversations.remove(owner)) conversationId = null
            freshStarts += owner
        }

        @Synchronized
        fun startedFresh(owner: String): Boolean = owner in freshStarts

        companion object {
            /** Whose conversation it is: the person's own, or theirs inside one business. Each is kept apart. */
            fun owner(
                userId: String,
                businessId: String?,
            ): String = if (businessId == null) userId else "$userId|business|$businessId"
        }
    }

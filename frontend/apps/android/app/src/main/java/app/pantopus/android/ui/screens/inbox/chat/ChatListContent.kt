@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.chat

import androidx.compose.runtime.Immutable
import app.pantopus.android.core.LaunchFeatures

/** Filter-tab key. */
enum class ChatFilter(val key: String, val label: String) {
    All("all", "All"),
    Unread("unread", "Unread"),
    Gigs("gigs", "Gigs"),
    Market("market", "Market"),
    ;

    /** Launch cut (2026-09-27): the Gigs (#4) and Market (#3) filters are hidden for the first launch. */
    val isLaunchAvailable: Boolean
        get() =
            when (this) {
                Gigs -> LaunchFeatures.openGigs
                Market -> LaunchFeatures.marketplace
                All, Unread -> true
            }

    companion object {
        fun fromKey(key: String): ChatFilter = entries.firstOrNull { it.key == key } ?: All

        /** The filter tabs the first launch shows. */
        val launchEntries: List<ChatFilter>
            get() = entries.filter { it.isLaunchAvailable }
    }
}

/** Filter-tab entry the view renders. */
@Immutable
data class ChatFilterTab(
    val filter: ChatFilter,
    val badgeCount: Int? = null,
)

/** Top-level render state for the chat list. */
sealed interface ChatListUiState {
    data object Loading : ChatListUiState

    data object Empty : ChatListUiState

    /**
     * [emptyFilter] is set when a filter other than All has no matches; [rows]
     * then hold only the Pantopus AI row.
     */
    data class Loaded(
        val rows: List<ConversationRowContent>,
        val emptyFilter: ChatFilter? = null,
    ) : ChatListUiState

    data class Error(val message: String) : ChatListUiState
}

/** Something done on a row that the server refused: what didn't happen, and why or what to do. */
@Immutable
data class ChatListActionError(
    val title: String,
    val message: String,
)

@Immutable
data class ChatListPaging(
    val hasMore: Boolean = false,
    val loading: Boolean = false,
    val error: String? = null,
)

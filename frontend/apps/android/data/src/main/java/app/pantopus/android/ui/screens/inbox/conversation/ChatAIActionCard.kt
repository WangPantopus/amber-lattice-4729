@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.runtime.Immutable
import app.pantopus.android.data.ai.AIActionAllowlist
import java.time.Instant

/** A label and value row on an action card ("When" · "Sat, Oct 24 · 10:00–11:30 AM"). */
@Immutable
data class ChatAICardLine(
    val label: String,
    val value: String,
)

/**
 * One request a card button sends, exactly as the server built it (AI assistant phase 1 contract, section 4.2).
 * The app checks it against its allowlist before sending and never changes it, apart from the
 * `{{response.…}}` placeholders of a follow-up request.
 */
@Immutable
data class ChatAICardRequest(
    /** Upper case: `POST`, `PATCH`, `PUT` or `DELETE`. */
    val method: String,
    val path: String,
    /** The JSON object body as text, sent as is; null sends `{}`. */
    val body: String? = null,
    val headers: Map<String, String> = emptyMap(),
)

/** A button on an action card, or on one of its rows. */
@Immutable
data class ChatAICardAction(
    val id: String,
    val label: String,
    /** `primary`, `secondary` or `destructive`. */
    val style: String,
    /** Null when the server's request couldn't be read; the card then says it can't be used. */
    val request: ChatAICardRequest?,
    /** Sent only after [request] succeeds (a repeating task's repeat). */
    val then: ChatAICardRequest? = null,
    val doneLabel: String? = null,
    /** Opens with the deep-link router once done; may hold `{{response.…}}` placeholders. */
    val doneLink: String? = null,
)

/** One row with its own buttons, such as a person asking to join a plan. */
@Immutable
data class ChatAICardItem(
    val id: String,
    val title: String,
    val lines: List<ChatAICardLine> = emptyList(),
    val actions: List<ChatAICardAction> = emptyList(),
)

/** Where one set of buttons stands: the card's own ([ChatAIActionCard.CARD_SCOPE]) or a row's. */
sealed interface ChatAICardRun {
    val actionId: String

    data class Running(override val actionId: String) : ChatAICardRun

    data class Done(
        override val actionId: String,
        /** The finished screen to open ("Open"), already filled in. */
        val link: String? = null,
        /** Why a follow-up step didn't happen ("The repeat wasn't set."). */
        val note: String? = null,
    ) : ChatAICardRun

    /** The server's message, or why the card can't be sent; the buttons stay usable. */
    data class Failed(
        override val actionId: String,
        val message: String,
        /** The card doesn't hold any more: it ran out, was used, or what it was about changed. */
        val isOver: Boolean = false,
    ) : ChatAICardRun
}

/**
 * An action card: what the assistant filled in, with buttons that send it through an endpoint the app
 * already uses after one tap (contract section 4). [runs] says how each set of buttons went; it is
 * keyed by [CARD_SCOPE] for the card's own buttons, [FEWER_SCOPE] for "Fewer like this" and by a row's
 * id for that row's.
 */
@Immutable
data class ChatAIActionCard(
    /** The server's card id (a UUID, also the idempotency key the request carries). */
    val id: String,
    /** `plan_create`, `home_task`, … */
    val card: String,
    val title: String,
    val lines: List<ChatAICardLine> = emptyList(),
    val warnings: List<String> = emptyList(),
    val expiresAt: Instant? = null,
    val actions: List<ChatAICardAction> = emptyList(),
    val items: List<ChatAICardItem> = emptyList(),
    val runs: Map<String, ChatAICardRun> = emptyMap(),
    /** "Not now", on this phone or another of the person's (AI assistant phase 3 contract §4.4). */
    val dismissed: Boolean = false,
    /** The server's state says it expired with nothing done, whatever this phone's clock says (phase 3 §4.3). */
    val expiredOnServer: Boolean = false,
    /** On a card that starts something of the deal agent's. */
    val deal: ChatAIDealCard? = null,
    /** One short sentence of the assistant's under such a card. */
    val note: String? = null,
) {
    /** A request is in flight: every button on the card waits for it. */
    val isRunning: Boolean
        get() = runs.values.any { it is ChatAICardRun.Running }

    /**
     * "Fewer like this", among the own buttons of a nudge's card or the brief's last card. It stands apart from the
     * card's other buttons: it works until it's used, after they went through and past [expiresAt] too, and using it
     * leaves them as they are.
     */
    val fewerLikeThis: ChatAICardAction?
        get() = actions.firstOrNull { AIActionAllowlist.isFewerLikeThis(it.request) }

    /** The card's own buttons but "Fewer like this". */
    val otherActions: List<ChatAICardAction>
        get() = actions.filterNot { AIActionAllowlist.isFewerLikeThis(it.request) }

    /** A nudge with nothing to do but "Fewer like this": an expired one has lost nothing. */
    val hasOnlyFewerLikeThis: Boolean
        get() = fewerLikeThis != null && otherActions.isEmpty() && items.all { it.actions.isEmpty() }

    /** The card's own button (but "Fewer like this") went through, or every row's did on a card that has only rows. */
    val isFinished: Boolean
        get() =
            runs[CARD_SCOPE] is ChatAICardRun.Done ||
                ((otherActions.isEmpty() || card == VISIT_MOVES) && items.isNotEmpty() && items.all { runs[it.id] is ChatAICardRun.Done })

    /** Several visits: "Ask all" went through, so the rows' own buttons, which do the same, are put away. */
    val allAsked: Boolean
        get() = card == VISIT_MOVES && runs[CARD_SCOPE] is ChatAICardRun.Done

    /** And the other way round: every row was asked on its own. */
    val eachAsked: Boolean
        get() = card == VISIT_MOVES && isFinished && !allAsked

    fun isExpired(now: Instant = Instant.now()): Boolean = expiredOnServer || expiresAt?.isBefore(now) == true

    /** Where [action], one of [scope]'s buttons, runs: "Fewer like this" in [FEWER_SCOPE], any other in [scope]. */
    fun runScope(
        scope: String,
        action: ChatAICardAction,
    ): String = if (scope == CARD_SCOPE && AIActionAllowlist.isFewerLikeThis(action.request)) FEWER_SCOPE else scope

    /**
     * Whether a tap can go out: nothing in flight, the card not put away, and that set of buttons neither done nor
     * past [expiresAt]. "Fewer like this" goes out until it has been used.
     */
    fun canRun(
        scope: String,
        action: ChatAICardAction,
    ): Boolean {
        val runScope = runScope(scope, action)
        if (isRunning || dismissed || runs[runScope] is ChatAICardRun.Done) return false
        return runScope == FEWER_SCOPE || !isExpired()
    }

    companion object {
        const val CARD_SCOPE = "card"

        /** "Fewer like this", apart from the card's other buttons. */
        const val FEWER_SCOPE = "card.fewer"

        /** Asking the customers of several visits about a new time, all at once or one by one. */
        private const val VISIT_MOVES = "visit_moves"
    }
}

/** A button under a reply that opens a screen of the app (contract section 5). */
@Immutable
data class ChatAILink(
    val label: String,
    val url: String,
) {
    /**
     * "Verify it's me": the server puts it under a reply that couldn't look into Mail or the Wallet before the identity
     * check. It opens no screen: the thread runs the check and asks the question again. Mirrors iOS `asksIdentity`.
     */
    val asksIdentity: Boolean get() = url == VERIFY_IDENTITY_URL

    companion object {
        const val PICKUP_SEARCH_URL = "pantopus://pickup"
        const val VERIFY_IDENTITY_URL = "pantopus://assistant/verify"
    }
}

/** What an assistant reply's action cards and link buttons do; threaded from the screen to each reply. */
class ChatAIReplyActions(
    /** A card button: the card, its scope ([ChatAIActionCard.CARD_SCOPE] or a row's id) and the button. */
    val onAction: (ChatAIDraftCard, String, ChatAICardAction) -> Unit = { _, _, _ -> },
    /** "Not now". */
    val onDismiss: (ChatAIDraftCard) -> Unit = {},
    /** Opens an app link (a link button or a done card's Open) with the deep-link router. */
    val onOpenLink: (String) -> Unit = {},
    /** True when the app can open the link; links it can't open show no button. */
    val canOpen: (String) -> Boolean = { false },
    /** "Verify it's me": the identity check, then the question again. */
    val onVerifyIdentity: () -> Unit = {},
    /** Moments are on for the person: off, a drafted Moment keeps its words but has nothing to open. */
    val momentsOn: Boolean = true,
    /** Christmas cards are over for the year: a drafted one says so in place of its button. */
    val christmasOver: Boolean = false,
    /** An idea's "Change my ask": these words go back in the box, or with none the question the card answers. */
    val onChangeAsk: (cardId: String, words: String?) -> Unit = { _, _ -> },
)

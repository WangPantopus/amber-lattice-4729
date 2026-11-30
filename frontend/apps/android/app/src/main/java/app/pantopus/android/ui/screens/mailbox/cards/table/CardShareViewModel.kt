@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.data.profile.ProfileInsightsRepository
import app.pantopus.android.ui.components.InviteLinks
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * What the share sheet asks the server: the person's invite code for the card's page link, so a sign-up from it credits
 * them, and a count of what got shared. Nothing about the card's note or names leaves the phone.
 */
@HiltViewModel
class CardShareViewModel
    @Inject
    constructor(
        private val insights: ProfileInsightsRepository,
        private val cards: HolidayCardsRepository,
    ) : ViewModel() {
        /** "Public link" as changed in this sheet, by card id; until then the card's own ([CardOnTable.publicLink]). */
        private val changedPublicIds = MutableStateFlow<Map<String, String?>>(emptyMap())
        val publicChanges: StateFlow<Map<String, String?>> = changedPublicIds.asStateFlow()

        /** The card's public link id while it's public; null while private. */
        fun publicIdFor(card: CardOnTable): String? {
            val link = card.publicLink ?: return null
            val changed = changedPublicIds.value
            return if (changed.containsKey(link.cardId)) changed[link.cardId] else link.publicId
        }

        /**
         * Lets anyone with the link read your card (its words and first name on its page), or makes it private again
         * (founder, 2026-11-29: Christmas cards can be public, private by default). True when the server took it.
         */
        suspend fun setPublic(
            card: CardOnTable,
            on: Boolean,
        ): Boolean {
            val link = card.publicLink ?: return false
            val result = cards.setPublic(link.cardId, on)
            if (result !is NetworkResult.Success) return false
            changedPublicIds.update { it + (link.cardId to result.data.publicId) }
            return true
        }

        /**
         * `{web}/cards/{slug}?ref={invite code}`; a sealed card must not give away its picture, so its link is `/cards`.
         * A card its sender made public links to its own page, `?card={public id}`, which shows its words.
         */
        suspend fun cardPageLink(card: CardOnTable): String {
            val code = insights.inviteCodeStored().data?.inviteCode?.takeIf { it.isNotBlank() }
            val slug = card.slug?.takeIf { !card.sealed && it.isNotBlank() }
            val path = slug?.let { "/cards/${Uri.encode(it)}" } ?: "/cards"
            val query =
                listOfNotNull(
                    publicIdFor(card)?.takeIf { slug != null }?.let { "card=$it" },
                    code?.let { "ref=${Uri.encode(it)}" },
                )
            return InviteLinks.publicPageUrl(path + if (query.isEmpty()) "" else "?" + query.joinToString("&"))
        }

        /** The picture's share video, or null while the server has none. A sealed card never asks. */
        suspend fun shareVideoUrl(card: CardOnTable): String? = if (card.sealed) null else cards.shareVideoUrl(card.design)

        /** Tells the server's counts what was shared, if it can; a failure here never gets in the way. */
        fun shared(
            design: String,
            kind: String,
            format: String,
            withNote: Boolean,
        ) {
            viewModelScope.launch { cards.cardShared(design, kind, format, withNote) }
        }
    }

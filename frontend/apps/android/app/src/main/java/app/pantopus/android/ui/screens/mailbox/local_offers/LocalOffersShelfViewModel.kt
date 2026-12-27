@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.EarnSummaryDto
import app.pantopus.android.data.api.models.mailoffers.LocalOfferItemDto
import app.pantopus.android.data.api.models.mailoffers.LocalOffersShelfDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.data.mailoffers.MailOffersRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Wave E: the Home drawer's "Local Offers" shelf, as the Mailbox last read it with the drawer's first Incoming page.
 * When a piece is opened, clipped, used or taken off, or the household's settings change, the shelf alone is read
 * again. The rewards summary is asked for only while there is a shelf, and shows only when the server answers it. What the
 * person saved is one line under it, read while the switch is on and again once a coupon was used.
 */
@HiltViewModel
class LocalOffersShelfViewModel
    @Inject
    constructor(
        private val mailbox: MailboxRepository,
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val removed = MutableStateFlow<Set<String>>(emptySet())

        /** Null while the switch is off, the household turned offers off, or nothing is on the shelf. */
        val shelf: StateFlow<LocalOffersShelfDto?> =
            combine(mailbox.localOffersShelf, removed) { shown, gone -> shown?.without(gone) }
                .stateIn(viewModelScope, SharingStarted.Eagerly, mailbox.localOffersShelf.value)

        private val _problem = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** Why a piece couldn't be taken off. */
        val problem: SharedFlow<String> = _problem.asSharedFlow()

        /** The shelf's ×: the piece leaves at once, and comes back if the server couldn't take it off. */
        fun remove(item: LocalOfferItemDto) {
            if (item.deliveryId in removed.value) return
            removed.update { it + item.deliveryId }
            viewModelScope.launch {
                val answer = offers.dismiss(item.deliveryId, stopBusiness = false)
                if (answer is NetworkResult.Failure) {
                    removed.update { it - item.deliveryId }
                    _problem.emit(answer.error.moneyMessage("Couldn't remove that offer. Try again."))
                }
            }
        }

        /** A piece was on screen, for the business's totals. */
        fun shown(deliveryId: String) = offers.noteOnScreen(deliveryId)

        private val _earn = MutableStateFlow<EarnSummaryDto?>(null)

        /** Tier E3: the rewards summary; null (and nothing drawn) unless `GET …/earn/summary` answers. */
        val earn: StateFlow<EarnSummaryDto?> = _earn.asStateFlow()

        private val _on = MutableStateFlow(false)

        /** `business_mail_campaigns` is on for the person: the Mailbox's menu then offers the household's offer settings. */
        val on: StateFlow<Boolean> = _on.asStateFlow()

        private val _savedLine = MutableStateFlow<String?>(null)

        /** "You saved $86.40 this year": leads to the person's own savings; null until something was saved. */
        val savedLine: StateFlow<String?> = _savedLine.asStateFlow()

        /** Reads the switch again, and what was saved while it is on; a switch that can't be read stays as it was. */
        fun readSwitch() {
            viewModelScope.launch {
                offers.campaignsOn()?.let { _on.value = it }
                if (_on.value) readSavings() else _savedLine.value = null
            }
        }

        /** A failure says nothing and changes nothing. */
        private suspend fun readSavings() {
            (offers.savings() as? NetworkResult.Success)?.let { _savedLine.value = it.data.line }
        }

        init {
            readSwitch()
            viewModelScope.launch { offers.offerUsed.collect { readSavings() } }
            viewModelScope.launch { offers.shelfChanged.collect { mailbox.refreshLocalOffersShelf() } }
            viewModelScope.launch {
                mailbox.localOffersShelf.collect { shown -> _earn.value = if (shown == null) null else offers.earnSummary() }
            }
        }
    }

private fun LocalOffersShelfDto.without(gone: Set<String>): LocalOffersShelfDto {
    if (gone.isEmpty()) return this
    val left = items.filter { it.deliveryId !in gone }
    return if (left.size == items.size) this else copy(count = left.size, unreadCount = left.count { it.unread }, items = left)
}

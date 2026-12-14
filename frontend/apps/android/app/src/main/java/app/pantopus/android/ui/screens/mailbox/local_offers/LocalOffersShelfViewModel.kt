@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.EarnSummaryDto
import app.pantopus.android.data.api.models.mailoffers.LocalOffersShelfDto
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.data.mailoffers.MailOffersRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Wave E: the Home drawer's "Local Offers" shelf, as the Mailbox last read it with the drawer's first Incoming page.
 * When a piece is opened, clipped, used or taken off, or the household's settings change, the shelf alone is read
 * again. The rewards summary is asked for only while there is a shelf, and shows only when the server answers it.
 */
@HiltViewModel
class LocalOffersShelfViewModel
    @Inject
    constructor(
        private val mailbox: MailboxRepository,
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        /** Null while the switch is off, the household turned offers off, or nothing is on the shelf. */
        val shelf: StateFlow<LocalOffersShelfDto?> = mailbox.localOffersShelf

        private val _earn = MutableStateFlow<EarnSummaryDto?>(null)

        /** Tier E3: the rewards summary; null (and nothing drawn) unless `GET …/earn/summary` answers. */
        val earn: StateFlow<EarnSummaryDto?> = _earn.asStateFlow()

        private val _on = MutableStateFlow(false)

        /** `business_mail_campaigns` is on for the person: the Mailbox's menu then offers the household's offer settings. */
        val on: StateFlow<Boolean> = _on.asStateFlow()

        /** Reads the switch again: one that couldn't be read when the Mailbox opened read as off. */
        fun readSwitch() {
            viewModelScope.launch { _on.value = offers.campaignsOn() }
        }

        init {
            readSwitch()
            viewModelScope.launch { offers.shelfChanged.collect { mailbox.refreshLocalOffersShelf() } }
            viewModelScope.launch {
                mailbox.localOffersShelf.collect { shown -> _earn.value = if (shown == null) null else offers.earnSummary() }
            }
        }
    }

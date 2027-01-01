@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.InboxOfferDto
import app.pantopus.android.data.api.models.deals.OfferControlDto
import app.pantopus.android.data.api.models.deals.OfferInboxDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.AudienceLabel
import app.pantopus.android.ui.screens.deals.BigPrice
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.WhyThisOne
import app.pantopus.android.ui.screens.deals.cardFrom
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class PrivateOfferUi(
    val inbox: OfferInboxDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** The kind of the button that is asked about once more, and of the one whose answer is on its way. */
    val asking: String? = null,
    val working: String? = null,
    /** Right after a step the buttons rest. */
    val held: Boolean = false,
    val problem: String? = null,
    /** What a step did, once the server said so or the list shows it. */
    val said: String? = null,
) {
    override fun toString(): String = "PrivateOfferUi"
}

/**
 * One offer on a private match, for its owner (docs/product/deal-agent/08-private-matches-contract.md, section 5). Its buttons are
 * the server's, and each answer goes exactly where the server says.
 */
@HiltViewModel
class PrivateOfferViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val thing: ThingRefDto = saved.thing()
        val offerId: String = checkNotNull(saved[OFFER_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(PrivateOfferUi())
        val ui: StateFlow<PrivateOfferUi> = _ui.asStateFlow()

        /** The offer as it stood when its question opened. */
        private var askedAbout: String? = null

        fun load() {
            if (_ui.value.working != null) return
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch { read() }
        }

        private suspend fun read(): OfferInboxDto? =
            when (val answer = items.inbox(thing)) {
                is NetworkResult.Success -> {
                    _ui.update { it.copy(inbox = answer.data, loading = false, failed = false) }
                    dropStaleQuestion()
                    answer.data
                }
                is NetworkResult.Failure -> {
                    if (answer.error == NetworkError.NotFound) switches.refresh()
                    val gone = answer.error == NetworkError.NotFound
                    _ui.update { it.copy(loading = false, failed = it.inbox == null && !gone, inbox = it.inbox ?: EMPTY.takeIf { gone }) }
                    null
                }
            }

        fun offer(): InboxOfferDto? = _ui.value.inbox?.offers?.firstOrNull { it.id == offerId }

        private val InboxOfferDto.asRead: String get() =
            listOf(
                status,
                totalCents,
                updatedAt,
                // What a yes would agree to is in here: other terms are another offer.
                controls.map { it.send?.body?.json },
            ).joinToString("|")

        fun ask(control: OfferControlDto) {
            if (_ui.value.working != null || _ui.value.held) return
            askedAbout = offer()?.asRead
            _ui.update { it.copy(asking = control.kind, problem = null) }
        }

        fun dontAsk() = _ui.update { it.copy(asking = null) }

        /** Another one came under the open question: it closes, and nothing is sent. */
        private fun dropStaleQuestion() {
            if (_ui.value.asking == null || offer()?.asRead == askedAbout) return
            _ui.update { it.copy(asking = null, problem = "This offer has changed. Look at it first.") }
        }

        fun yes() {
            val kind = _ui.value.asking ?: return
            val before = offer() ?: return
            val control = before.controls.firstOrNull { it.kind == kind && it.enabled }
            val send = control?.send
            _ui.update { it.copy(asking = null) }
            if (send == null || _ui.value.working != null) return
            _ui.update { it.copy(working = kind, problem = null, said = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val answer = items.answer(send)
                    val error = (answer as? NetworkResult.Failure)?.error
                    val now = read()
                    val after = now?.offers?.firstOrNull { it.id == offerId }
                    // Only the answer may have been lost: the list as it is now decides.
                    val went = if (kind == OfferControlDto.ACCEPT) after?.isTaken == true else after?.status != before.status
                    val done = answer is NetworkResult.Success || (error?.isUnheard == true && now != null && went)
                    val said = if (done) didWhat(kind, before) else null
                    val problem = if (done) null else error?.takeUnless { it.isUnheard }?.message ?: DealWords.UNHEARD
                    _ui.update { it.copy(working = null, held = true, said = said, problem = problem) }
                    delay(HOLD)
                    _ui.update { it.copy(held = false) }
                }
            }
        }

        private fun didWhat(
            kind: String,
            before: InboxOfferDto,
        ): String =
            when {
                kind == OfferControlDto.ACCEPT && before.totalCents > 0 -> "Accepted. They have a day to pay."
                kind == OfferControlDto.ACCEPT -> "Done. The pickup is booked."
                before.isTaken -> "Acceptance withdrawn."
                else -> "Passed."
            }

        companion object {
            const val OFFER_KEY = "offerId"
            private const val HOLD = 1_500L
            private val EMPTY = OfferInboxDto()
        }
    }

/** One offer on a private match, over the list it is in (41). */
@Composable
fun PrivateOfferSheet(
    onClose: () -> Unit,
    /** The thing's own page, where a note for the pickup is added. */
    onOpenThing: (id: String) -> Unit,
    viewModel: PrivateOfferViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val offer = viewModel.offer()
    val accept = offer?.controls?.firstOrNull { it.kind == OfferControlDto.ACCEPT }
    val decline = offer?.controls?.firstOrNull { it.kind == OfferControlDto.DECLINE }
    val free = !ui.held && ui.working == null && online
    // Nothing is answered here any more: the rest is on the thing's own page.
    val booked = offer?.isBooked == true
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.HandCoins,
                tone = CareTone.Sky,
                title = "An offer",
                subtitle = ui.inbox?.title?.ifBlank { null },
                warning =
                    (ui.problem ?: DealWords.OFFLINE.takeIf { !online } ?: accept?.why)?.let {
                        DecisionFact(
                            PantopusIcon.AlertCircle,
                            it,
                        )
                    },
                primary =
                    accept?.let { DecisionButton(it.label, it.kind, busy = ui.working == it.kind, enabled = free && it.enabled) }
                        ?: DecisionButton("See the pickup", PICKUP).takeIf { booked },
                quiet =
                    listOf(
                        decline?.let { DecisionButton(it.label, it.kind, busy = ui.working == it.kind, enabled = free) }
                            ?: DecisionButton("Close", CLOSE, enabled = ui.working == null),
                    ),
            ),
        onButton = { button ->
            when (button.key) {
                PICKUP -> onOpenThing(viewModel.thing.id)
                else -> offer?.controls?.firstOrNull { it.kind == button.key }?.let(viewModel::ask) ?: onClose()
            }
        },
        onClose = onClose,
        picture = { PrivateOfferBody(ui, offer, viewModel) { onOpenThing(viewModel.thing.id) } },
    )
    val asked = offer?.controls?.firstOrNull { it.kind == ui.asking }
    if (offer != null && asked != null) {
        questionAbout(asked, offer, ui.inbox?.offers.orEmpty()).Dialog(
            viewModel::yes,
            viewModel::dontAsk,
            ends = asked.kind == OfferControlDto.DECLINE,
        )
    }
}

private const val CLOSE = "close"
private const val PICKUP = "pickup"

/** Its pickup is booked. */
private val InboxOfferDto.isBooked: Boolean get() = !isWaiting && controls.isEmpty()

private fun questionAbout(
    control: OfferControlDto,
    offer: InboxOfferDto,
    all: List<InboxOfferDto>,
): Question {
    val others = all.count { it.id != offer.id && it.isWaiting }
    val rest =
        when (others) {
            0 -> ""
            1 -> " The other offer stays until then."
            else -> " The other offers stay until then."
        }
    return when {
        control.kind == OfferControlDto.ACCEPT && offer.totalCents > 0 ->
            Question("Accept the ${offer.price} offer?", "They have a day to pay.$rest", control.label, "Not yet")
        control.kind == OfferControlDto.ACCEPT -> {
            val told = if (others > 0) " Everyone else is told." else ""
            Question("Give it to them?", "That books the pickup.$told", control.label, "Not yet")
        }
        offer.isTaken ->
            Question("Withdraw acceptance?", "They’re told, and can’t pay for it any more. Nothing was charged.", control.label, "Keep it")
        else -> Question("Pass on this offer?", "They’re told that you passed, not why.", control.label, "Keep it")
    }
}

@Composable
private fun PrivateOfferBody(
    ui: PrivateOfferUi,
    offer: InboxOfferDto?,
    viewModel: PrivateOfferViewModel,
    onOpenThing: () -> Unit,
) = Column(Modifier.testTag("privateOffer"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    ui.said?.let { DealCard(it, null, Modifier.testTag("privateOffer.said"), tone = DealTone.Good, live = true) }
    when {
        offer != null -> PrivateOfferFacts(offer, onOpenThing)
        ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
        ui.inbox == null -> CareRowsPlaceholder(rows = 3)
        ui.said == null ->
            DealCard("This offer isn’t here any more.", "It ran out, was withdrawn, or you passed on it.", live = true)
    }
}

@Composable
private fun PrivateOfferFacts(
    offer: InboxOfferDto,
    onOpenThing: () -> Unit,
) {
    val card = offer.card ?: cardFrom(offer.title, null)
    DealGroup {
        AudienceLabel("Private match")
        BigPrice(card.price, card.priceNote, Modifier.testTag("privateOffer.price"))
        DealBadge(offer.badge)
        card.whenLine?.let {
            Text(
                it,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
        }
        offer.whoLine?.let { DealNote(it, Modifier.testTag("privateOffer.who")) }
    }
    // What the card says large isn't repeated in small.
    val rows = offer.rows.filterNot { it.strong || (offer.card != null && it.label in ON_THE_CARD) }
    if (rows.isNotEmpty()) DealRows(rows, Modifier.testTag("privateOffer.rows"))
    offer.money?.let { money ->
        DealGroup {
            DealLabel(DealWords.ONLY_YOU)
            DealRows(money.rows, Modifier.testTag("privateOffer.money"))
        }
    }
    offer.payment?.let { DealCard(it.line, null, tone = if (it.confirmed) DealTone.Info else DealTone.Warn, live = true) }
    WhyThisOne(offer.why, Modifier.testTag("privateOffer.why"))
    offer.noteLine?.let { DealCard(it, null, tone = DealTone.Warn) }
    // Once it is booked this says how it stands ("They asked for another pickup time."). Before that it only repeats the hour.
    offer.line?.takeIf {
        offer.isBooked || card.whenLine == null
    }?.let { DealCard(it, null, Modifier.testTag("privateOffer.line"), live = true) }
    offer.note?.let { DealNote(it, Modifier.testTag("privateOffer.note")) }
    if (!offer.isBooked) {
        DealNoteAction("A note for the pickup is added on its own page.", "Open it", onOpenThing, Modifier.testTag("privateOffer.open"))
    }
}

private val ON_THE_CARD = setOf("Payment total", "Pickup", "Offer expires")

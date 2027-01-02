@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryPersonDto
import app.pantopus.android.data.api.models.orders.DeliveryPhotoDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.LeaveOutLine
import app.pantopus.android.data.api.models.orders.LeaveOutRefundDto
import app.pantopus.android.data.api.models.orders.LeaveOutRequest
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.SealPhotoDto
import app.pantopus.android.data.api.models.orders.ShippingState
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomeLocationProof
import app.pantopus.android.data.orders.AtDoor
import app.pantopus.android.data.orders.DeliveryPhotos
import app.pantopus.android.data.orders.OrderDeliveryRepository
import app.pantopus.android.data.orders.PackedPhoto
import app.pantopus.android.data.orders.PhotoPlace
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.WaitingPhoto
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.screens.compose.listing.ListingPhotoProcessor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

/** An address somebody opened, for the very step of the order it was read at: the customer may change it at the next. */
data class ShownAddress(
    val rev: Int,
    val address: OrderAddressDto? = null,
    /** Why it can't be shown. */
    val failed: String? = null,
) {
    val loading: Boolean get() = address == null && failed == null

    override fun toString(): String = "ShownAddress(rev=$rev, shown=${address != null})"
}

/** What can be asked about an order that is brought. */
enum class DeliveryQuestion { Done, Back, Collected, People, Missing }

/** The question that is open, and the step of the order it was asked at: the answer is for that one. */
data class AskedDelivery(
    val orderId: String,
    val question: DeliveryQuestion,
    val rev: Int,
    /** How often something had been left out of it. */
    val leftOut: Int,
)

/** Something that isn't in it: what was chosen, and what it comes to by the server. */
data class LeavingOut(
    /** How many of each line, by its id. */
    val gone: Map<String, Int> = emptyMap(),
    val amount: LeaveOutRefundDto? = null,
    val problem: String? = null,
    /** Sent, and no answer came: exactly this is sent again. */
    val unsure: SentLeaveOut? = null,
) {
    val lines: List<LeaveOutLine> get() = gone.filterValues { it > 0 }.map { LeaveOutLine(it.key, it.value) }
}

/** With the amount that was shown with it. */
data class SentLeaveOut(
    val request: LeaveOutRequest,
    val amountText: String?,
)

data class OrderDeliveryUi(
    val addresses: Map<String, ShownAddress> = emptyMap(),
    val working: Set<String> = emptySet(),
    val asked: AskedDelivery? = null,
    /** Who on the team can bring an order; null until it was read. */
    val people: List<DeliveryPersonDto>? = null,
    val peopleFailed: String? = null,
    val leaving: LeavingOut = LeavingOut(),
    /** Taken just now, and not marked as delivered yet. */
    val door: DoorPhoto? = null,
    /** What was packed, taken just now, and the number of its seal. */
    val sealing: Sealing? = null,
    /** Photos of the door that the server doesn't have yet, by order, and the one on its way. */
    val photos: Map<String, WaitingPhoto> = emptyMap(),
    val sendingPhoto: String? = null,
) {
    /** The address of [order], while the order is where it was when that was read. */
    fun address(order: BusinessOrderDto): ShownAddress? = addresses[order.id]?.takeIf { it.rev == order.sentRev }
}

/** What the ticket of an order that is brought may ask for, and the address while it is open. */
data class TicketDeliveryActions(
    val address: ShownAddress? = null,
    val showAddress: () -> Unit = {},
    val hideAddress: () -> Unit = {},
    val ask: (DeliveryQuestion) -> Unit = {},
    /** It leaves with this person. */
    val leave: () -> Unit = {},
    /** One that is being cancelled is back at the shop. */
    val broughtBack: () -> Unit = {},
    /** The photo of the door that waits on this phone, and whether it is on its way now. */
    val photo: WaitingPhoto? = null,
    val sendingPhoto: Boolean = false,
    val sendPhoto: () -> Unit = {},
    val dropPhoto: () -> Unit = {},
    /** The photo it was left at the door with. */
    val openPhoto: suspend () -> NetworkResult<DeliveryPhotoDto> = { NetworkResult.Failure(NetworkError.NotFound) },
    /** A photo of what is packed, and the number of the seal. */
    val seal: () -> Unit = {},
    val openSeal: suspend () -> NetworkResult<SealPhotoDto> = { NetworkResult.Failure(NetworkError.NotFound) },
)

/** What the camera was opened for. The phone may close the app behind it, so this is kept: never where anybody lives. */
data class CameraFor(
    val seals: Boolean,
    val of: AtDoor,
    val customer: String,
    /** How often something had been left out of it. */
    val leftOut: Int,
    /** The number of the seal they have to say something of at the door. */
    val toCheck: String?,
    /** When it was sealed last: another seal since is a colleague's. */
    val sealedAt: String?,
) {
    fun kept(): ArrayList<String> =
        arrayListOf(
            "$seals",
            of.orderId,
            of.orderNumber,
            "${of.rev}",
            "${of.trip}",
            of.by.orEmpty(),
            of.leftAt.orEmpty(),
            customer,
            "$leftOut",
            toCheck.orEmpty(),
            sealedAt.orEmpty(),
        )

    companion object {
        fun of(kept: List<String>?): CameraFor? =
            kept?.let {
                runCatching {
                    val next = it.iterator()
                    CameraFor(
                        seals = next.next().toBoolean(),
                        of =
                            AtDoor(
                                orderId = next.next(),
                                orderNumber = next.next(),
                                rev = next.next().toInt(),
                                trip = next.next().toInt(),
                                by = next.next().ifEmpty { null },
                                leftAt = next.next().ifEmpty { null },
                            ),
                        customer = next.next(),
                        leftOut = next.next().toInt(),
                        toCheck = next.next().ifEmpty { null },
                        sealedAt = next.next().ifEmpty { null },
                    )
                }.getOrNull()
            }
    }
}

/** A photo of what was packed, in memory until the server has it with its number. */
class Sealing(
    val shot: CameraFor,
    val jpeg: ByteArray,
    val number: String = "",
    /** The request's own, for this photo with this number: another choice is another request. */
    val requestId: String = UUID.randomUUID().toString(),
    val sending: Boolean = false,
    val problem: String? = null,
) {
    override fun toString(): String = "Sealing(hidden)"
}

/** A photo of an order at the door, in memory until it is marked as delivered. */
class DoorPhoto(
    val shot: CameraFor,
    val jpeg: ByteArray,
    val takenAt: Long,
    val spot: DoorSpot = DoorSpot.NotAsked,
    /** How the seal is, for one that left with a seal. */
    val seal: String? = null,
    val saving: Boolean = false,
    val problem: String? = null,
) {
    fun with(
        spot: DoorSpot = this.spot,
        seal: String? = this.seal,
        saving: Boolean = this.saving,
        problem: String? = this.problem,
    ) = DoorPhoto(shot, jpeg, takenAt, spot, seal, saving, problem)

    override fun toString(): String = "DoorPhoto(hidden)"
}

/** Where it was taken: asked for by a tap, for this photo alone. */
sealed interface DoorSpot {
    data object NotAsked : DoorSpot

    data object Reading : DoorSpot

    class Shared(val latitude: Double, val longitude: Double, val accuracyM: Double?) : DoorSpot

    data class Failed(val why: String) : DoorSpot
}

/**
 * Orders the shop brings itself, on the counter's screen: their steps, where they go, and what isn't in them. Each step names what the ticket
 * showed, so an old screen changes nothing. Where a customer lives is in memory alone, and goes with the step, the screen or the right to it.
 */
@HiltViewModel
class BusinessOrderDeliveryViewModel
    @Inject
    constructor(
        private val deliveries: OrderDeliveryRepository,
        private val orders: StorefrontOrdersRepository,
        private val photos: DeliveryPhotos,
        private val location: HomeLocationProof,
        private val savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(OrderDeliveryUi())
        val ui: StateFlow<OrderDeliveryUi> = _ui.asStateFlow()

        private val _changed = MutableSharedFlow<BusinessOrderDto>(extraBufferCapacity = 8)

        /** An order as the server answered it: the queue takes it over. */
        val changed: SharedFlow<BusinessOrderDto> = _changed.asSharedFlow()

        private val _notices = MutableSharedFlow<OrdersNotice>(extraBufferCapacity = 4)
        val notices: SharedFlow<OrdersNotice> = _notices.asSharedFlow()

        private val _cameras = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** Open the phone's camera now; what for is kept here. */
        val cameras: SharedFlow<Unit> = _cameras.asSharedFlow()

        /** Sent without an answer, by order: for as long as this screen is there. What it leaves behind, the server finishes. */
        private val unsettled = mutableMapOf<String, SentLeaveOut>()
        private var priceJob: Job? = null

        /** The open orders as the queue had them last. */
        private var queue: Map<String, BusinessOrderDto> = emptyMap()

        init {
            // Their place on the team ended, or no longer has the orders: it all goes at the word itself.
            viewModelScope.launch { orders.queueEnded().filter { it == businessId }.collect { forget() } }
            viewModelScope.launch { photos.waiting.collect { now -> _ui.update { it.copy(photos = now) } } }
            viewModelScope.launch { photos.sending.collect { now -> _ui.update { it.copy(sendingPhoto = now) } } }
            viewModelScope.launch {
                photos.heard.collect { all ->
                    all.filter { it.businessId == businessId }.forEach { heard ->
                        photos.told(heard)
                        heard.order?.let { _changed.emit(it) }
                        say(heard.words, heard.bad)
                    }
                }
            }
            photos.sendWaiting()
        }

        private fun forget() {
            priceJob?.cancel()
            unsettled.clear()
            queue = emptyMap()
            photos.ended(businessId)
            _ui.value = OrderDeliveryUi()
        }

        /** The screen was put away, or another one is over it: where customers live doesn't wait on the phone. */
        fun leaveAddresses() = _ui.update { it.copy(addresses = emptyMap()) }

        /** The queue as it is now: what moved without this person closes its address and the question about it. */
        fun follow(open: List<BusinessOrderDto>) {
            val byId = open.associateBy { it.id }
            queue = byId
            val before = _ui.value.asked
            val sealingBefore = _ui.value.sealing
            val number = sealingBefore?.number?.ifEmpty { null }
            val photoOf = (_ui.value.door?.shot ?: sealingBefore?.shot)?.of
            _ui.update { ui ->
                val kept = ui.addresses.filter { (id, shown) -> id in ui.working || byId[id]?.sentRev == shown.rev }
                val door = ui.door?.takeIf { it.saving || byId[it.shot.of.orderId]?.delivery?.rev == it.shot.of.rev }
                val sealing =
                    ui.sealing?.takeIf {
                        val now = byId[it.shot.of.orderId]?.delivery
                        // A colleague sealed it: their photo of what is in it isn't replaced by one of a closed bag.
                        val same = now?.rev == it.shot.of.rev && now.leftOut.orEmpty().size == it.shot.leftOut
                        it.sending || same && now?.seal?.at == it.shot.sealedAt
                    }
                ui.copy(addresses = kept, asked = ui.asked.takeUnless { hasMoved(it, byId, ui) }, door = door, sealing = sealing)
            }
            // The very same number is this person's own, whose answer was lost.
            val own = number != null && byId[photoOf?.orderId]?.delivery?.seal?.number == number
            val gone = _ui.value.door == null && _ui.value.sealing == null
            if (photoOf != null && gone && !own) {
                val first = sealingBefore?.let { byId[photoOf.orderId]?.sealedSince(it) }
                say(if (first == null) movedWords(photoOf.orderNumber) else sealedFirstWords(photoOf.orderNumber, first, number))
            }
            if (before != null && _ui.value.asked == null) {
                say(
                    movedWords(byId[before.orderId]?.orderNumber ?: "This order"),
                )
            }
        }

        private fun hasMoved(
            asked: AskedDelivery?,
            open: Map<String, BusinessOrderDto>,
            ui: OrderDeliveryUi,
        ): Boolean {
            if (asked == null || asked.orderId in ui.working) return false
            val order = open[asked.orderId] ?: return true
            val rev = order.sentRev ?: return true
            // What isn't in it is as true on its way as at the shop, and a lost answer looks after itself.
            return if (asked.question == DeliveryQuestion.Missing) {
                ui.leaving.unsure == null && order.leftOutCount != asked.leftOut
            } else {
                rev != asked.rev
            }
        }

        private fun say(
            words: String,
            bad: Boolean = false,
        ) {
            _notices.tryEmit(OrdersNotice(words, bad = bad))
        }

        // ---- where it goes ----

        /** On a tap, each time anew: the server writes down who looked. */
        fun showAddress(order: BusinessOrderDto) {
            val rev = order.sentRev ?: return
            if (_ui.value.address(order)?.loading == true) return
            put(order.id, ShownAddress(rev))
            viewModelScope.launch {
                val shown =
                    when (val result = deliveries.showAddress(businessId, order.id)) {
                        is NetworkResult.Success ->
                            result.data.address?.let { ShownAddress(rev, it) }
                                ?: ShownAddress(rev, failed = "The address isn't shown for this order any more.")
                        is NetworkResult.Failure ->
                            ShownAddress(rev, failed = result.error.commerceProblem("Couldn't show the address. Try again.").message)
                    }
                // Hidden, or taken away, while it was on its way.
                _ui.update { if (it.addresses[order.id]?.loading == true) it.copy(addresses = it.addresses + (order.id to shown)) else it }
            }
        }

        fun hideAddress(orderId: String) = _ui.update { it.copy(addresses = it.addresses - orderId) }

        private fun put(
            orderId: String,
            shown: ShownAddress,
        ) = _ui.update { it.copy(addresses = it.addresses + (orderId to shown)) }

        // ---- the steps ----

        fun ask(
            order: BusinessOrderDto,
            question: DeliveryQuestion,
        ) {
            val rev = order.sentRev ?: return
            val before = unsettled[order.id]
            val leaving =
                if (before == null) {
                    LeavingOut()
                } else {
                    LeavingOut(gone = before.request.items.associate { it.id to it.quantity }, problem = LOST, unsure = before)
                }
            _ui.update {
                it.copy(asked = AskedDelivery(order.id, question, rev, order.leftOutCount), leaving = leaving)
            }
            if (question == DeliveryQuestion.People) readPeople()
        }

        fun close() {
            priceJob?.cancel()
            _ui.update { if (it.asked?.orderId in it.working) it else it.copy(asked = null) }
        }

        fun readPeople() {
            _ui.update { it.copy(people = null, peopleFailed = null) }
            viewModelScope.launch {
                when (val result = deliveries.people(businessId)) {
                    is NetworkResult.Success -> _ui.update { it.copy(people = result.data) }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(peopleFailed = result.error.commerceProblem("Couldn't load your team.").message) }
                }
            }
        }

        /** [seen]: the order's step on the screen this was tapped on. [person]: the name of [by]. */
        @Suppress("LongParameterList") // what a step can carry
        fun step(
            order: BusinessOrderDto,
            step: String,
            seen: Int,
            why: String? = null,
            how: String? = null,
            by: DeliveryPersonDto? = null,
            seal: String? = null,
        ) {
            if (order.id in _ui.value.working) return
            val sent = DeliveryStepRequest(step, seen, by?.id, why, how, seal)
            _ui.update { it.copy(working = it.working + order.id) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile: it left, or it didn't.
                val result =
                    withContext(NonCancellable) { deliveries.move(businessId, order.id, sent) }
                when (result) {
                    is NetworkResult.Success -> {
                        // Handed to somebody else, or over: this person needs the address no longer.
                        val rev = result.data.delivery?.rev?.takeIf { by == null && step != DeliveryStepRequest.DONE }
                        _ui.update {
                            val shown = it.addresses[order.id]?.takeIf { one -> rev != null && one.rev == seen }
                            val others = it.addresses - order.id
                            it.copy(
                                addresses = if (shown == null || rev == null) others else others + (order.id to shown.copy(rev = rev)),
                                working = it.working - order.id,
                                asked = null,
                            )
                        }
                        _changed.emit(result.data)
                        say(saidOf(order, step, why, how, by?.firstName))
                    }
                    is NetworkResult.Failure ->
                        refused(
                            order,
                            sent,
                            by?.firstName,
                            result.error,
                        )
                }
            }
        }

        /** A colleague was faster, or it was cancelled: that is no error of theirs, and the ticket shows how it stands. */
        private suspend fun refused(
            order: BusinessOrderDto,
            sent: DeliveryStepRequest,
            person: String?,
            error: NetworkError,
        ) {
            val now = readAgain(order.id)
            _ui.update { it.copy(working = it.working - order.id, asked = null) }
            now?.let { _changed.emit(it) }
            // Only the answer was lost: the order stands where this very step leads.
            if (error.code !in REFUSALS && now?.isAfter(sent) == true) {
                if (sent.by != null || sent.step == DeliveryStepRequest.DONE) hideAddress(order.id)
                return say(saidOf(order, sent.step, sent.why, sent.how, person))
            }
            say(error.commerceProblem(FAILED).message, bad = error.code != CONFLICT)
        }

        /** The camera opens, for the door or for what is packed. */
        fun camera(
            order: BusinessOrderDto,
            rev: Int,
            seals: Boolean = false,
        ) {
            val delivery = order.delivery ?: return
            val of = AtDoor(order.id, order.orderNumber, rev, delivery.trips, delivery.by?.id, delivery.leftAt)
            val toCheck = delivery.seal?.takeIf { it.isToCheck }?.number
            val shot = CameraFor(seals, of, nameOf(order), delivery.leftOut.orEmpty().size, toCheck, delivery.seal?.at)
            savedStateHandle[CAMERA] = shot.kept()
            _ui.update { it.copy(asked = null) }
            _cameras.tryEmit(Unit)
        }

        /** The camera was opened for what is packed, not for a door. */
        val isForSeal: Boolean get() = CameraFor.of(savedStateHandle.get<ArrayList<String>>(CAMERA))?.seals == true

        /** Another photo of the same. */
        fun again() {
            savedStateHandle[CAMERA] = (_ui.value.door?.shot ?: _ui.value.sealing?.shot ?: return).kept()
            _cameras.tryEmit(Unit)
        }

        /** Made small enough to send, without anything the camera wrote into it; the camera's own file goes. */
        fun taken(file: File) {
            val shot = CameraFor.of(savedStateHandle.get<ArrayList<String>>(CAMERA))
            if (shot == null) {
                file.delete()
                return
            }
            viewModelScope.launch {
                val jpeg =
                    withContext(Dispatchers.IO) {
                        runCatching { ListingPhotoProcessor.uploadData(file.readBytes()) }.getOrNull().also { file.delete() }
                    }
                // A doorstep often has no signal: nothing is asked for here. The queue, once it is there, says whether the order moved.
                val now = queue[shot.of.orderId]
                when {
                    jpeg == null -> say("That photo couldn't be read. Take it again.", bad = true)
                    now != null && now.delivery?.rev != shot.of.rev -> {
                        _ui.update { it.copy(door = null, sealing = null) }
                        say(movedWords(shot.of.orderNumber))
                    }
                    shot.seals -> _ui.update { it.copy(sealing = Sealing(shot, jpeg, it.sealing?.number.orEmpty())) }
                    else -> _ui.update { it.copy(door = DoorPhoto(shot, jpeg, System.currentTimeMillis())) }
                }
            }
        }

        // ---- packed and sealed ----

        fun closeSealing() = _ui.update { if (it.sealing?.sending == true) it else it.copy(sealing = null) }

        /** As it stands on the seal. Another number is another request. */
        fun sealNumber(typed: String) {
            val number = typed.uppercase(Locale.US).filter { it in SEAL_LETTERS }.take(MOST_OF_A_SEAL)
            _ui.update { ui ->
                val now = ui.sealing?.takeIf { !it.sending && it.number != number } ?: return@update ui
                ui.copy(sealing = Sealing(now.shot, now.jpeg, number))
            }
        }

        fun sendSeal() {
            val now = _ui.value.sealing ?: return
            if (now.sending || now.number.isEmpty()) return
            val shot = now.shot
            val packed = PackedPhoto(now.requestId, shot.of.orderId, now.number, now.jpeg, shot.of.rev, shot.leftOut, shot.sealedAt)
            _ui.update { it.copy(sealing = now.but(sending = true)) }
            viewModelScope.launch {
                when (val result = withContext(NonCancellable) { deliveries.sendSeal(businessId, packed) }) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(sealing = null) }
                        _changed.emit(result.data)
                        say("${now.shot.of.orderNumber} is sealed with ${result.data.delivery?.seal?.number ?: now.number}.")
                    }
                    is NetworkResult.Failure -> notSealed(now, result.error)
                }
            }
        }

        private suspend fun notSealed(
            now: Sealing,
            error: NetworkError,
        ) {
            val problem = error.commerceProblem(FAILED)
            val refused = (error.code ?: 0).let { it in REFUSALS && it != TIMED_OUT }
            val moved = refused && problem.code == MOVED_ON
            val stands = if (refused) readAgain(now.shot.of.orderId)?.also { _changed.emit(it) } else null
            _ui.update { it.copy(sealing = if (moved) null else now.but(problem = if (refused) problem.message else LOST)) }
            if (moved) {
                val first = stands?.sealedSince(now)
                val order = now.shot.of.orderNumber
                say(if (first == null) movedWords(order) else sealedFirstWords(order, first, now.number))
            }
        }

        private fun Sealing.but(
            sending: Boolean = false,
            problem: String? = null,
        ) = Sealing(shot, jpeg, number, requestId, sending, problem)

        suspend fun seal(orderId: String): NetworkResult<SealPhotoDto> = deliveries.seal(businessId, orderId)

        // ---- left at the door ----

        fun saySeal(said: String) = _ui.update { it.copy(door = it.door?.with(seal = said)) }

        fun closeDoor() = _ui.update { if (it.door?.saving == true) it else it.copy(door = null) }

        /** For this photo alone, and only while they still stand there. */
        fun shareSpot(allowed: Boolean) {
            val door = _ui.value.door ?: return
            if (door.spot == DoorSpot.Reading) return
            if (System.currentTimeMillis() - door.takenAt > STILL_THERE_MS) return spot(door, DoorSpot.Failed(TAKEN_AGO))
            if (!allowed) return spot(door, DoorSpot.Failed(NOT_ALLOWED))
            spot(door, DoorSpot.Reading)
            viewModelScope.launch {
                val here = location.read(SPOT_TIMEOUT_MS)
                val shared =
                    if (here == null) {
                        DoorSpot.Failed(NOT_FOUND)
                    } else {
                        // How rough it is goes along as the phone says it: the server judges what it is good for.
                        DoorSpot.Shared(here.latitudeSent, here.longitudeSent, here.accuracyM.takeIf { it < NO_ACCURACY_M })
                    }
                spot(door, shared)
            }
        }

        fun unshareSpot() {
            _ui.value.door?.let { spot(it, DoorSpot.NotAsked) }
        }

        /** Taken again meanwhile: it was asked for the photo before. */
        private fun spot(
            of: DoorPhoto,
            now: DoorSpot,
        ) = _ui.update { if (it.door?.takenAt == of.takenAt) it.copy(door = it.door.with(spot = now)) else it }

        /** Kept on this phone and on its way: the ticket shows how far it is. */
        fun markAtDoor() {
            val door = _ui.value.door ?: return
            if (door.saving || door.shot.toCheck != null && door.seal == null) return
            _ui.update { it.copy(door = door.with(saving = true, problem = null)) }
            viewModelScope.launch {
                val place = (door.spot as? DoorSpot.Shared)?.let { PhotoPlace(it.latitude, it.longitude, it.accuracyM) }
                val kept = photos.keep(businessId, door.shot.of, door.jpeg, door.takenAt, place, door.seal)
                _ui.update { it.copy(door = if (kept) null else door.with(problem = NO_ROOM)) }
            }
        }

        fun sendPhoto() = photos.sendWaiting()

        fun dropPhoto(orderId: String) = photos.remove(orderId)

        suspend fun photo(orderId: String): NetworkResult<DeliveryPhotoDto> = deliveries.photo(businessId, orderId)

        private suspend fun readAgain(orderId: String): BusinessOrderDto? =
            (orders.businessOrder(businessId, orderId) as? NetworkResult.Success)?.data?.order

        // ---- something isn't in it ----

        fun leave(
            order: BusinessOrderDto,
            lineId: String,
            count: Int,
        ) {
            _ui.update { it.copy(leaving = it.leaving.copy(gone = it.leaving.gone + (lineId to count), amount = null, problem = null)) }
            price(order)
        }

        /** What it comes to, by the server, before anything goes back. A question with an id of its own: it never stands in for the request. */
        fun price(order: BusinessOrderDto) {
            priceJob?.cancel()
            val lines = _ui.value.leaving.lines
            val seen = _ui.value.asked?.leftOut ?: return
            if (lines.isEmpty()) return
            _ui.update { it.copy(leaving = it.leaving.copy(problem = null)) }
            priceJob =
                viewModelScope.launch {
                    delay(PRICE_AFTER_MS)
                    val answer = deliveries.leaveOutAmount(businessId, order.id, LeaveOutRequest(lines, newId(), seen))
                    val amount = (answer as? NetworkResult.Success)?.data
                    val why = (answer as? NetworkResult.Failure)?.error?.commerceProblem("Couldn't work out the amount. Try again.")
                    _ui.update { it.copy(leaving = it.leaving.copy(amount = amount, problem = why?.message)) }
                }
        }

        fun sendLeftOut(order: BusinessOrderDto) {
            val ui = _ui.value
            val asked = ui.asked ?: return
            val amount = ui.leaving.amount
            if (order.id in ui.working) return
            if (ui.leaving.unsure == null && amount == null) return price(order)
            priceJob?.cancel()
            val sent =
                ui.leaving.unsure
                    ?: SentLeaveOut(
                        LeaveOutRequest(ui.leaving.lines, newId(), asked.leftOut),
                        amount?.takeIf { it.amountCents > 0 }?.amountText,
                    )
            unsettled[order.id] = sent
            _ui.update { it.copy(working = it.working + order.id, leaving = it.leaving.copy(problem = null)) }
            viewModelScope.launch {
                // Also when the screen is left meanwhile: what the server says of it is still heard.
                withContext(NonCancellable) {
                    when (val result = deliveries.leaveOut(businessId, order.id, sent.request)) {
                        is NetworkResult.Success -> {
                            unsettled -= order.id
                            _ui.update { it.copy(working = it.working - order.id, asked = null) }
                            _changed.emit(result.data.order)
                            leftOutWords(result.data.refund, nameOf(order)).let { (words, bad) -> say(words, bad) }
                        }
                        is NetworkResult.Failure -> notLeftOut(order, sent, result.error)
                    }
                }
            }
        }

        private suspend fun notLeftOut(
            order: BusinessOrderDto,
            sent: SentLeaveOut,
            error: NetworkError,
        ) {
            val problem = error.commerceProblem(FAILED)
            val refused = (error.code ?: 0).let { it in REFUSALS && it != TIMED_OUT }
            // Another choice is another request. No answer: only this very one is sent again.
            if (refused) unsettled -= order.id
            val now = readAgain(order.id)
            val moved = refused && problem.code == MOVED_ON
            _ui.update {
                val leaving =
                    if (refused) {
                        it.leaving.copy(amount = null, problem = problem.message, unsure = null)
                    } else {
                        it.leaving.copy(problem = LOST, unsure = sent)
                    }
                it.copy(working = it.working - order.id, asked = it.asked.takeUnless { moved }, leaving = leaving)
            }
            now?.let { _changed.emit(it) }
            if (moved) say(movedWords(order.orderNumber))
        }

        private fun newId() = UUID.randomUUID().toString()

        private companion object {
            const val FAILED = "That didn't go through. Try again."
            const val LOST = "We couldn't tell if that went through. Send it again: it only counts once."
            const val MOVED_ON = "DELIVERY_MOVED_ON"
            const val CONFLICT = 409
            const val TIMED_OUT = 408
            const val PRICE_AFTER_MS = 250L
            val REFUSALS = 400..499

            /** What the camera was opened for. */
            const val CAMERA = "camera"
            const val MOST_OF_A_SEAL = 20
            val SEAL_LETTERS = ('A'..'Z') + ('0'..'9') + '-'

            /** What the reading has where the phone gave none (`HomeLocationProof`). */
            const val NO_ACCURACY_M = 9_999.0
            const val STILL_THERE_MS = 3 * 60_000L
            const val SPOT_TIMEOUT_MS = 10_000L
            const val TAKEN_AGO = "Place not shared: this photo was taken a while ago. Take it again at the door to share it."
            const val NOT_ALLOWED = "Place not shared: Pantopus may not use your location. The photo counts without it."
            const val NOT_FOUND = "Place not shared: your phone couldn't tell where it is. The photo counts without it."
            const val NO_ROOM = "This phone couldn't keep the photo. Make some room on it and try again."
        }
    }

/** It stands where [sent] leads. */
private fun BusinessOrderDto.isAfter(sent: DeliveryStepRequest): Boolean {
    val now = delivery?.takeIf { it.rev == sent.seen + 1 } ?: return false
    return when (sent.step) {
        DeliveryStepRequest.LEAVE, DeliveryStepRequest.HAND_ON ->
            now.state == DeliveryState.OUT && (sent.by == null || sent.by == now.by?.id)
        DeliveryStepRequest.BACK ->
            if (sent.why == DeliveryStepRequest.NOT_LEFT) now.state == DeliveryState.HERE else now.state != DeliveryState.OUT
        else -> status == OrderStatus.COMPLETED && now.isCollected == (sent.how == DeliveryStepRequest.COLLECTED)
    }
}

/** The step of one that is brought or shipped: what its address and what isn't in it are read at. */
internal val BusinessOrderDto.sentRev: Int? get() = delivery?.rev ?: shipping?.rev

/** How many times something was left out of it. */
internal val BusinessOrderDto.leftOutCount: Int get() = (delivery?.leftOut ?: shipping?.leftOut).orEmpty().size

/** An order moved while something about it was open. */
internal fun movedWords(orderNumber: String): String = "$orderNumber just changed. Look at it again."

/** The number of the seal a colleague put on since this was begun, or null. */
private fun BusinessOrderDto.sealedSince(begun: Sealing): String? = delivery?.seal?.takeIf { it.at != begun.shot.sealedAt }?.number

/** A colleague sealed it first: that seal counts, and what this person made isn't kept. */
internal fun sealedFirstWords(
    orderNumber: String,
    seal: String,
    typed: String?,
): String {
    val lost = if (typed == null) "Your photo wasn't kept." else "Your photo and $typed weren't kept."
    return "$orderNumber is already sealed with $seal. $lost If yours is the seal on it, tap Seal it again."
}

internal fun nameOf(order: BusinessOrderDto): String = order.customer?.firstName?.takeIf { it.isNotBlank() } ?: "Your customer"

private fun saidOf(
    order: BusinessOrderDto,
    step: String,
    why: String?,
    how: String?,
    person: String?,
): String {
    val number = order.orderNumber
    val customer = nameOf(order)
    return when (step) {
        DeliveryStepRequest.LEAVE ->
            if (person == null) "$customer knows $number is on its way." else "$person brings $number. $customer knows it is on its way."
        DeliveryStepRequest.HAND_ON -> "${person ?: "Somebody else"} has $number now."
        DeliveryStepRequest.DONE -> if (how == DeliveryStepRequest.COLLECTED) "$number is done." else "$number is delivered."
        else ->
            when {
                why == DeliveryStepRequest.NOT_LEFT -> "$number is back to packed. $customer hears that it hasn't left yet."
                // Being cancelled already: they were told of that.
                order.delivery?.isCalledOff == true -> "$number is back at the shop."
                else -> "$customer knows $number couldn't be delivered."
            }
    }
}

/** What became of its money, and whether that is bad news. */
private fun leftOutWords(
    refund: LeaveOutRefundDto?,
    customer: String,
): Pair<String, Boolean> =
    when (refund?.status) {
        null -> "It stands on the order." to false
        "refused" -> "It stands on the order. Its money didn't go back${refund.text?.let { ": $it" } ?: "."}" to true
        "pending" -> "${refund.amountText} is being given back to $customer." to false
        else -> "${refund.amountText} went back to $customer." to false
    }

/** It isn't waiting at the counter for its customer: it left the shop, or came back. A lost one counts as still on its way. */
internal val BusinessOrderDto.hasLeft: Boolean
    get() =
        status == OrderStatus.READY &&
            (
                delivery?.state in setOf(DeliveryState.OUT, DeliveryState.BACK) ||
                    shipping?.state in setOf(ShippingState.OUT, ShippingState.BACK, ShippingState.LOST)
            )

/** One that came back, is late or is being cancelled comes first: it waits for somebody to decide. The others stay as they were. */
internal fun decisionsFirst(orders: List<BusinessOrderDto>): List<BusinessOrderDto> {
    val (waiting, others) = orders.partition { it.needsDeciding }
    return waiting + others
}

private val BusinessOrderDto.needsDeciding: Boolean
    get() =
        delivery?.run { state == DeliveryState.BACK || isLate || isCalledOff } == true ||
            shipping?.run {
                state == ShippingState.BACK || state == ShippingState.LOST || isLate == true || isCalledOff == true
            } == true

/** " Hal is told to bring it back.", where cancelling it calls somebody back. */
internal val BusinessOrderDto.toldToBringItBack: String
    get() {
        val brought = delivery?.takeIf { status !in OrderStatus.CLOSED && it.state == DeliveryState.OUT && !it.isCalledOff } ?: return ""
        return " ${brought.by?.firstName ?: "Whoever has it"} is told to bring it back."
    }

/** What a sheet about its money rests on: whether it is new, open or over, and what went back or was left out. */
internal fun footingOf(order: BusinessOrderDto): String {
    val stage =
        when (order.status) {
            OrderStatus.PLACED -> "new"
            in OrderStatus.CLOSED -> order.status
            else -> "open"
        }
    return "$stage ${order.leftOutCount}"
}

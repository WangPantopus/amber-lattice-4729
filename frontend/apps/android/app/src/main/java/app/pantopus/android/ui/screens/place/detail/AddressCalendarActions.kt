package app.pantopus.android.ui.screens.place.detail

import android.net.Uri
import androidx.compose.runtime.MutableState
import app.pantopus.android.data.ai.PickupFlyerReading
import app.pantopus.android.data.ai.RadonReportReading
import app.pantopus.android.data.api.models.place.PickupCollection
import app.pantopus.android.data.api.models.place.PlaceAddressCalendarData
import app.pantopus.android.data.api.models.place.SetPickupDayRequest
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow

/**
 * What the address calendar card needs from whoever hosts it — the
 * Place detail page or the Today tab (Wedge v2 D6) — and the Today
 * radon card's lab-report reader. `weekday` is MO TU WE TH FR SA SU.
 */
interface AddressCalendarActions {
    val calendarHomeId: String? get() = null

    /** Only the unavailable section uses the existing authorized calendar route. */
    suspend fun loadAddressCalendar(): PlaceAddressCalendarData? = null

    val calendarBusy: StateFlow<Boolean>
    val calendarError: StateFlow<String?>

    val pickupPrimerHomeId: StateFlow<String?>? get() = null

    fun dismissPickupPrimer() = Unit

    /** Null means an acknowledged opt-in; other values are safe user-facing failures. */
    suspend fun enablePickupReminders(
        homeId: String,
        timezone: String,
    ): String? = "Couldn't enable pickup reminders. Try again."

    fun setPickupDay(
        request: SetPickupDayRequest,
        offerPrimer: Boolean = false,
    )

    /** One event after each save that set a schedule (never after a clear): the card's saved box. */
    val pickupSaved: Flow<Unit> get() = emptyFlow()

    /** The schedule being edited, held here so turning the phone keeps it; null keeps it on the screen only. */
    val pickupEdits: KeptDraft<MutableState<List<PickupCollection>>>? get() = null

    /** [expectedVersion] is the calendar's `pickupVersion` when the editor opened. */
    fun clearPickupDay(expectedVersion: String?)

    /** The editor offers "Read a flyer" only where [readPickupFlyer] works. */
    val readsPickupFlyers: Boolean get() = false

    /**
     * The pickup days on a photo of the household's hauler's flyer, for the editor to fill in.
     * Saves nothing. Null when the answer no longer belongs on screen (the home or session changed).
     */
    suspend fun readPickupFlyer(photo: Uri): PickupFlyerReading? = null

    /** Today's radon sheet offers "Read a lab report" only where [readRadonReport] works. */
    val readsRadonReports: Boolean get() = false

    /**
     * The radon result on a photo or PDF of the home's lab report, for the radon sheet to fill in.
     * Saves nothing. Null when the answer no longer belongs on screen (the home or session changed).
     */
    suspend fun readRadonReport(report: Uri): RadonReportReading? = null
}

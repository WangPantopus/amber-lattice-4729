@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.locations

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessAccessDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationAreaDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationRemovedResponse
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursDto
import app.pantopus.android.data.api.models.businesses.CreateBusinessLocationRequest
import app.pantopus.android.data.api.models.businesses.SetBusinessHoursRequest
import app.pantopus.android.data.api.models.businesses.UpdateBusinessLocationRequest
import app.pantopus.android.data.api.models.geo.NormalizedAddress
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.ui.screens.businesses.canEditHours
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

/** Nav-arg keys of the location editor: the business, and the location or [NEW_LOCATION_ID]. */
const val LOCATION_EDITOR_BUSINESS_ID_KEY = "businessId"
const val LOCATION_EDITOR_LOCATION_ID_KEY = "locationId"
const val NEW_LOCATION_ID = "new"

/** What a place is, which decides what customers see of it. */
enum class LocationKind(
    val intent: String,
    val type: String,
    val title: String,
    val detail: String,
) {
    Storefront("CUSTOMER_FACING", "storefront", "Customers come here", "The address and a pin show on your page."),
    Home(
        "HOME_BASED_PRIVATE",
        "home_based_private",
        "I work from home",
        "Customers see your city and a spot nearby, never your street.",
    ),
    ServiceArea("SERVICE_AREA_ONLY", "service_area_only", "I go to customers", "Your page shows the area you cover."),
    Office("OFFICE_NOT_PUBLIC", "office", "Office, not open to customers", "For your team and your mail."),
    Warehouse("WAREHOUSE", "warehouse", "Warehouse or workshop", "Where you keep things or prepare jobs."),
    ;

    companion object {
        fun of(type: String?): LocationKind? = entries.firstOrNull { it.type == type }
    }
}

data class LocationForm(
    val label: String = "",
    val street: String = "",
    val suite: String = "",
    val city: String = "",
    val state: String = "",
    val zip: String = "",
    val phone: String = "",
    /**
     * Null until the owner of a new one says: it may be their home, so it is never taken for a storefront. Null too for a
     * saved one of a kind they can't pick here.
     */
    val kind: LocationKind? = null,
    /** A home whose owner chose to show the street anyway. */
    val showExact: Boolean = false,
    val miles: String = "",
    val isPrimary: Boolean = false,
    /** The picked suggestion's place; typing over the street forgets it. */
    val placeId: String? = null,
) {
    fun sameAddress(other: LocationForm): Boolean =
        listOf(street, suite, city, state, zip) == listOf(other.street, other.suite, other.city, other.state, other.zip)
}

data class LocationEditorUi(
    val loading: Boolean = true,
    val loadError: String? = null,
    val isNew: Boolean = false,
    val form: LocationForm = LocationForm(),
    val saved: LocationForm = LocationForm(),
    val week: List<LocationDay> = LocationWeek.empty,
    val savedWeek: List<LocationDay> = LocationWeek.empty,
    val holidays: List<BusinessSpecialHoursDto> = emptyList(),
    val canEdit: Boolean = false,
    val canRemove: Boolean = false,
    val canEditHours: Boolean = false,
    val showsHours: Boolean = false,
    val saving: Boolean = false,
    val savingHours: Boolean = false,
    /** What a location just removed leaves to be done, said before the editor closes. */
    val leftToDo: String? = null,
    val error: String? = null,
    val hoursError: String? = null,
) {
    val isDirty: Boolean get() = form != saved
    val hoursDirty: Boolean get() = week != savedWeek
    val hasChanges: Boolean get() = isDirty || hoursDirty
    val canSave: Boolean
        get() =
            canType && (if (isNew) form.kind != null else isDirty) && form.street.trim().length >= MIN_STREET && form.city.isNotBlank()

    /** The fields are open: not while a save is on its way, whose answer fills them in. */
    val canType: Boolean get() = canEdit && !saving

    private companion object {
        const val MIN_STREET = 3
    }
}

/** What a holiday does to the week: closes it, gives the day hours of its own, or only names it. */
enum class HolidayKind(val label: String) {
    Closed("Closed"),
    OwnHours("Other hours"),
    UsualHours("Usual hours"),
}

/** A holiday being added or changed. */
data class HolidayDraft(
    val id: String? = null,
    val from: LocalDate? = null,
    val to: LocalDate? = null,
    val label: String = "",
    val kind: HolidayKind = HolidayKind.Closed,
    val shift: LocationShift = LocationShift(DEFAULT_OPEN, DEFAULT_CLOSE),
    val saving: Boolean = false,
    val error: String? = null,
) {
    private companion object {
        const val DEFAULT_OPEN = 10 * 60
        const val DEFAULT_CLOSE = 14 * 60
    }
}

/**
 * One of a business's locations: where it is and what customers see of it, its weekly hours (up to three open times a
 * day) and its holiday hours. The address, the hours and each holiday save on their own, as the server keeps them.
 */
@HiltViewModel
class BusinessLocationEditorViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        private val team: BusinessTeamRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle[LOCATION_EDITOR_BUSINESS_ID_KEY] ?: ""

        /** Null until a new location has been saved. */
        private var locationId: String? =
            savedStateHandle.get<String>(LOCATION_EDITOR_LOCATION_ID_KEY)?.takeIf { it.isNotBlank() && it != NEW_LOCATION_ID }

        private val _ui = MutableStateFlow(LocationEditorUi(isNew = locationId == null))
        val ui: StateFlow<LocationEditorUi> = _ui.asStateFlow()

        private val _holiday = MutableStateFlow<HolidayDraft?>(null)
        val holiday: StateFlow<HolidayDraft?> = _holiday.asStateFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private val _closed = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** The location was removed: there is nothing left to edit here. */
        val closed: SharedFlow<Unit> = _closed.asSharedFlow()

        init {
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, loadError = null) }
            viewModelScope.launch {
                val access = (team.access(businessId) as? NetworkResult.Success)?.data ?: return@launch failLoad()
                val locations = (businesses.locations(businessId) as? NetworkResult.Success)?.data?.locations ?: return@launch failLoad()
                applyAccess(access)
                val id = locationId
                if (id == null) {
                    // The first one is the main one.
                    val form = LocationForm(isPrimary = locations.isEmpty())
                    _ui.update { it.copy(loading = false, form = form, saved = form, isNew = true) }
                    return@launch
                }
                val location = locations.firstOrNull { it.id == id } ?: return@launch failLoad("This location isn't there any more.")
                val form = formOf(location)
                _ui.update { it.copy(form = form, saved = form, isNew = false) }
                readHours(id)
                _ui.update { it.copy(loading = false) }
            }
        }

        private fun failLoad(message: String = "Couldn't load this location. Check your connection and try again.") =
            _ui.update { it.copy(loading = false, loadError = message) }

        private fun applyAccess(access: BusinessAccessDto) =
            _ui.update {
                it.copy(
                    canEdit = access.allows(if (locationId == null) LOCATIONS_MANAGE else BusinessPermission.LOCATIONS_EDIT),
                    canRemove = access.allows(LOCATIONS_MANAGE),
                    canEditHours = access.canEditHours,
                    showsHours = access.allows(BusinessPermission.HOURS_VIEW),
                )
            }

        private suspend fun readHours(id: String) {
            if (!_ui.value.showsHours) return
            (businesses.locationHours(businessId, id) as? NetworkResult.Success)?.data?.let { answer ->
                val week = LocationWeek.of(answer.hours)
                _ui.update { it.copy(week = week, savedWeek = week, hoursError = null) }
            } ?: _ui.update { it.copy(canEditHours = false, hoursError = "Couldn't load the hours. Go back and try again.") }
            readHolidays(id)
        }

        private suspend fun readHolidays(id: String) {
            val rows = (businesses.specialHours(businessId, id) as? NetworkResult.Success)?.data?.specialHours ?: return
            val today = LocalDate.now().toString()
            _ui.update { ui -> ui.copy(holidays = rows.filter { it.date.take(ISO_DATE) >= today }.sortedBy { it.date }) }
        }

        // ---- the address ----

        fun edit(change: (LocationForm) -> LocationForm) = _ui.update { it.copy(form = change(it.form), error = null) }

        fun picked(address: NormalizedAddress) =
            edit { form ->
                form.copy(
                    street = address.address?.takeIf { it.isNotBlank() } ?: form.street,
                    city = address.city?.takeIf { it.isNotBlank() } ?: form.city,
                    state = address.state?.takeIf { it.isNotBlank() } ?: form.state,
                    zip = address.zipcode?.takeIf { it.isNotBlank() } ?: form.zip,
                    placeId = address.placeId,
                )
            }

        /** A home's street shows only when its owner says so, and only for a home. */
        fun pickKind(kind: LocationKind) = edit { it.copy(kind = kind, showExact = it.showExact && kind == LocationKind.Home) }

        fun save() {
            val ui = _ui.value
            if (!ui.canSave) return
            // A name or a distance can be changed, not emptied: one left blank is as it was.
            val form = ui.form.copy(label = ui.form.label.ifBlank { ui.saved.label }, miles = ui.form.miles.ifBlank { ui.saved.miles })
            if (!ui.isNew && form == ui.saved) {
                _ui.update { it.copy(form = form) }
                return
            }
            _ui.update { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                val id = locationId
                val result =
                    if (id == null) {
                        businesses.createLocation(businessId, createRequest(form))
                    } else {
                        businesses.updateLocation(businessId, id, updateRequest(form, ui.saved))
                    }
                when (result) {
                    is NetworkResult.Success -> saved(result.data.location, form)
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(saving = false, error = result.error.moneyMessage("Couldn't save this location. Try again.")) }
                }
            }
        }

        private suspend fun saved(
            location: BusinessLocationDto?,
            sent: LocationForm,
        ) {
            val wasNew = locationId == null
            locationId = location?.id ?: locationId
            val form = location?.let(::formOf) ?: sent
            _ui.update { it.copy(saving = false, form = form, saved = form, isNew = locationId == null) }
            _notices.emit(if (wasNew) "Location added. Now set its hours." else "Saved.")
            if (wasNew) locationId?.let { readHours(it) }
        }

        private fun createRequest(form: LocationForm) =
            CreateBusinessLocationRequest(
                address = form.street.trim(),
                address2 = form.suite.trim().ifEmpty { null },
                city = form.city.trim(),
                state = form.state.trim().ifEmpty { null },
                zipcode = form.zip.trim().ifEmpty { null },
                label = form.label.trim().ifEmpty { null },
                phone = form.phone.trim().ifEmpty { null },
                isPrimary = form.isPrimary,
                locationIntent = form.kind?.intent,
                showExactLocation = form.showExact.takeIf { form.kind == LocationKind.Home },
                serviceArea = area(form),
                placeId = form.placeId,
            )

        /** Only what changed goes: a street or a kind sent again would run the whole address check again. */
        private fun updateRequest(
            form: LocationForm,
            saved: LocationForm,
        ): UpdateBusinessLocationRequest {
            val moved = !form.sameAddress(saved)
            return UpdateBusinessLocationRequest(
                address = form.street.trim().takeIf { moved },
                address2 = form.suite.trim().takeIf { moved },
                city = form.city.trim().takeIf { moved },
                state = form.state.trim().takeIf { moved },
                zipcode = form.zip.trim().takeIf { moved },
                placeId = form.placeId.takeIf { moved },
                label = form.label.trim().takeIf { form.label != saved.label && it.isNotEmpty() },
                phone = form.phone.trim().takeIf { form.phone != saved.phone },
                isPrimary = true.takeIf { form.isPrimary && !saved.isPrimary },
                locationIntent = form.kind?.intent?.takeIf { form.kind != saved.kind },
                showExactLocation = form.showExact.takeIf { it != saved.showExact },
                serviceArea = area(form).takeIf { form.miles != saved.miles },
            )
        }

        private fun area(form: LocationForm): BusinessLocationAreaDto? =
            form.miles.trim().toDoubleOrNull()?.let { BusinessLocationAreaDto(radiusMiles = it.coerceIn(0.0, MAX_MILES)) }

        private fun formOf(location: BusinessLocationDto) =
            LocationForm(
                label = location.label.orEmpty(),
                street = location.address.orEmpty(),
                suite = location.address2.orEmpty(),
                city = location.city.orEmpty(),
                state = location.state.orEmpty(),
                zip = location.zipcode.orEmpty(),
                phone = location.phone.orEmpty(),
                kind = LocationKind.of(location.locationType),
                showExact = location.showExactLocation == true,
                miles = location.serviceArea?.radiusMiles?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() }.orEmpty(),
                isPrimary = location.isPrimary == true,
            )

        /** In the web's words; null when nothing is left to do. */
        private fun leftToDo(gone: BusinessLocationRemovedResponse): String? {
            val waiting = gone.openOrders
            val unsold = gone.itemsSoldNowhere ?: 0
            val orders =
                when {
                    waiting == null -> "We couldn’t check whether orders are still to be picked up at this location. Look in Orders."
                    waiting == 1 ->
                        "1 open order is still to be picked up at this location. Its buyer still sees this address. " +
                            "Hand it over there, or cancel in Orders."
                    waiting > 1 ->
                        "$waiting open orders are still to be picked up at this location. Their buyers still see this address. " +
                            "Hand them over there, or cancel in Orders."
                    else -> null
                }
            val items =
                when {
                    unsold == 1 -> "1 item was sold only there. Choose where in Catalog, or archive it."
                    unsold > 1 -> "$unsold items were sold only there. Choose where in Catalog, or archive them."
                    else -> null
                }
            return listOfNotNull(orders, items).joinToString("\n\n").ifEmpty { null }
        }

        fun remove() {
            val id = locationId ?: return
            if (_ui.value.saving) return
            _ui.update { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                when (val result = businesses.deleteLocation(businessId, id)) {
                    is NetworkResult.Success -> {
                        val left = leftToDo(result.data)
                        if (left == null) _closed.emit(Unit) else _ui.update { it.copy(leftToDo = left) }
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                saving = false,
                                error = result.error.moneyMessage("Couldn't remove this location. Try again."),
                            )
                        }
                }
            }
        }

        // ---- the week ----

        private fun editDay(
            day: Int,
            change: (LocationDay) -> LocationDay,
        ) = _ui.update { ui -> ui.copy(week = ui.week.map { if (it.day == day) change(it) else it }, hoursError = null) }

        /** Open takes a first open time; closed keeps none. */
        fun setOpen(
            day: Int,
            open: Boolean,
        ) = editDay(day) {
            if (!open) {
                it.copy(closed = true, shifts = emptyList())
            } else {
                it.copy(closed = false, shifts = listOf(LocationWeek.nextShift(it.copy(shifts = emptyList()))))
            }
        }

        fun addShift(day: Int) =
            editDay(day) {
                if (it.shifts.size >= LocationWeek.SHIFTS_A_DAY) {
                    it
                } else {
                    it.copy(
                        closed = false,
                        shifts = it.shifts + LocationWeek.nextShift(it),
                    )
                }
            }

        fun changeShift(
            day: Int,
            index: Int,
            shift: LocationShift,
        ) = editDay(day) { it.copy(shifts = it.shifts.mapIndexed { i, old -> if (i == index) shift else old }) }

        fun removeShift(
            day: Int,
            index: Int,
        ) = editDay(day) { current ->
            val left = current.shifts.filterIndexed { i, _ -> i != index }
            current.copy(shifts = left, closed = left.isEmpty())
        }

        /** The same hours Monday to Friday, or every day. */
        fun copyTo(
            day: Int,
            days: List<Int>,
        ) {
            val from = _ui.value.week.firstOrNull { it.day == day } ?: return
            _ui.update { ui ->
                ui.copy(
                    week = ui.week.map { if (it.day in days) it.copy(closed = from.closed, shifts = from.shifts) else it },
                    hoursError = null,
                )
            }
        }

        fun saveHours() {
            val id = locationId ?: return
            val ui = _ui.value
            if (ui.savingHours || !ui.hoursDirty) return
            _ui.update { it.copy(savingHours = true, hoursError = null) }
            viewModelScope.launch {
                when (val result = businesses.setLocationHours(businessId, id, SetBusinessHoursRequest(LocationWeek.rows(ui.week)))) {
                    is NetworkResult.Success -> {
                        val week = result.data.hours.takeIf { it.isNotEmpty() }?.let(LocationWeek::of) ?: ui.week
                        _ui.update { it.copy(savingHours = false, week = week, savedWeek = week) }
                        _notices.emit("Hours saved.")
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                savingHours = false,
                                hoursError = result.error.moneyMessage("Couldn't save the hours. Try again."),
                            )
                        }
                }
            }
        }

        // ---- holidays ----

        fun addHoliday() {
            _holiday.value = HolidayDraft()
        }

        fun openHoliday(row: BusinessSpecialHoursDto) {
            val date = runCatching { LocalDate.parse(row.date.take(ISO_DATE)) }.getOrNull() ?: return
            val open = LocationWeek.minutes(row.openTime)
            val close = LocationWeek.minutes(row.closeTime)
            _holiday.value =
                when {
                    row.isClosed == true -> HolidayDraft(kind = HolidayKind.Closed)
                    open != null && close != null -> HolidayDraft(kind = HolidayKind.OwnHours, shift = LocationShift(open, close))
                    else -> HolidayDraft(kind = HolidayKind.UsualHours)
                }.copy(id = row.id, from = date, label = row.label.orEmpty())
        }

        fun editHoliday(change: (HolidayDraft) -> HolidayDraft) = _holiday.update { it?.let(change)?.copy(error = null) }

        fun closeHoliday() {
            if (_holiday.value?.saving != true) _holiday.value = null
        }

        fun saveHoliday() {
            val id = locationId ?: return
            val draft = _holiday.value ?: return
            val from = draft.from ?: return editHolidayError("Pick a day.")
            if (draft.saving) return
            _holiday.value = draft.copy(saving = true, error = null)
            viewModelScope.launch {
                val day =
                    BusinessSpecialHoursDto(
                        date = from.toString(),
                        label = draft.label.trim().ifEmpty { null },
                        isClosed = draft.kind == HolidayKind.Closed,
                        openTime = LocationWeek.api(draft.shift.open).takeIf { draft.kind == HolidayKind.OwnHours },
                        closeTime = LocationWeek.api(draft.shift.close).takeIf { draft.kind == HolidayKind.OwnHours },
                    )
                val until = draft.to?.takeIf { it.isAfter(from) }?.toString()
                when (val result = businesses.saveSpecialHours(businessId, id, draft.id, day, until)) {
                    is NetworkResult.Success -> {
                        readHolidays(id)
                        _holiday.value = null
                        _notices.emit("Holiday hours saved.")
                    }
                    is NetworkResult.Failure -> editHolidayError(result.error.moneyMessage("Couldn't save this day. Try again."))
                }
            }
        }

        private fun editHolidayError(message: String) = _holiday.update { it?.copy(saving = false, error = message) }

        fun removeHoliday() {
            val id = locationId ?: return
            val draft = _holiday.value ?: return
            val holidayId = draft.id ?: return
            if (draft.saving) return
            _holiday.value = draft.copy(saving = true, error = null)
            viewModelScope.launch {
                when (val result = businesses.deleteSpecialHours(businessId, id, holidayId)) {
                    is NetworkResult.Success -> {
                        readHolidays(id)
                        _holiday.value = null
                    }
                    is NetworkResult.Failure -> editHolidayError(result.error.moneyMessage("Couldn't remove this day. Try again."))
                }
            }
        }

        private companion object {
            const val LOCATIONS_MANAGE = "locations.manage"
            const val ISO_DATE = 10
            const val MAX_MILES = 500.0
        }
    }

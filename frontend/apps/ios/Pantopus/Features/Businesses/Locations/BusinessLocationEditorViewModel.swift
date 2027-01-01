//
//  BusinessLocationEditorViewModel.swift
//  Pantopus
//
//  Adding a location to a business, or changing one: where it is, what customers see of it, its weekly hours and its
//  holidays. The location and the week are saved apart, and each holiday as it is set, so one refusal loses nothing
//  else. The server checks the address; its sentence is what is shown. Mirrors Android `BusinessLocationEditorViewModel`.
//

import Foundation
import Observation

extension BusinessPlaceKind {
    /// The kinds an owner picks from; a mailing address has its own route.
    static let offered: [BusinessPlaceKind] = [.storefront, .home, .travels, .office, .warehouse]

    var title: String {
        switch self {
        case .storefront: "Customers come here"
        case .home: "I work from home"
        case .travels: "I go to customers"
        case .office: "Office, not open to customers"
        case .warehouse: "Warehouse or workshop"
        case .mailing: "Mailing address only"
        }
    }

    var detail: String {
        switch self {
        case .storefront: "The address and a pin show on your page."
        case .home: "Customers see your city and a spot nearby, never your street."
        case .travels: "Your page shows the area you cover."
        case .office: "For your team and your mail."
        case .warehouse: "Where you keep things or prepare jobs."
        case .mailing: "For your mail."
        }
    }
}

@Observable
@MainActor
final class BusinessLocationEditorViewModel {
    enum Phase: Equatable {
        case loading
        case ready
        case error(message: String)
    }

    struct Form: Equatable {
        var label = ""
        var street = ""
        var suite = ""
        var city = ""
        var state = ""
        var zip = ""
        var phone = ""
        /// Nil until the owner says: a new place shows nothing it wasn't told to. Nil too while the saved one is of a
        /// kind that can't be picked here.
        var kind: BusinessPlaceKind?
        /// A home whose owner chose to show the street anyway.
        var showsStreet = false
        var miles = ""
        var isMain = false
    }

    private(set) var phase: Phase = .loading
    var form = Form()
    private(set) var saved = Form()
    var week = BusinessHoursWeek()
    private(set) var holidays: [BusinessSpecialHourDTO] = []
    private(set) var isSaving = false
    private(set) var isSavingHours = false
    /// The server's reason the location wasn't saved, under the address.
    private(set) var error: String?
    private(set) var hoursError: String?
    /// The hours or the holidays couldn't be read: they aren't edited blind.
    private(set) var hoursUnread = false
    var toast: ToastMessage?
    /// Set once the location is gone: the sheet closes.
    private(set) var isRemoved = false
    /// What it leaves to be done, said before the sheet closes (`finishRemoval`).
    private(set) var leftToDo: String?

    private(set) var locationId: String?
    private(set) var canEdit = false
    private(set) var canRemove = false
    private(set) var canEditHours = false

    private let businessId: String
    private let api: APIClient
    /// Told after anything was saved, so the list behind reads again.
    private let onChanged: @MainActor () -> Void
    /// Told the new location's id, just before that.
    @ObservationIgnored var onAdded: (@MainActor (String) -> Void)?

    /// `location` nil adds one.
    init(
        businessId: String,
        location: BusinessLocationDTO?,
        access: BusinessAccessDTO?,
        api: APIClient = .shared,
        onChanged: @escaping @MainActor () -> Void = {}
    ) {
        self.businessId = businessId
        self.api = api
        self.onChanged = onChanged
        let allows: (String) -> Bool = { permission in
            access?.isOwner == true || (access?.hasAccess == true && access?.permissions?.contains(permission) == true)
        }
        canEdit = allows(location == nil ? "locations.manage" : "locations.edit")
        canRemove = allows("locations.manage")
        canEditHours = allows("hours.edit")
        if let location { show(location) }
    }

    var isNew: Bool {
        locationId == nil
    }

    var isDirty: Bool {
        form != saved
    }

    var hasChanges: Bool {
        isDirty || week.isDirty
    }

    var canSave: Bool {
        canEdit && !isSaving && (isNew || isDirty) && form.kind != nil
            && form.street.trimmed.count >= 3 && !form.city.trimmed.isEmpty
    }

    var canSaveHours: Bool {
        canEditHours && !isSavingHours && week.isDirty && week.problem == nil
    }

    // MARK: - Reading

    func load() async {
        guard let locationId else {
            phase = .ready
            return
        }
        guard phase != .ready else { return }
        phase = .loading
        hoursUnread = await !readHours(locationId)
        phase = .ready
    }

    func retryHours() async {
        guard let locationId else { return }
        hoursUnread = await !readHours(locationId)
    }

    private func readHours(_ locationId: String) async -> Bool {
        async let weekly = try? api.request(
            BusinessesEndpoints.locationHours(businessId: businessId, locationId: locationId),
            as: BusinessLocationHoursResponse.self
        )
        async let special = try? api.request(
            BusinessesEndpoints.specialHours(businessId: businessId, locationId: locationId),
            as: BusinessSpecialHoursResponse.self
        )
        guard let hours = await weekly, let days = await special else { return false }
        week = BusinessHoursWeek(rows: hours.hours)
        holidays = Self.ahead(days.specialHours)
        return true
    }

    private func show(_ location: BusinessLocationDTO) {
        locationId = location.id
        saved = Form(
            label: location.label ?? "",
            street: location.address ?? "",
            suite: location.address2 ?? "",
            city: location.city ?? "",
            state: location.state ?? "",
            zip: location.zipcode ?? "",
            phone: location.phone ?? "",
            kind: BusinessPlaceKind(locationType: location.locationType).flatMap { $0 == .mailing ? nil : $0 },
            showsStreet: location.locationType == "home_based_private" && location.showExactLocation == true,
            miles: location.serviceArea?.radiusMiles.map { String(Int($0.rounded())) } ?? "",
            isMain: location.isPrimary == true
        )
        form = saved
    }

    // MARK: - The location

    /// A picked suggestion fills the address. The suite belonged to the old building.
    func picked(_ address: NormalizedAddress) {
        if let street = address.address, !street.isEmpty {
            if street.caseInsensitiveCompare(form.street) != .orderedSame, form.suite == saved.suite { form.suite = "" }
            form.street = street
        }
        if let city = address.city, !city.isEmpty { form.city = city }
        if let state = address.state, !state.isEmpty { form.state = state }
        if let zip = address.zipcode, !zip.isEmpty { form.zip = zip }
    }

    func pick(_ kind: BusinessPlaceKind) {
        form.kind = kind
        // A home starts private; showing the street is its own choice, asked again.
        form.showsStreet = kind == .home && saved.kind == .home && saved.showsStreet
    }

    func save() async {
        guard canSave else { return }
        isSaving = true
        error = nil
        defer { isSaving = false }
        let wasNew = isNew
        let body = changes()
        // Only spaces were typed.
        if !wasNew, body == SaveBusinessLocationRequest() {
            form = saved
            return
        }
        do {
            let answer: SaveBusinessLocationResponse = try await api.request(
                locationId.map { BusinessesEndpoints.saveLocation(businessId: businessId, locationId: $0, body: body) }
                    ?? BusinessesEndpoints.addLocation(businessId: businessId, body: body)
            )
            show(answer.location)
            canEdit = canEdit || canRemove
            toast = ToastMessage(text: wasNew ? "Location added. Now set its hours." : "Saved.", kind: .success)
            if wasNew { onAdded?(answer.location.id) }
            onChanged()
        } catch {
            self.error = MoneyErrorBody.message(for: error, fallback: "Couldn't save this location. Try again.")
        }
    }

    /// Only what changed goes: an address sent again runs the whole address check again.
    private func changes() -> SaveBusinessLocationRequest {
        var body = SaveBusinessLocationRequest()
        func changed(_ path: KeyPath<Form, String>) -> String? {
            let value = form[keyPath: path].trimmed
            return isNew ? (value.isEmpty ? nil : value) : (value == saved[keyPath: path].trimmed ? nil : value)
        }
        body.label = changed(\.label).flatMap { $0.isEmpty ? nil : $0 }
        body.address = changed(\.street)
        body.address2 = changed(\.suite)
        body.city = changed(\.city)
        body.state = changed(\.state)
        body.zipcode = changed(\.zip)
        body.phone = changed(\.phone)
        if form.isMain, !saved.isMain { body.isPrimary = true }
        if isNew || form.kind != saved.kind { body.locationIntent = form.kind?.rawValue }
        if form.kind == .home, isNew || form.showsStreet != saved.showsStreet || form.kind != saved.kind {
            body.showExactLocation = form.showsStreet
        }
        // Only these two kinds have the miles box; a number typed before another kind was picked isn't sent.
        let asksMiles = form.kind == .home || form.kind == .travels
        if isNew ? asksMiles && !form.miles.isEmpty : form.miles != saved.miles {
            // The server takes up to 500, as the other apps send.
            body.serviceArea = .init(radiusMiles: Double(form.miles).map { min($0, 500) })
        }
        return body
    }

    func remove() async {
        guard let locationId, canRemove, !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        do {
            let gone = try await api.request(
                BusinessesEndpoints.deleteLocation(businessId: businessId, locationId: locationId),
                as: BusinessLocationRemovedResponse.self
            )
            leftToDo = gone.leftToDo
            if leftToDo == nil { finishRemoval() }
        } catch {
            toast = ToastMessage(
                text: MoneyErrorBody.message(for: error, fallback: "Couldn't remove this location. Try again."),
                kind: .error
            )
        }
    }

    /// The list behind reads again only now: beside it, that closes the editor of a location that is gone.
    func finishRemoval() {
        leftToDo = nil
        onChanged()
        isRemoved = true
    }

    // MARK: - Hours

    func saveHours() async {
        guard let locationId, canSaveHours else { return }
        isSavingHours = true
        hoursError = nil
        defer { isSavingHours = false }
        do {
            let answer: BusinessLocationHoursResponse = try await api.request(
                BusinessesEndpoints.setLocationHours(businessId: businessId, locationId: locationId, body: week.request)
            )
            week = BusinessHoursWeek(rows: answer.hours, shown: week)
            toast = ToastMessage(text: "Hours saved.", kind: .success)
            onChanged()
        } catch {
            hoursError = MoneyErrorBody.message(for: error, fallback: "Couldn't save the hours. Try again.")
        }
    }

    /// Adds a holiday (each day to `body.endDate`), or changes the saved one. Returns why it couldn't be, or nil.
    func saveHoliday(_ body: SaveSpecialHoursRequest, id: String?) async -> String? {
        guard let locationId, canEditHours else { return "You can't change this location's hours." }
        do {
            _ = try await api.request(
                id.map { BusinessesEndpoints.saveSpecialHours(businessId: businessId, locationId: locationId, id: $0, body: body) }
                    ?? BusinessesEndpoints.addSpecialHours(businessId: businessId, locationId: locationId, body: body),
                as: EmptyResponse.self
            )
        } catch {
            return MoneyErrorBody.message(for: error, fallback: "Couldn't save this day. Try again.")
        }
        await holidaysChanged(saying: "Holiday hours saved.")
        return nil
    }

    func removeHoliday(_ id: String) async -> String? {
        guard let locationId, canEditHours else { return "You can't change this location's hours." }
        do {
            _ = try await api.request(
                BusinessesEndpoints.deleteSpecialHours(businessId: businessId, locationId: locationId, id: id),
                as: BusinessMutationMessageResponse.self
            )
        } catch {
            return MoneyErrorBody.message(for: error, fallback: "Couldn't remove this day. Try again.")
        }
        holidays.removeAll { $0.id == id }
        await holidaysChanged(saying: "Removed.")
        return nil
    }

    private func holidaysChanged(saying words: String) async {
        toast = ToastMessage(text: words, kind: .success)
        onChanged()
        guard let locationId, let answer = try? await api.request(
            BusinessesEndpoints.specialHours(businessId: businessId, locationId: locationId),
            as: BusinessSpecialHoursResponse.self
        ) else { return }
        holidays = Self.ahead(answer.specialHours)
    }

    /// Today's and later ones; the server keeps the past.
    private static func ahead(_ days: [BusinessSpecialHourDTO]) -> [BusinessSpecialHourDTO] {
        let today = BusinessHolidayRow.key(Date(), calendar: .current)
        return days.filter { $0.date >= today }.sorted { $0.date < $1.date }
    }
}

private extension String {
    var trimmed: String {
        trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

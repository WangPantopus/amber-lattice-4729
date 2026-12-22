//
//  ManageTrainOrganizerActions.swift
//  Pantopus
//
//  S1 — the organizer management half of A13.13 that native was missing:
//  lifecycle (pause / resume / unpublish / archive / delete), the
//  co-organizer roster, per-slot add / edit / cancel, the open-slots
//  nudge, the gift-fund switch, and the per-reservation organizer
//  actions (share exact address, confirm delivery, remove from slot).
//
//  Every affordance is gated on the viewer's organizer tier as the
//  backend defines it (`backend/middleware/supportTrainPermissions.js:51`)
//  so no one sees a button the server will 403.
//

// swiftlint:disable file_length

import Foundation

// MARK: - Row models

/// One helper reservation on the Manage roster.
public struct ManageHelperRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let slotLabel: String
    public let contribution: String
    public let status: String
    public let isGuest: Bool
    public let exactAddressShared: Bool
    public let hasDeliveryAddress: Bool
    /// The helper's "Note to recipient", which the organizer reads here on the recipient's behalf.
    public let note: String?

    public init(
        id: String,
        name: String,
        slotLabel: String,
        contribution: String,
        status: String,
        isGuest: Bool,
        exactAddressShared: Bool,
        hasDeliveryAddress: Bool = true,
        note: String? = nil
    ) {
        self.id = id
        self.name = name
        self.slotLabel = slotLabel
        self.contribution = contribution
        self.status = status
        self.isGuest = isGuest
        self.exactAddressShared = exactAddressShared
        self.hasDeliveryAddress = hasDeliveryAddress
        self.note = note
    }

    /// Only `reserved` signups can be pulled off a slot
    /// (`backend/routes/supportTrains.js:3013`).
    public var canRemove: Bool {
        status == "reserved"
    }

    /// `POST …/confirm` requires the reservation to be `delivered`
    /// (`backend/routes/supportTrains.js:3255`).
    public var canConfirm: Bool {
        status == "delivered"
    }

    /// The reveal route 409s on canceled reservations
    /// (`backend/routes/supportTrains.js:2800`).
    public var canShareAddress: Bool {
        status != "canceled" && hasDeliveryAddress && !exactAddressShared
    }
}

/// One editable date on the Manage screen.
public struct ManageSlotRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let dateLabel: String
    public let metaLabel: String
    public let badge: String
    public let slotDate: String
    public let slotLabel: String
    public let supportMode: String
    public let startTime: String?
    public let endTime: String?
    public let filledCount: Int
    public let status: String

    public init(
        id: String,
        dateLabel: String,
        metaLabel: String,
        badge: String,
        slotDate: String,
        slotLabel: String,
        supportMode: String,
        startTime: String?,
        endTime: String?,
        filledCount: Int,
        status: String
    ) {
        self.id = id
        self.dateLabel = dateLabel
        self.metaLabel = metaLabel
        self.badge = badge
        self.slotDate = slotDate
        self.slotLabel = slotLabel
        self.supportMode = supportMode
        self.startTime = startTime
        self.endTime = endTime
        self.filledCount = filledCount
        self.status = status
    }

    /// The backend refuses to move or cancel a slot that already has an
    /// active reservation (`backend/routes/supportTrains.js:1005`), so the
    /// affordances hide instead of failing. Mirrors RN's
    /// `canManageSlotDate` (`support-trains/[id]/manage.tsx:867`).
    public var isEditable: Bool {
        status == "open" && filledCount == 0
    }
}

/// One co-organizer row.
public struct ManageOrganizerRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let userId: String?
    public let name: String
    public let role: String
    public let isPrimary: Bool

    public init(id: String, userId: String?, name: String, role: String, isPrimary: Bool) {
        self.id = id
        self.userId = userId
        self.name = name
        self.role = role
        self.isPrimary = isPrimary
    }
}

/// Add / edit state for the slot editor sheet.
public struct ManageSlotEditorState: Sendable, Hashable, Identifiable {
    public let clientRequestId = UUID().uuidString
    public let slotId: String?
    public var slotDate: Date
    public var slotLabel: String
    public var supportMode: String
    public var startTime: Date
    public var endTime: Date

    public init(
        slotId: String?,
        slotDate: Date,
        slotLabel: String,
        supportMode: String,
        startTime: Date,
        endTime: Date
    ) {
        self.slotId = slotId
        self.slotDate = slotDate
        self.slotLabel = slotLabel
        self.supportMode = supportMode
        self.startTime = startTime
        self.endTime = endTime
    }

    public var id: String {
        slotId ?? "new-slot"
    }

    public var isEditing: Bool {
        slotId != nil
    }

    /// `slot_label` enum from `customSlotSchema`
    /// (`backend/routes/supportTrains.js:405`).
    public static let labels = ["Breakfast", "Lunch", "Dinner", "Groceries", "Custom"]
    /// `support_mode` enum from the same schema.
    public static let modes = ["meal", "takeout", "groceries"]
}

/// A destructive organizer action awaiting confirmation.
public struct ManageDestructiveConfirm: Sendable, Hashable, Identifiable {
    public enum Kind: Sendable, Hashable {
        case unpublishTrain
        case archiveTrain
        case deleteTrain
        case cancelSlot(slotId: String)
        case removeOrganizer(userId: String)
        case removeHelper(reservationId: String)
        case disableFund
    }

    public let kind: Kind
    public let title: String
    public let message: String
    public let confirmLabel: String

    public init(kind: Kind, title: String, message: String, confirmLabel: String) {
        self.kind = kind
        self.title = title
        self.message = message
        self.confirmLabel = confirmLabel
    }

    public var id: String {
        "\(kind)"
    }
}

// MARK: - Actions

public extension ManageTrainViewModel {
    /// Fan-out for the organizer-only feeds. Failures degrade to empty
    /// sections instead of blowing up the whole screen.
    internal func loadOrganizerSurfaces(read: Int, cache: Int) async {
        // The four reads go out together, so the invitations list adds no round trip (founder: a fix must not
        // slow a feature).
        let client = api
        let trainId = supportTrainId
        async let reservationsRead = try? client.request(
            SupportTrainsEndpoints.reservations(supportTrainId: trainId),
            as: SupportTrainReservationsResponse.self
        )
        async let organizersRead = try? client.request(
            SupportTrainActionsEndpoints.organizers(supportTrainId: trainId),
            as: SupportTrainOrganizersResponse.self
        )
        async let fundRead = try? client.request(
            SupportTrainActionsEndpoints.fund(supportTrainId: trainId),
            as: SupportTrainFundDTO.self
        )
        async let invitesRead = try? client.request(
            SupportTrainActionsEndpoints.invites(supportTrainId: trainId),
            as: SupportTrainInvitesResponse.self
        )
        let reservations = await reservationsRead
        let organizers = await organizersRead
        let fundSummary = await fundRead
        let invites = await invitesRead
        guard readIsCurrent(read, cache: cache) else { return }
        let helperIdentities = reservations?.reservations.filter { $0.status != "canceled" }.map { row -> String? in
            guard ["reserved", "delivered", "confirmed"].contains(row.status ?? "") else { return nil }
            if let id = row.helper?.id ?? row.userId, !id.isEmpty { return "user:\(id)" }
            guard let email = row.guestEmail?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !email.isEmpty else { return nil }
            return "guest:\(email.lowercased())"
        }
        let helperCount: Int? = helperIdentities.flatMap { ids in
            ids.contains { $0 == nil } ? nil : Set(ids.compactMap { $0 }).count
        }
        // Dropouts: signups cancelled by the helper or removed (B12).
        if let rows = reservations?.reservations {
            setDropouts(rows.filter { $0.status == "canceled" }.count)
        }
        replaceInvites(invites?.invites.filter { $0.inviteeUserId != nil } ?? [])
        replaceOrganizerSurfaces(
            helpers: Self.helperRows(
                reservations?.reservations ?? [],
                slots: slotRows,
                hasDeliveryAddress: hasDeliveryAddress,
                timeZoneId: trainTimeZoneId
            ),
            helpersFailed: reservations == nil,
            deliveredMeals: reservations?.reservations.filter {
                ["delivered", "confirmed"].contains($0.status ?? "") &&
                    ["cook", "takeout"].contains($0.contributionMode ?? "")
            }.count,
            helperCount: helperCount,
            organizers: Self.organizerRows(organizers?.organizers ?? []),
            fund: fundSummary
        )
    }

    // MARK: Lifecycle

    /// `POST /:id/publish` — a draft (back from Unpublish) goes live again;
    /// primary or co-organizer. The server's 422s (no open date, no recipient
    /// details) surface verbatim.
    func publishTrain() async {
        await run(
            SupportTrainsEndpoints.publish(supportTrainId: supportTrainId),
            success: "Train published",
            failure: "Couldn't publish this train."
        )
    }

    func pauseTrain() async {
        await run(
            SupportTrainActionsEndpoints.pause(supportTrainId: supportTrainId),
            success: "Train paused",
            failure: "Couldn't pause this train."
        )
    }

    func resumeTrain() async {
        await run(
            SupportTrainActionsEndpoints.resume(supportTrainId: supportTrainId),
            success: "Train resumed",
            failure: "Couldn't resume this train."
        )
    }

    func unpublishTrain() async {
        await run(
            SupportTrainActionsEndpoints.unpublish(supportTrainId: supportTrainId),
            success: "Back to draft",
            failure: "Couldn't unpublish this train."
        )
    }

    func archiveTrain() async {
        await run(
            SupportTrainActionsEndpoints.archive(supportTrainId: supportTrainId),
            success: "Train archived",
            failure: "Couldn't archive this train."
        )
    }

    /// `DELETE /:id`. Primary only; the backend 409s once helpers have
    /// committed or contributions exist, and that message is surfaced
    /// verbatim.
    func deleteTrain() async {
        guard !isSubmitting else { return }
        setSubmitting(true)
        defer { setSubmitting(false) }
        do {
            _ = try await api.request(
                SupportTrainActionsEndpoints.deleteTrain(supportTrainId: supportTrainId),
                as: EmptyResponse.self
            )
            markDeleted()
            toast = "Support train deleted"
        } catch {
            actionError = (error as? APIError)?.errorDescription ?? "Couldn't delete this train."
        }
    }

    // MARK: Co-organizers

    func addOrganizer(userId: String) async {
        guard !userId.isEmpty else { return }
        await run(
            SupportTrainActionsEndpoints.addOrganizer(
                supportTrainId: supportTrainId,
                body: AddSupportTrainOrganizerBody(userId: userId)
            ),
            success: "Co-organizer added",
            failure: "Couldn't add that co-organizer."
        )
    }

    // MARK: The train: where help goes, who can open it, invitations (A1, A2)

    /// `PATCH /:id { delivery_location }`.
    func updateDeliveryLocation(_ location: SupportTrainDeliveryLocationBody) async -> Bool {
        await run(
            SupportTrainActionsEndpoints.updateTrain(
                supportTrainId: supportTrainId,
                body: SupportTrainPatchBody(deliveryLocation: location)
            ),
            success: "Address saved",
            failure: "Couldn't save the address."
        )
    }

    /// `PATCH /:id { sharing_mode }`.
    func updateSharingMode(_ mode: String) async {
        await run(
            SupportTrainActionsEndpoints.updateTrain(
                supportTrainId: supportTrainId,
                body: SupportTrainPatchBody(sharingMode: mode)
            ),
            success: "Saved",
            failure: "Couldn't change who can open it."
        )
    }

    /// `POST /:id/invites { invitee_user_id }`.
    func inviteHelper(userId: String) async {
        guard !userId.isEmpty else { return }
        await run(
            SupportTrainActionsEndpoints.invite(
                supportTrainId: supportTrainId,
                body: SupportTrainInviteBody(inviteeUserId: userId)
            ),
            success: "Invited",
            failure: "Couldn't invite them."
        )
    }

    func removeOrganizer(userId: String) async {
        await run(
            SupportTrainActionsEndpoints.removeOrganizer(
                supportTrainId: supportTrainId,
                userId: userId
            ),
            success: "Co-organizer removed",
            failure: "Couldn't remove that co-organizer."
        )
    }

    // MARK: Slots

    /// - Parameter day: chosen on the calendar, at this device's midnight.
    func startAddSlot(on day: Date? = nil) {
        slotEditor = ManageSlotEditorState(
            slotId: nil,
            // Today where the train is, not the phone's or UTC's day (B4).
            slotDate: day ?? trainToday,
            slotLabel: "Dinner",
            supportMode: "meal",
            startTime: Self.defaultClock(hour: 17),
            endTime: Self.defaultClock(hour: 19)
        )
    }

    func startEditSlot(_ row: ManageSlotRow) {
        slotEditor = ManageSlotEditorState(
            slotId: row.id,
            slotDate: Self.slotDate(from: row.slotDate) ?? Date(),
            slotLabel: row.slotLabel,
            supportMode: row.supportMode,
            startTime: Self.clock(from: row.startTime) ?? Self.defaultClock(hour: 17),
            endTime: Self.clock(from: row.endTime) ?? Self.defaultClock(hour: 19)
        )
    }

    func dismissSlotEditor() {
        guard !isSubmitting else { return }
        slotEditor = nil
    }

    /// `POST /:id/slots` when adding, `PATCH /:id/slots/:slotId` when
    /// editing. Times are sent as `HH:mm` per both Joi schemas.
    func saveSlot(_ editor: ManageSlotEditorState) async {
        guard !isSubmitting else { return }
        slotEditor = editor
        var saved = false
        let date = Self.isoDateString(editor.slotDate)
        let start = Self.clockString(editor.startTime)
        let end = Self.clockString(editor.endTime)
        if let slotId = editor.slotId {
            saved = await run(
                SupportTrainActionsEndpoints.updateSlot(
                    supportTrainId: supportTrainId,
                    slotId: slotId,
                    body: UpdateSupportTrainSlotBody(
                        slotLabel: editor.slotLabel,
                        supportMode: editor.supportMode,
                        slotDate: date,
                        startTime: start,
                        endTime: end
                    )
                ),
                success: "Date updated",
                failure: "Couldn't update that date.",
                validatingSlot: editor
            )
        } else {
            saved = await run(
                SupportTrainsEndpoints.addSlot(
                    supportTrainId: supportTrainId,
                    body: AddSupportTrainSlotBody(
                        slotDate: date,
                        slotLabel: editor.slotLabel,
                        supportMode: editor.supportMode,
                        startTime: start,
                        endTime: end,
                        clientRequestId: editor.clientRequestId
                    )
                ),
                success: "Date added",
                failure: "Couldn't add that date.",
                validatingSlot: editor
            )
        }
        if saved { slotEditor = nil }
    }

    /// Removing a date is `PATCH … { status: "canceled" }` — the same
    /// call RN makes (`support-trains/[id]/manage.tsx:302`).
    func cancelSlot(slotId: String) async {
        await run(
            SupportTrainActionsEndpoints.updateSlot(
                supportTrainId: supportTrainId,
                slotId: slotId,
                body: UpdateSupportTrainSlotBody(status: "canceled")
            ),
            success: "Date removed",
            failure: "Couldn't remove that date."
        )
    }

    // MARK: Helper roster

    /// Organizer-side cancel — sends `organizer_reason` so the helper
    /// gets the "why" in their notification.
    func removeHelper(reservationId: String, reason: String?) async {
        let trimmed = reason?.trimmingCharacters(in: .whitespacesAndNewlines)
        await run(
            SupportTrainActionsEndpoints.cancelReservation(
                supportTrainId: supportTrainId,
                reservationId: reservationId,
                body: CancelReservationBody(
                    organizerReason: (trimmed?.isEmpty ?? true) ? nil : trimmed
                )
            ),
            success: "Slot reopened",
            failure: "Couldn't remove that helper."
        )
    }

    /// Share the exact address with one helper (or email a guest signup).
    /// The address itself never comes back in this response — the reload
    /// re-runs the server-side privacy gate.
    func shareExactAddress(reservationId: String) async {
        await run(
            SupportTrainActionsEndpoints.revealAddress(
                supportTrainId: supportTrainId,
                reservationId: reservationId
            ),
            success: "Exact location shared",
            failure: "Couldn't share the exact location."
        )
    }

    func confirmDelivery(reservationId: String) async {
        await run(
            SupportTrainActionsEndpoints.confirmDelivery(
                supportTrainId: supportTrainId,
                reservationId: reservationId
            ),
            success: "Delivery confirmed",
            failure: "Couldn't confirm that delivery."
        )
    }

    // MARK: Nudge

    /// Drafting needs AI and sending doesn't, so when the draft fails the
    /// editor opens with a simple reminder and a note instead of an alert.
    func draftNudge() async {
        guard !isSubmitting else { return }
        setSubmitting(true)
        defer { setSubmitting(false) }
        do {
            let response: SupportTrainNudgeDraftResponse = try await api.request(
                SupportTrainActionsEndpoints.draftNudge(supportTrainId: supportTrainId)
            )
            nudgeDraft = response.message ?? ""
            nudgeDraftNote = nil
        } catch {
            guard case let .loaded(content) = state else {
                actionError = (error as? APIError)?.errorDescription ?? "Couldn't draft a reminder."
                return
            }
            nudgeDraft = Self.fallbackNudge(title: content.title, openDates: content.slotsOpen)
            nudgeDraftNote = "Couldn't draft a reminder. Here's a simple one you can edit and send."
        }
    }

    func sendNudge() async {
        let message = (nudgeDraft ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty, !isSubmitting else { return }
        setSubmitting(true)
        defer { setSubmitting(false) }
        do {
            _ = try await api.request(
                SupportTrainActionsEndpoints.sendNudge(
                    supportTrainId: supportTrainId,
                    body: SupportTrainNudgeBody(message: message)
                ),
                as: EmptyResponse.self
            )
            nudgeDraft = nil
            nudgeDraftNote = nil
            toast = "Reminder posted to the campaign chat"
        } catch {
            actionError = (error as? APIError)?.errorDescription ?? "Couldn't send that reminder."
        }
    }

    func discardNudge() {
        nudgeDraft = nil
        nudgeDraftNote = nil
    }

    // MARK: Gift fund

    func enableFund(goalDollars: Int?) async {
        let goalCents = goalDollars.map { $0 * 100 }
        await run(
            SupportTrainActionsEndpoints.enableFund(
                supportTrainId: supportTrainId,
                body: EnableSupportTrainFundBody(goalAmount: goalCents)
            ),
            success: "Gift fund enabled",
            failure: "Couldn't enable the gift fund."
        )
    }

    func disableFund() async {
        await run(
            SupportTrainActionsEndpoints.disableFund(supportTrainId: supportTrainId),
            success: "Gift fund disabled",
            failure: "Couldn't disable the gift fund."
        )
    }

    // MARK: Confirms

    func requestConfirm(_ confirm: ManageDestructiveConfirm) {
        pendingConfirm = confirm
    }

    func dismissConfirm() {
        pendingConfirm = nil
    }

    /// Run one confirmed destructive action. The view passes the `kind`
    /// captured at tap time — SwiftUI clears `pendingConfirm` through the
    /// alert binding before the task starts.
    func perform(_ kind: ManageDestructiveConfirm.Kind) async {
        pendingConfirm = nil
        switch kind {
        case .unpublishTrain: await unpublishTrain()
        case .archiveTrain: await archiveTrain()
        case .deleteTrain: await deleteTrain()
        case let .cancelSlot(slotId): await cancelSlot(slotId: slotId)
        case let .removeOrganizer(userId): await removeOrganizer(userId: userId)
        case let .removeHelper(reservationId): await removeHelper(reservationId: reservationId, reason: nil)
        case .disableFund: await disableFund()
        }
    }

    func acknowledgeActionError() {
        actionError = nil
    }

    /// A change made here: the screen store's copies of this train (its
    /// detail) and of the trains lists are out of date.
    func markTrainChanged() {
        ScreenStore.store(for: api).markStale(topics: [ScreenTopic.supportTrain(supportTrainId), ScreenTopic.supportTrains])
    }

    // MARK: - Plumbing

    @discardableResult
    private func run(
        _ endpoint: Endpoint,
        success: String,
        failure: String,
        validatingSlot editor: ManageSlotEditorState? = nil
    ) async -> Bool {
        guard !isSubmitting else { return false }
        actionError = nil
        setSubmitting(true)
        defer { setSubmitting(false) }
        do {
            if let editor {
                let saved = try await api.request(endpoint, as: SupportTrainSlotDTO.self)
                guard UUID(uuidString: saved.id) != nil,
                      editor.slotId == nil || saved.id == editor.slotId,
                      saved.slotDate == Self.isoDateString(editor.slotDate),
                      saved.slotLabel == editor.slotLabel,
                      saved.supportMode == editor.supportMode,
                      saved.startTime.map({ String($0.prefix(5)) }) == Self.clockString(editor.startTime),
                      saved.endTime.map({ String($0.prefix(5)) }) == Self.clockString(editor.endTime)
                else { throw APIError.invalidResponse }
            } else {
                _ = try await api.request(endpoint, as: EmptyResponse.self)
            }
            markTrainChanged()
            await load()
            toast = success
            return true
        } catch {
            actionError = (error as? APIError)?.errorDescription ?? failure
            return false
        }
    }

    // MARK: - Projection helpers

    internal nonisolated static func helperRows(
        _ reservations: [SupportTrainReservationDTO],
        slots: [ManageSlotRow],
        hasDeliveryAddress: Bool = true,
        timeZoneId: String? = nil
    ) -> [ManageHelperRow] {
        let slotById = Dictionary(uniqueKeysWithValues: slots.map { ($0.id, $0) })
        // A cancelled signup is a dropout (counted above), not a helper on the train (B12).
        return reservations.filter { $0.status != "canceled" }.map { reservation in
            let slot = reservation.slotId.flatMap { slotById[$0] }
            let contribution = [
                contributionSummary(reservation),
                arrivalLabel(reservation.estimatedArrivalAt, timeZoneId: timeZoneId).map { "arrives \($0)" }
            ]
            .compactMap { $0 }
            .joined(separator: " · ")
            return ManageHelperRow(
                id: reservation.id,
                name: reservation.displayName,
                slotLabel: slot.map { "\($0.slotLabel) · \($0.dateLabel)" } ?? "",
                contribution: contribution,
                status: reservation.status ?? "reserved",
                isGuest: reservation.isGuestSignup,
                exactAddressShared: reservation.exactAddressShared ?? false,
                hasDeliveryAddress: hasDeliveryAddress,
                note: reservation.noteToRecipient
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .flatMap { $0.isEmpty ? nil : $0 }
            )
        }
    }

    /// "Home-cooked meal: Lentil soup", "Takeout / delivery: Thai Palace": what the helper brings,
    /// named as the web train pages name it.
    internal nonisolated static func contributionSummary(_ reservation: SupportTrainReservationDTO) -> String? {
        let mode = reservation.contributionMode ?? ""
        let label: String? = switch mode {
        case "": nil
        case "cook": "Home-cooked meal"
        case "takeout": "Takeout / delivery"
        case "groceries": "Groceries"
        default: mode.replacingOccurrences(of: "_", with: " ")
        }
        let detail = [reservation.dishTitle, reservation.restaurantName].compactMap { $0 }.first { !$0.isEmpty }
        let parts = [label, detail].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ": ")
    }

    /// The helper's estimated arrival ("2026-10-12T00:30:00+00:00") as "5:30 pm" in this phone's time zone.
    /// An arrival in the train's zone (B4).
    internal nonisolated static func arrivalLabel(_ iso: String?, timeZoneId: String? = nil) -> String? {
        guard let iso, !iso.isEmpty else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let fractional = parser.date(from: iso)
        parser.formatOptions = [.withInternetDateTime]
        guard let date = fractional ?? parser.date(from: iso) else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZoneId.flatMap(TimeZone.init(identifier:)) ?? .current
        formatter.dateFormat = "h:mm a"
        return formatter.string(from: date).lowercased()
    }

    /// The reminder the editor opens with when the AI draft fails, written here from the
    /// train's title and open-date count. Mirrors Android `ManageTrainViewModel.fallbackNudge`.
    internal nonisolated static func fallbackNudge(title: String, openDates: Int) -> String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let train = trimmed.isEmpty ? "This Support Train" : trimmed
        let stillOpen = switch openDates {
        case 1: "still has 1 open date. If you can take it"
        case 2...: "still has \(openDates) open dates. If you can take one"
        default: "still has open dates. If you can take one"
        }
        return "\(train) \(stillOpen), please sign up on the train's page. Thank you!"
    }

    internal nonisolated static func organizerRows(
        _ organizers: [SupportTrainOrganizerRowDTO]
    ) -> [ManageOrganizerRow] {
        organizers.map { organizer in
            ManageOrganizerRow(
                id: organizer.id,
                userId: organizer.userId ?? organizer.user?.id,
                name: organizer.displayName,
                role: organizer.role ?? "co_organizer",
                isPrimary: organizer.isPrimary
            )
        }
    }

    internal nonisolated static func slotRows(_ slots: [SupportTrainSlotDTO]) -> [ManageSlotRow] {
        slots
            .filter { ($0.status ?? "open") != "canceled" }
            .map { slot in
                let date = slotDate(from: slot.slotDate)
                let window = [slot.startTime, slot.endTime]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .map { displayTime($0) }
                    .joined(separator: " – ")
                let filled = slot.filledCount ?? 0
                let badge: String = if slot.status == "completed" {
                    "Completed"
                } else if filled > 0 || slot.status == "full" {
                    "Reserved"
                } else {
                    "Open"
                }
                return ManageSlotRow(
                    id: slot.id,
                    dateLabel: date.map { longDateLabel($0) } ?? (slot.slotDate ?? ""),
                    metaLabel: [slot.slotLabel, window.isEmpty ? nil : window]
                        .compactMap { $0 }
                        .joined(separator: " · "),
                    badge: badge,
                    slotDate: slot.slotDate ?? "",
                    slotLabel: slot.slotLabel ?? "Dinner",
                    supportMode: slot.supportMode ?? "meal",
                    startTime: slot.startTime,
                    endTime: slot.endTime,
                    filledCount: filled,
                    status: slot.status ?? "open"
                )
            }
    }

    // MARK: - Date helpers

    internal nonisolated static func slotDate(from value: String?) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.date(from: String(value.prefix(10)))
    }

    internal nonisolated static func isoDateString(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    internal nonisolated static func longDateLabel(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "EEEE, MMMM d"
        return formatter.string(from: date)
    }

    internal nonisolated static func clock(from value: String?) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        for pattern in ["HH:mm:ss", "HH:mm"] {
            formatter.dateFormat = pattern
            if let date = formatter.date(from: value) { return date }
        }
        return nil
    }

    /// `HH:mm` — the shape both slot schemas validate.
    /// "17:00:00" → "5:00 pm", the way the train's detail shows a slot's times.
    internal nonisolated static func displayTime(_ value: String) -> String {
        guard let date = clock(from: value) else { return value }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "h:mm a"
        return formatter.string(from: date).lowercased()
    }

    internal nonisolated static func clockString(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    internal nonisolated static func defaultClock(hour: Int) -> Date {
        var components = DateComponents()
        components.hour = hour
        components.minute = 0
        return Calendar(identifier: .gregorian).date(from: components) ?? Date()
    }
}

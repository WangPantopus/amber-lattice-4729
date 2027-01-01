//
//  SupportTrainDetailViewModel.swift
//  Pantopus
//
//  A10.9 — VM for the participant-facing Support Train detail screen.
//  Distinct from the organizer-only `ReviewSignupsViewModel`. `load()`
//  fetches `GET /api/support-trains/:id` (`SupportTrainsEndpoints.detail`)
//  and projects the privacy-gated payload into `SupportTrainDetailContent`
//  via `project(_:)`. The state machine matches the four-state mobile
//  contract (loading / loaded / error); fully-covered is *not* empty —
//  it's a celebrated loaded variant.
//
//  Previews + chrome tests still seed deterministic state via
//  `init(seedState:)` / `init(content:)`, and QA can inject the offline
//  `resolver` (defaulting to `SupportTrainDetailSampleData`). When neither
//  is supplied the VM hits the backend.
//
//  PROJECTION GAPS (degrade gracefully): the detail endpoint returns each
//  slot's filled/capacity counts but not the helper or dish that covered
//  it (that's the organizer-only `/:id/reservations` feed), and carries no
//  recipient identity tag / verified flag / full contributor roster. So
//  covered rows render without a dish author, the contributor strip is
//  built from `organizers`, and the recipient identity defaults to `.home`.
//

// swiftlint:disable file_length type_body_length

import Foundation
import Observation

@Observable
@MainActor
public final class SupportTrainDetailViewModel {
    public enum State: Equatable, Sendable {
        case loading
        case loaded(SupportTrainDetailContent)
        case error(message: String)
    }

    public typealias Resolver = @MainActor @Sendable (String) -> SupportTrainDetailContent?

    public private(set) var state: State = .loading

    /// Set while a reserve / leave / deliver round-trip is in flight so
    /// the affordances disable instead of double-firing.
    public private(set) var isSubmitting = false
    /// Transient confirmation copy ("You're signed up").
    public var toast: String?
    /// Last action failure, surfaced as an inline banner + alert.
    public var actionError: String?
    /// A pull to refresh failed while the train stays on screen (a toast).
    public var refreshFailureMessage: String?

    /// Shown when "Sign up for a slot" finds nothing open — a notice, not a failure.
    public static let noOpenDatesNotice = "There are no open dates left on this train."

    /// Alert title for `actionError`.
    public var actionErrorTitle: String {
        actionError == Self.noOpenDatesNotice ? "No open dates" : "Something went wrong"
    }

    /// Slot the reserve sheet is open for. `nil` hides the sheet;
    /// `.some(nil)` opens it on the slot-picker step.
    public var reserveSelection: ReserveSheetSelection?
    /// A signup landed, or someone changed the train, while the sheet was
    /// up — refresh on dismissal.
    private var pendingReserveRefresh = false

    let trainId: String
    private let api: APIClient
    /// Only safe train/slot fields enter this memory-only store.
    private let store: ScreenStore
    private let sessionScope: HomeClaimSessionScope
    private var readGeneration = 0
    private var safeContent: SupportTrainDetailContent?
    public private(set) var recipientDetailsAvailable = false
    /// Recipient-only delivery review is never stored in the preview cache.
    public private(set) var deliveryRows: [SlotRowContent]?
    public private(set) var deliveryLoadError: String?
    /// The viewer's own signups and the train's zone from the last read, for "Edit" on a signup (B1).
    private var ownReservations: [SupportTrainMyReservationDTO] = []
    public private(set) var trainTimeZoneId: String?
    /// Offline override. When set, `load()` resolves from it instead of the
    /// network — used by QA / previews to swap variants on a row tap.
    private let resolver: Resolver?
    /// When a caller seeds an explicit state (previews / tests for the
    /// loading + error chrome), `load()` becomes a no-op so the seed sticks.
    private let seeded: Bool

    /// Public entry point — carries no `APIClient` (the client and `.shared`
    /// are module-internal) so views / previews / QA construct the screen
    /// without referencing it.
    public convenience init(trainId: String, resolver: Resolver? = nil) {
        self.init(trainId: trainId, api: .shared, resolver: resolver)
    }

    /// Designated init — module-internal because `APIClient` is. Tests
    /// inject a stubbed client here.
    init(
        trainId: String,
        api: APIClient,
        resolver: Resolver? = nil,
        identity: (() -> String?)? = nil
    ) {
        self.trainId = trainId
        self.api = api
        store = ScreenStore.store(for: api)
        sessionScope = HomeClaimSessionScope(api: api, identity: identity)
        self.resolver = resolver
        seeded = false
        // The store's copy shows in the first frame (opening the train again).
        if resolver == nil, let copy = store.peek(endpoint, as: SupportTrainDetailDTO.self) {
            let content = Self.project(copy.value)
            safeContent = content
            state = .loaded(content)
        }
    }

    /// Seed an explicit state — used by previews and tests to exercise the
    /// loading / error chrome deterministically. `load()` does nothing once
    /// seeded.
    public init(seedState: State, trainId: String = "seeded") {
        self.trainId = trainId
        api = .shared
        store = .shared
        sessionScope = HomeClaimSessionScope(api: .shared)
        resolver = nil
        state = seedState
        seeded = true
        recipientDetailsAvailable = true
    }

    /// Convenience for previews — seed with a known content payload.
    public convenience init(content: SupportTrainDetailContent) {
        self.init(seedState: .loaded(content), trainId: content.trainId)
    }

    /// Safe train/slot content is instant; recipient details always re-check.
    public func load() async {
        await fetch()
    }

    /// Pull to refresh and Try again: always asks the server.
    public func refresh() async {
        await fetch(announcesFailure: true)
    }

    /// A change signal names this train (`supporttrain:{id}`).
    func isAffected(by note: Notification) -> Bool {
        note.names(topic: ScreenTopic.supportTrain(trainId))
    }

    /// Someone took or left a slot, or the organizer changed the train, while
    /// it's on screen: re-read what went stale. With the reserve sheet up the
    /// re-read waits for it to close, so the slot options don't change under
    /// the helper mid-signup.
    public func refreshFromSignal() async {
        guard reserveSelection == nil || !recipientDetailsAvailable else {
            pendingReserveRefresh = true
            return
        }
        await load()
    }

    private var endpoint: Endpoint {
        SupportTrainsEndpoints.detail(supportTrainId: trainId)
    }

    private func fetch(announcesFailure: Bool = false) async {
        guard !seeded else { return }
        // Keep a loaded train on screen while reloading (a helper action
        // re-reads it), as Manage does; the skeleton is for the first load.
        if case .loaded = state {} else { state = .loading }
        if let resolver {
            guard let content = resolver(trainId) else {
                state = .error(message: "Couldn't load this support train.")
                return
            }
            state = .loaded(content)
            recipientDetailsAvailable = true
            return
        }
        readGeneration += 1
        let read = readGeneration
        let cache = store.generation
        deliveryRows = nil
        deliveryLoadError = nil
        do {
            try requireCurrentRead(read, cache: cache)
            let reply = try await api.requestDataResponse(endpoint)
            try requireCurrentRead(read, cache: cache)
            let dto = try ScreenStore.decoder().decode(SupportTrainDetailDTO.self, from: reply.data)
            let safeData = try Self.safePreviewData(reply.data)
            safeContent = try Self.project(ScreenStore.decoder().decode(SupportTrainDetailDTO.self, from: safeData))
            // Never put the mixed response into the store. Only this allowlisted
            // preview may survive closing/backgrounding; no ETag can skip rechecking.
            try store.put(
                endpoint,
                data: safeData,
                kind: .supportTrain,
                topics: [ScreenTopic.supportTrain(trainId)],
                showsBeforeRecheck: true
            )
            state = .loaded(Self.project(dto))
            ownReservations = dto.myReservations ?? []
            slotDates = Dictionary(dto.liveSlots.compactMap { slot in slot.slotDate.map { (slot.id, $0) } }) { first, _ in first }
            signupsChangeable = !["completed", "archived"].contains(dto.status ?? "")
            trainTodayKey = dto.trainToday
            trainTimeZoneId = dto.timezone
            recipientDetailsAvailable = true
            if Self.viewerRole(dto) == .recipient {
                await fetchRecipientDeliveries(dto, read: read, cache: cache)
            }
        } catch {
            guard read == readGeneration, cache == store.generation,
                  sessionScope.isCurrent, !(error is CancellationError) else { return }
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load this support train."
            redactRecipientDetails()
            if ScreenStore.isRefusal(error) {
                store.remove(endpoint)
                safeContent = nil
                state = .error(message: message)
            } else if case .loaded = state {
                if announcesFailure { refreshFailureMessage = message }
            } else {
                state = .error(message: message)
            }
        }
    }

    private func requireCurrentRead(_ read: Int, cache: Int) throws {
        guard sessionScope.isCurrent, read == readGeneration, cache == store.generation else { throw CancellationError() }
        try Task.checkCancellation()
    }

    /// Keep the sheet and its unsent fields alive while dropping server secrets.
    public func suspend() {
        guard !seeded, resolver == nil else { return }
        readGeneration += 1
        redactRecipientDetails()
    }

    private func redactRecipientDetails() {
        recipientDetailsAvailable = false
        deliveryRows = nil
        deliveryLoadError = nil
        // Keep what was on screen (story, dates, allergies) while it is checked again; only the
        // exact address and instructions go (B5). The stored preview is the fallback on a cold start.
        if case let .loaded(current) = state {
            state = .loaded(current.withoutPrivateDetails())
        } else if let safeContent {
            state = .loaded(safeContent)
        }
    }

    /// Unknown fields are excluded too: adding a server field must not opt it into caching.
    private nonisolated static func safePreviewData(_ data: Data) throws -> Data {
        guard let body = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw APIError.invalidResponse }
        let allowed: Set<String> = ["id", "title", "status", "published_at"]
        var safe = body.filter { allowed.contains($0.key) }
        safe["support_modes"] = (body["support_modes"] as? [String: Any])?
            .filter { ["home_cooked_meals", "takeout", "groceries"].contains($0.key) }
        let slotFields: Set<String> = [
            "id",
            "slot_date",
            "slot_label",
            "support_mode",
            "start_time",
            "end_time",
            "status",
            "filled_count",
            "capacity",
            "is_past"
        ]
        safe["slots"] = (body["slots"] as? [[String: Any]])?.map { row in row.filter { slotFields.contains($0.key) } }
        return try JSONSerialization.data(withJSONObject: safe)
    }

    /// An action here changed the train: its copy and the trains lists are
    /// out of date, and the train is read again now.
    private func reloadAfterChange() async {
        store.markStale(topics: [ScreenTopic.supportTrain(trainId), ScreenTopic.supportTrains])
        await fetch()
    }

    /// The helper's own upcoming signup as the Edit signup form takes it, or nil when it can't be
    /// edited (delivered, read by an older server without its version, or one the server refuses:
    /// the train has ended or the date is behind the train's today).
    public func editableReservation(id: String?) -> SupportTrainReservationDTO? {
        guard let id, let own = ownReservations.first(where: { $0.id == id }),
              own.status == "reserved", own.updatedAt != nil, signupsChangeable else { return nil }
        if let date = slotDates[own.slotId ?? ""], date < trainTodayKey { return nil }
        return SupportTrainReservationDTO(
            id: own.id,
            slotId: own.slotId,
            userId: nil,
            guestName: nil,
            status: own.status,
            contributionMode: own.contributionMode,
            dishTitle: own.dishTitle,
            restaurantName: own.restaurantName,
            estimatedArrivalAt: own.estimatedArrivalAt,
            noteToRecipient: own.noteToRecipient,
            privateNoteToOrganizer: own.privateNoteToOrganizer,
            createdAt: own.createdAt,
            updatedAt: own.updatedAt,
            canceledAt: nil,
            helper: nil,
            slotDate: slotDates[own.slotId ?? ""]
        )
    }

    /// Slot dates by id, from the last read.
    private var slotDates: [String: String] = [:]
    /// Whether the last read train still takes a helper's change, and its today (`YYYY-MM-DD`).
    private var signupsChangeable = true
    private var trainTodayKey = ""

    /// Convenience accessor used by the dock-handler hook in the view.
    public var currentContent: SupportTrainDetailContent? {
        if case let .loaded(content) = state { return content }
        return nil
    }

    public var isFullyCovered: Bool {
        currentContent?.isFullyCovered ?? false
    }

    // MARK: - Helper actions (S1)

    /// Open the reserve sheet. Pass a slot id to skip the picker step.
    public func startReserve(slotId: String? = nil) {
        guard let content = currentContent, !content.reserveOptions.isEmpty else {
            actionError = Self.noOpenDatesNotice
            return
        }
        let resolved = slotId.flatMap { candidate in
            content.reserveOptions.first { $0.id == candidate }?.id
        }
        reserveSelection = ReserveSheetSelection(slotId: resolved)
    }

    /// Closes the sheet and — when a signup landed or the train changed —
    /// refreshes the screen. The refresh is deferred to dismissal on
    /// purpose: calling `load()` while the sheet is up would change the
    /// options its steps read. Also the sheet's `onDismiss`, so a swipe
    /// down refreshes too (a second call finds nothing pending).
    public func dismissReserve() {
        reserveSelection = nil
        guard pendingReserveRefresh else { return }
        pendingReserveRefresh = false
        Task { await reloadAfterChange() }
    }

    /// `POST /:id/slots/:slotId/reserve`. Returns an error message on
    /// failure (the sheet renders it inline, matching RN's ReserveSheet
    /// error box) and `nil` on success.
    public func reserve(slotId: String, body: ReserveSlotBody) async -> String? {
        guard sessionScope.isCurrent,
              recipientDetailsAvailable else { return "Check the recipient details before signing up. Please retry." }
        guard !isSubmitting else { return nil }
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            _ = try await api.request(
                SupportTrainActionsEndpoints.reserve(
                    supportTrainId: trainId,
                    slotId: slotId,
                    body: body
                ),
                as: EmptyResponse.self
            )
            pendingReserveRefresh = true
            toast = "You're signed up"
            return nil
        } catch {
            // The date was just taken, has passed, or signups stopped: show the train as it is now (B6).
            let raw = (error as? APIError)?.errorDescription ?? "\(error)"
            let stale = [
                "SLOT_FULL", "SLOT_NOT_OPEN", "SLOT_PASSED", "INVALID_STATE", "no longer open",
                "already full", "just filled", "passed", "isn’t taking", "paused"
            ]
            if stale.contains(where: raw.contains) {
                pendingReserveRefresh = true
            }
            return Self.reserveFailureMessage(for: error)
        }
    }

    /// `POST /:id/reservations/:rid/cancel` with `helper_reason` — the
    /// helper leaving their own slot (RN `handleLeaveSlot`).
    public func leaveSlot(reservationId: String, reason: String?) async {
        await perform(
            SupportTrainActionsEndpoints.cancelReservation(
                supportTrainId: trainId,
                reservationId: reservationId,
                body: CancelReservationBody(helperReason: reason?.isEmpty == true ? nil : reason)
            ),
            success: "Slot reopened",
            failure: "Failed to leave this slot."
        )
    }

    /// `POST /:id/reservations/:rid/deliver` — helper marks their own
    /// contribution delivered.
    public func markDelivered(reservationId: String) async {
        await perform(
            SupportTrainActionsEndpoints.markDelivered(
                supportTrainId: trainId,
                reservationId: reservationId
            ),
            success: "Marked delivered",
            failure: "Failed to mark this as delivered."
        )
    }

    /// `POST /:id/reservations/:rid/confirm` — recipient / organizer
    /// confirms a delivered contribution.
    public func confirmDelivery(reservationId: String) async {
        await perform(
            SupportTrainActionsEndpoints.confirmDelivery(
                supportTrainId: trainId,
                reservationId: reservationId
            ),
            success: "Delivery confirmed",
            failure: "Failed to confirm this delivery."
        )
    }

    /// Stored dietary values are keys ("tree_nut_allergy"); helpers read
    /// "Tree nut allergy", as the web shows them.
    nonisolated static func dietaryLabel(_ value: String) -> String {
        let spaced = value.replacingOccurrences(of: "_", with: " ").trimmingCharacters(in: .whitespaces)
        guard let first = spaced.first else { return value }
        return first.uppercased() + spaced.dropFirst()
    }

    private func perform(_ endpoint: Endpoint, success: String, failure: String) async {
        guard !isSubmitting else { return }
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            _ = try await api.request(endpoint, as: EmptyResponse.self)
            await reloadAfterChange()
            toast = success
        } catch {
            actionError = (error as? APIError)?.errorDescription ?? failure
        }
    }

    public func acknowledgeToast() {
        toast = nil
    }

    public func acknowledgeActionError() {
        actionError = nil
    }

    /// RN maps the three reserve-specific 409 codes onto friendlier copy
    /// (`components/support-trains/ReserveSheet.tsx:138`); mirror it.
    nonisolated static func reserveFailureMessage(for error: any Error) -> String {
        let raw = (error as? APIError)?.errorDescription ?? "\(error)"
        if raw.contains("SLOT_FULL") || raw.contains("SLOT_NOT_OPEN") || raw.contains("no longer open") {
            return "This slot was just filled. Please refresh and try another."
        }
        if raw.contains("ALREADY_RESERVED") || raw.contains("already have a reservation") {
            return "You already have a reservation on this slot."
        }
        return raw.isEmpty ? "Failed to reserve. Please try again." : raw
    }

    // MARK: - Default resolver

    /// Static offline resolver — returns the fully-covered fixture when the
    /// caller passes a `covered` / `full` train id, otherwise the populated
    /// fixture. Inject via `init(trainId:resolver:)` for QA without a
    /// backend round-trip.
    @MainActor
    public static let defaultResolver: Resolver = { trainId in
        let lowered = trainId.lowercased()
        if lowered.contains("covered") || lowered.contains("full") {
            return SupportTrainDetailSampleData.fullyCovered
        }
        return SupportTrainDetailSampleData.populated
    }
}

// MARK: - Projection (DTO → content)

extension SupportTrainDetailViewModel {
    /// The person the train is for reads the signups list (the server lets them, as Android and
    /// web do) to see who is coming by name and which deliveries wait for their confirmation.
    private func fetchRecipientDeliveries(_ dto: SupportTrainDetailDTO, read: Int, cache: Int) async {
        do {
            let response: SupportTrainReservationsResponse = try await api.request(
                SupportTrainsEndpoints.reservations(supportTrainId: trainId)
            )
            try requireCurrentRead(read, cache: cache)
            state = .loaded(Self.project(dto, helpers: response.reservations))
            deliveryRows = response.reservations.filter { $0.status == "delivered" }.map { reservation in
                let date = Self.parseSlotDate(reservation.slotDate)
                return SlotRowContent(
                    id: reservation.id,
                    dayLabel: date.map { Self.format($0, "EEE") } ?? "",
                    dateLabel: date.map { Self.format($0, "d") } ?? "",
                    state: .covered,
                    author: Self.helperAuthor(reservation),
                    title: reservation.dishTitle ?? reservation.restaurantName ?? "Contribution",
                    subtitle: "Awaiting your confirmation",
                    reservationId: reservation.id,
                    reservationStatus: reservation.status
                )
            }
        } catch {
            guard read == readGeneration, cache == store.generation,
                  sessionScope.isCurrent, !(error is CancellationError) else { return }
            deliveryLoadError = (error as? APIError)?.errorDescription ?? "Couldn't load deliveries. Please try again."
        }
    }

    /// Pure mapping from the `GET /:id` payload to the render model.
    /// `nonisolated` so unit tests can assert it without an actor hop.
    /// `helpers` is the signups list, read only for the person the train is for: it names who covers each date.
    nonisolated static func project(
        _ dto: SupportTrainDetailDTO,
        helpers: [SupportTrainReservationDTO]? = nil
    ) -> SupportTrainDetailContent {
        // A removed date is never shown or counted (A10); "today" is the train's own day (B4).
        let slots = dto.liveSlots
        let today = parseSlotDate(dto.trainToday) ?? localToday()
        let zoneId = dto.timezone
        let reservations = dto.myReservations ?? []
        let organizers = dto.organizers ?? []

        let covered = slots.filter(\.isCovered)
        let slotsTotal = slots.count
        let slotsFilled = covered.count
        let title = dto.title ?? dto.recipientSummary ?? "Support train"
        let primary = organizers.first
        let primaryName = primary?.user?.name ?? MadeUpUsername.chosen(primary?.user?.username)

        let typeDates = TypeDatesCardContent(
            kind: kind(from: dto.supportModes),
            title: title,
            dateRange: dateRange(slots: slots),
            daysLeft: daysLeft(slots: slots, status: dto.status, today: today),
            slotsFilled: slotsFilled,
            slotsTotal: slotsTotal,
            // `/:id` carries no helper roster. Organizers aren't helpers, so the
            // strip shows the signup count alone rather than their faces.
            contributors: [],
            extraCount: 0,
            status: dto.status
        )

        let isFull = typeDates.isFullyCovered

        let mineSlotIds = Set(reservations.compactMap(\.slotId))
        let openSlots = slots
            .filter {
                !$0.isCovered && ($0.status ?? "open") == "open" && !mineSlotIds.contains($0.id)
                    && !isPast($0, today)
            }
            .sorted { ($0.slotDate ?? "") < ($1.slotDate ?? "") }
        let role = viewerRole(dto)
        let trainModes = enabledModes(dto.supportModes)

        return SupportTrainDetailContent(
            trainId: dto.id,
            recipient: recipient(dto: dto, primaryName: primaryName),
            typeDates: typeDates,
            calendarDays: calendar(slots: slots, reservations: reservations, today: today),
            sections: sections(
                slots: slots,
                reservations: reservations,
                // The person the train is for gets the "Who's coming" list (named once the signups load).
                helpers: role == .recipient ? (helpers ?? []) : nil,
                today: today,
                zoneId: zoneId
            ),
            hostedBy: hostedBy(primaryName: primaryName, primaryUserId: primary?.user?.id),
            // Organizers run the train from Manage; the person it is for isn't asked to sign up (B2).
            dock: role.isOrganizer ? .manage
                : role == .recipient ? .noDock
                : signupsClosedReason(status: dto.status).map { .closed(reason: $0) }
                ?? (isFull ? .sendCardAndBackup : .signUp(label: "Sign up for a slot")),
            celebrationBanner: isFull
                ? SupportTrainDetailContent.CelebrationBanner(
                    title: "Every slot is covered",
                    // No backup sign-up exists yet (see the dock), so don't offer one,
                    // and don't repeat the title.
                    body: "Thank you, everyone. No more sign-ups are needed right now."
                )
                : nil,
            reserveOptions: openSlots.map { reserveOption(for: $0, trainModes: trainModes) },
            reserveContext: ReserveSheetContext(
                enabledModes: trainModes,
                restrictionChips: ((dto.dietaryRestrictions ?? []) + (dto.dietaryPreferences ?? []))
                    .map(Self.dietaryLabel),
                contactlessPreferred: dto.contactlessPreferred ?? false,
                timeZoneId: zoneId,
                coveredDates: slots.filter { $0.isCovered && !isPast($0, today) }.compactMap(\.slotDate),
                ownDates: slots.filter { mineSlotIds.contains($0.id) && !isPast($0, today) }.compactMap(\.slotDate),
                today: dto.trainToday
            ),
            viewerRole: role,
            exactAddress: dto.address?.address?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
                ? dto.address?.singleLineLabel
                : nil,
            deliveryInstructions: dto.deliveryInstructions,
            updates: updateCards(dto.updates ?? [], organizers: organizers),
            chatRoomId: dto.chatThreadId,
            helperDetails: helperDetails(dto)
        )
    }

    /// What helpers should know, as the web's Details tab lists it (A14). Instructions come only to
    /// people the server shows the address to.
    nonisolated static func helperDetails(_ dto: SupportTrainDetailDTO) -> [SupportTrainDetailContent.HelperDetailLine] {
        typealias Line = SupportTrainDetailContent.HelperDetailLine
        var lines: [Line] = []
        let allergies = (dto.dietaryRestrictions ?? []).map(dietaryLabel)
        if !allergies.isEmpty { lines.append(Line(label: "Allergies", value: allergies.joined(separator: ", "))) }
        let diet = (dto.dietaryPreferences ?? []).map(dietaryLabel)
        if !diet.isEmpty { lines.append(Line(label: "Diet", value: diet.joined(separator: ", "))) }
        if let size = dto.householdSize, size > 0 {
            lines.append(Line(label: "Household", value: size == 1 ? "1 person" : "\(size) people"))
        }
        if let start = dto.preferredDropoffWindow?.startTime, !start.isEmpty {
            let end = dto.preferredDropoffWindow?.endTime
            let window = (end?.isEmpty == false) ? "\(shortTime(start)) – \(shortTime(end ?? ""))" : "From \(shortTime(start))"
            lines.append(Line(label: "Drop-off", value: window))
        }
        if dto.contactlessPreferred == true { lines.append(Line(label: "Contactless", value: "Leave it at the door")) }
        if let special = dto.specialInstructions?.trimmingCharacters(in: .whitespacesAndNewlines), !special.isEmpty {
            lines.append(Line(label: "Instructions", value: special))
        }
        return lines
    }

    /// The organizers' updates in the API's order (newest first), each signed by the organizer
    /// who posted it. A made-up username is never shown; "Organizer" stands in, as on the web.
    nonisolated static func updateCards(
        _ updates: [SupportTrainUpdateDTO],
        organizers: [SupportTrainOrganizerDTO]
    ) -> [TrainUpdateCard] {
        var names: [String: String] = [:]
        for user in organizers.compactMap(\.user) where names[user.id] == nil {
            if let name = user.name ?? MadeUpUsername.chosen(user.username) { names[user.id] = name }
        }
        return updates.compactMap { update in
            let body = (update.body ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !body.isEmpty else { return nil }
            return TrainUpdateCard(
                id: update.id,
                author: update.authorUserId.flatMap { names[$0] } ?? "Organizer",
                timeLabel: updateTimeLabel(update.createdAt),
                body: body
            )
        }
    }

    /// "just now", "5m ago", "2h ago", then "Oct 3", as the web train page's Updates tab.
    nonisolated static func updateTimeLabel(_ iso: String?, now: Date = Date()) -> String? {
        guard let iso, !iso.isEmpty else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let fractional = parser.date(from: iso)
        parser.formatOptions = [.withInternetDateTime]
        guard let date = fractional ?? parser.date(from: iso) else { return nil }
        let minutes = Int(max(0, now.timeIntervalSince(date)) / 60)
        if minutes < 1 { return "just now" }
        if minutes < 60 { return "\(minutes)m ago" }
        if minutes < 60 * 24 { return "\(minutes / 60)h ago" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }

    /// Reservations only open on a published or active train; the server
    /// refuses the rest, so the dock says why instead of offering a sign-up.
    nonisolated static func signupsClosedReason(status: String?) -> String? {
        switch status {
        case "paused": "Signups paused"
        case "completed", "archived": "This train has ended"
        case "draft": "Not published yet"
        default: nil
        }
    }

    /// `viewer_level` + `viewer_support_train_role` → the client-side
    /// permission gate (`backend/routes/supportTrains.js:3693`).
    nonisolated static func viewerRole(_ dto: SupportTrainDetailDTO) -> SupportTrainViewerRole {
        switch dto.viewerSupportTrainRole {
        case "primary": .primaryOrganizer
        case "co_organizer", "recipient_delegate": .coOrganizer
        case "recipient": .recipient
        case "helper": .helper
        default:
            dto.viewerLevel == "organizer" ? .coOrganizer : .viewer
        }
    }

    private nonisolated static func enabledModes(
        _ modes: SupportTrainModesDTO?
    ) -> [SupportTrainContributionMode] {
        guard let modes else { return SupportTrainContributionMode.allCases }
        var out: [SupportTrainContributionMode] = []
        if modes.homeCookedMeals == true { out.append(.cook) }
        if modes.takeout == true { out.append(.takeout) }
        if modes.groceries == true { out.append(.groceries) }
        return out
    }

    private nonisolated static func reserveOption(
        for slot: SupportTrainSlotDTO,
        trainModes: [SupportTrainContributionMode]
    ) -> ReserveSlotOption {
        let date = parseSlotDate(slot.slotDate)
        return ReserveSlotOption(
            id: slot.id,
            dateLabel: date.map { format($0, "EEEE, MMMM d") } ?? (slot.slotDate ?? ""),
            slotLabel: slot.slotLabel ?? slot.supportMode?.capitalized ?? "Slot",
            windowLabel: windowLabel(slot),
            slotDate: slot.slotDate,
            windowStart: slot.startTime,
            allowedModes: slotModes(slot, trainModes: trainModes)
        )
    }

    /// The ways of helping a date takes, as the server checks them (B3): a groceries date takes
    /// groceries; a meal date a home-cooked meal or takeout — of those the train asks for.
    nonisolated static func slotModes(
        _ slot: SupportTrainSlotDTO,
        trainModes: [SupportTrainContributionMode]
    ) -> [SupportTrainContributionMode] {
        let fits: [SupportTrainContributionMode] = slot.supportMode == "groceries" ? [.groceries] : [.cook, .takeout]
        return trainModes.filter { fits.contains($0) }
    }

    private nonisolated static func windowLabel(_ slot: SupportTrainSlotDTO) -> String? {
        guard let start = slot.startTime, !start.isEmpty else { return nil }
        guard let end = slot.endTime, !end.isEmpty else { return "\(shortTime(start))+" }
        return "\(shortTime(start)) – \(shortTime(end))"
    }

    // MARK: Recipient / host

    private nonisolated static func recipient(
        dto: SupportTrainDetailDTO,
        primaryName: String?
    ) -> RecipientCardContent {
        let name = dto.title ?? dto.recipientSummary ?? "Support train"
        return RecipientCardContent(
            initials: initials(from: name),
            householdName: name,
            identityTag: .home,
            verified: false,
            address: locationLabel(dto.coarseLocation),
            proximity: nil,
            quote: dto.story ?? dto.recipientSummary ?? "",
            quoteAttribution: primaryName
        )
    }

    private nonisolated static func hostedBy(primaryName: String?, primaryUserId: String?) -> HostedByFooter {
        let name = primaryName ?? "Organizer"
        return HostedByFooter(
            organizerInitials: initials(from: name),
            organizerDisplayName: name,
            neighborHint: nil,
            organizerUserId: primaryUserId
        )
    }

    private nonisolated static func locationLabel(_ loc: SupportTrainCoarseLocationDTO?) -> String {
        guard let loc else { return "" }
        switch (loc.city, loc.state) {
        case let (city?, state?): return "\(city), \(state)"
        case let (city?, nil): return city
        case let (nil, state?): return state
        default: return ""
        }
    }

    private nonisolated static func kind(from modes: SupportTrainModesDTO?) -> SupportTrainDetailKind {
        guard let modes else { return .generic }
        if modes.homeCookedMeals == true || modes.takeout == true { return .meals }
        if modes.groceries == true { return .errands }
        return .generic
    }

    // MARK: Calendar

    private nonisolated static func calendar(
        slots: [SupportTrainSlotDTO],
        reservations: [SupportTrainMyReservationDTO],
        today: Date
    ) -> [SlotCalendarDay] {
        let cal = utcCalendar()
        let slotDates = slots.compactMap { parseSlotDate($0.slotDate) }
        let earliest = slotDates.min().map { cal.startOfDay(for: $0) } ?? today
        let weekday = cal.component(.weekday, from: earliest) // 1 = Sunday
        let start = cal.date(byAdding: .day, value: -(weekday - 1), to: earliest) ?? earliest

        let coveredDates = Set(slots.filter(\.isCovered).compactMap { parseSlotDate($0.slotDate).map(cal.startOfDay) })
        let openDates = Set(slots.filter { !$0.isCovered }.compactMap { parseSlotDate($0.slotDate).map(cal.startOfDay) })
        let slotById = Dictionary(uniqueKeysWithValues: slots.map { ($0.id, $0) })
        let mineDates = Set(reservations.compactMap { reservation -> Date? in
            guard let slotId = reservation.slotId, let slot = slotById[slotId] else { return nil }
            return parseSlotDate(slot.slotDate).map(cal.startOfDay)
        })

        return (0..<28).map { index in
            let date = cal.date(byAdding: .day, value: index, to: start) ?? start
            let day = cal.component(.day, from: date)
            let state: SlotCalendarState = if date < today {
                .past
            } else if cal.isDate(date, inSameDayAs: today) {
                .today
            } else if mineDates.contains(date) {
                .mine
            } else if coveredDates.contains(date) {
                .filled
            } else if openDates.contains(date) {
                .open
            } else {
                // No slot scheduled that future day — inert/muted tile.
                .unscheduled
            }
            return SlotCalendarDay(id: "day-\(index)", date: date, dayNumber: day, state: state)
        }
    }

    // MARK: Sections

    private nonisolated static func sections(
        slots: [SupportTrainSlotDTO],
        reservations: [SupportTrainMyReservationDTO],
        helpers: [SupportTrainReservationDTO]?,
        today: Date,
        zoneId: String?
    ) -> [SlotSection] {
        var sections: [SlotSection] = []
        let slotById = Dictionary(uniqueKeysWithValues: slots.map { ($0.id, $0) })

        let mineRows = reservations.map {
            reservationRow($0, slot: $0.slotId.flatMap { slotById[$0] }, today: today, zoneId: zoneId)
        }
        if !mineRows.isEmpty {
            sections.append(SlotSection(id: "mine", overline: "Your commitment", rows: mineRows))
        }

        let sortedOpen = slots
            .filter { !$0.isCovered && !isPast($0, today) }
            .sorted { ($0.slotDate ?? "") < ($1.slotDate ?? "") }
        if !sortedOpen.isEmpty {
            let shown = Array(sortedOpen.prefix(4)).map { slotRow($0, covered: false) }
            sections.append(SlotSection(
                id: "open",
                overline: "Open dates",
                actionLabel: sortedOpen.count > shown.count ? "See all \(sortedOpen.count)" : nil,
                rows: shown,
                moreRows: sortedOpen.dropFirst(shown.count).map { slotRow($0, covered: false) }
            ))
        }

        // The viewer's own signups are listed under "Your commitment". A slot only
        // they fill isn't repeated here, where it would read as someone else's.
        let mineCountBySlot = reservations.compactMap(\.slotId).reduce(into: [String: Int]()) { $0[$1, default: 0] += 1 }
        let sortedCovered = slots
            .filter { slot in
                guard slot.isCovered else { return false }
                let mine = mineCountBySlot[slot.id] ?? 0
                return mine == 0 || (slot.filledCount ?? 0) > mine
            }
            .sorted { ($0.slotDate ?? "") < ($1.slotDate ?? "") }
        if !sortedCovered.isEmpty {
            // With the signups list (the person the train is for), each date names its helper, as on
            // Android and web; without it the row says only what is coming.
            let mineIds = Set(reservations.map(\.id))
            let helpersBySlot = Dictionary(grouping: (helpers ?? []).filter { helper in
                !mineIds.contains(helper.id) && ["reserved", "delivered", "confirmed"].contains(helper.status ?? "")
            }) { $0.slotId ?? "" }
            let rows = sortedCovered.flatMap { slot in
                helpersBySlot[slot.id].map { $0.map { helperRow($0, slot: slot, zoneId: zoneId) } }
                    ?? [slotRow(slot, covered: true)]
            }
            let shown = Array(rows.prefix(4))
            sections.append(SlotSection(
                id: "covered",
                overline: helpers == nil ? "Already on the train" : "Who's coming",
                actionLabel: rows.count > shown.count ? "See all \(rows.count)" : nil,
                rows: shown,
                moreRows: Array(rows.dropFirst(shown.count))
            ))
        }
        return sections
    }

    private nonisolated static func slotRow(_ slot: SupportTrainSlotDTO, covered: Bool) -> SlotRowContent {
        let date = parseSlotDate(slot.slotDate)
        let label = slot.slotLabel ?? slot.supportMode?.capitalized ?? "a slot"
        return SlotRowContent(
            id: slot.id,
            dayLabel: date.map { format($0, "EEE") } ?? "",
            dateLabel: date.map { format($0, "d") } ?? "",
            state: covered ? .covered : .open,
            author: nil, // detail endpoint omits the per-slot helper
            title: covered ? label : "Open · \(label)",
            subtitle: dropWindow(slot.endTime),
            mine: false,
            slotId: slot.id
        )
    }

    /// Another helper's signup, named, for the person the train is for.
    private nonisolated static func helperRow(
        _ helper: SupportTrainReservationDTO,
        slot: SupportTrainSlotDTO,
        zoneId: String?
    ) -> SlotRowContent {
        let date = parseSlotDate(slot.slotDate)
        let title = helper.dishTitle
            ?? helper.restaurantName
            ?? helper.contributionMode.map { SupportTrainContributionMode(rawValue: $0)?.label ?? $0.capitalized }
            ?? slot.slotLabel
            ?? "A contribution"
        let status: String? = switch helper.status {
        case "delivered": "Delivered — awaiting confirmation"
        case "confirmed": "Delivery confirmed"
        default: nil
        }
        let subtitle = [
            status,
            arrivalLabel(helper.estimatedArrivalAt, zoneId: zoneId).map { "Arriving \($0)" },
            helper.noteToRecipient
        ]
        .compactMap { $0?.isEmpty == false ? $0 : nil }
        .joined(separator: " · ")
        return SlotRowContent(
            id: "helper-\(helper.id)",
            dayLabel: date.map { format($0, "EEE") } ?? "",
            dateLabel: date.map { format($0, "d") } ?? "",
            state: .covered,
            author: helperAuthor(helper),
            title: title,
            subtitle: subtitle.isEmpty ? dropWindow(slot.endTime) : subtitle,
            mine: false,
            slotId: slot.id
        )
    }

    nonisolated static func helperAuthor(_ helper: SupportTrainReservationDTO) -> SlotRowContent.SlotAuthor {
        SlotRowContent.SlotAuthor(
            initials: initials(from: helper.displayName),
            displayName: helper.displayName,
            tone: .personal
        )
    }

    private nonisolated static func reservationRow(
        _ reservation: SupportTrainMyReservationDTO,
        slot: SupportTrainSlotDTO?,
        today: Date,
        zoneId: String?
    ) -> SlotRowContent {
        let date = slot.flatMap { parseSlotDate($0.slotDate) }
        // "Home-cooked meal", not the wire value "Cook", when the helper named no dish.
        let title = reservation.dishTitle
            ?? reservation.restaurantName
            ?? reservation.contributionMode.map { SupportTrainContributionMode(rawValue: $0)?.label ?? $0.capitalized }
            ?? "Your contribution"
        return SlotRowContent(
            id: reservation.id,
            dayLabel: date.map { format($0, "EEE") } ?? "",
            dateLabel: date.map { format($0, "d") } ?? "",
            state: .covered,
            author: SlotRowContent.SlotAuthor(initials: "YO", displayName: "You", tone: .primary),
            title: title,
            subtitle: arrivalLabel(reservation.estimatedArrivalAt, zoneId: zoneId).map { "Arriving \($0)" }
                ?? reservation.noteToRecipient,
            mine: true,
            slotId: reservation.slotId,
            reservationId: reservation.id,
            reservationStatus: reservation.status,
            isBeforeSlotDay: date.map { $0 > today } ?? false,
            slotDayLabel: date.map { format($0, "EEE, MMM d") }
        )
    }

    private nonisolated static func dropWindow(_ end: String?) -> String? {
        guard let end, !end.isEmpty else { return nil }
        return "Drop off by \(shortTime(end))"
    }

    // MARK: Date / string helpers

    private nonisolated static func dateRange(slots: [SupportTrainSlotDTO]) -> String {
        let dates = slots.compactMap { parseSlotDate($0.slotDate) }
        guard let min = dates.min(), let max = dates.max() else { return "" }
        return "\(format(min, "EEE MMM d")) → \(format(max, "EEE MMM d"))"
    }

    /// Days until the last slot. A closed Train has none left, whatever its last date.
    private nonisolated static func daysLeft(slots: [SupportTrainSlotDTO], status: String?, today: Date) -> Int {
        if status == "completed" || status == "archived" { return 0 }
        let cal = utcCalendar()
        let dates = slots.compactMap { parseSlotDate($0.slotDate) }
        guard let max = dates.max() else { return 0 }
        let days = cal.dateComponents([.day], from: today, to: cal.startOfDay(for: max)).day ?? 0
        return Swift.max(0, days)
    }

    nonisolated static func arrivalLabel(_ iso: String?, zoneId: String?) -> String? {
        guard let iso else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        guard let date else { return nil }
        // An arrival is an instant; it reads in the train's own zone (B4), where it is delivered.
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zoneId.flatMap(TimeZone.init(identifier:)) ?? .current
        formatter.dateFormat = "h:mm a"
        return formatter.string(from: date)
    }

    /// "18:00" / "18:00:00" → "6:00 pm".
    private nonisolated static func shortTime(_ hhmm: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        for inputFormat in ["HH:mm:ss", "HH:mm"] {
            formatter.dateFormat = inputFormat
            if let date = formatter.date(from: hhmm) {
                formatter.dateFormat = "h:mm a"
                return formatter.string(from: date).lowercased()
            }
        }
        return hhmm
    }

    private nonisolated static func parseSlotDate(_ string: String?) -> Date? {
        guard let string else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.date(from: String(string.prefix(10)))
    }

    private nonisolated static func format(_ date: Date, _ pattern: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = pattern
        return formatter.string(from: date)
    }

    /// Today as the person sees it (their own calendar day), as that date at UTC midnight, which is how slot dates
    /// are read. A UTC "today" runs ahead of a US evening and marked the day's own slot as over.
    private nonisolated static func localToday() -> Date {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        return utcCalendar().date(from: parts) ?? utcCalendar().startOfDay(for: Date())
    }

    /// Whether a date has passed where the train is (the server says; older replies by date).
    private nonisolated static func isPast(_ slot: SupportTrainSlotDTO, _ today: Date) -> Bool {
        slot.isPast ?? isBefore(slot.slotDate, today)
    }

    /// Whether a slot's date is before `day`; a slot without a readable date is never "over".
    private nonisolated static func isBefore(_ slotDate: String?, _ day: Date) -> Bool {
        guard let date = parseSlotDate(slotDate) else { return false }
        return date < day
    }

    private nonisolated static func utcCalendar() -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }

    /// Who a train is for, out of the title the app gives it: "Meals for Ana Vale".
    nonisolated static func personNamed(in title: String) -> String {
        title.replacingOccurrences(of: "^Meals for (the )?", with: "", options: .regularExpression)
    }

    private nonisolated static func initials(from name: String) -> String {
        let words = personNamed(in: name).split(separator: " ").prefix(2)
        let letters = words.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return letters.isEmpty ? "ST" : letters
    }
}

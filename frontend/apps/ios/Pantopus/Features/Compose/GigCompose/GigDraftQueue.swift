//
//  GigDraftQueue.swift
//  Pantopus
//
//  Phase 6c — offline draft queue for the Post-a-Task composer. When a
//  magic-post submit fails on connectivity (NetworkMonitor offline or a
//  URLError network-class failure), the wizard persists its full
//  `GigComposeFormState` here; the Gigs feed surfaces a "draft waiting"
//  banner and replays the post through the same magic-post path via
//  `GigMagicPostBuilder`. JSON in a file no backup holds, capped at 5 drafts each
//  for the people who sign in on this phone: nobody sees or posts
//  another's.
//

import Foundation
import Observation

/// One queued, unposted composer form.
public struct GigPendingDraft: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let savedAt: Date
    public let form: GigComposeFormState
    /// The account that wrote it; nil on one saved before drafts said so.
    public let owner: String?

    public init(id: String = UUID().uuidString, savedAt: Date = Date(), form: GigComposeFormState, owner: String?) {
        self.id = id
        self.savedAt = savedAt
        self.form = form
        self.owner = owner
    }
}

/// A small file that stays on this phone: no backup holds it, and it is closed until the phone was unlocked once.
struct PhoneOnlyFile {
    let name: String

    private var folder: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("SavedDrafts", isDirectory: true)
    }

    private var path: URL {
        folder.appendingPathComponent(name).appendingPathExtension("json")
    }

    func read() -> Data? {
        try? Data(contentsOf: path)
    }

    /// Nil removes it. False where the phone couldn't keep it.
    @discardableResult
    func write(_ data: Data?) -> Bool {
        guard let data else {
            try? FileManager.default.removeItem(at: path)
            return true
        }
        do {
            let protection = FileProtectionType.completeUntilFirstUserAuthentication
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.protectionKey: protection])
            var kept = folder
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try kept.setResourceValues(values)
            try data.write(to: path, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return true
        } catch {
            return false
        }
    }
}

/// Tasks and bids someone saved without posting or sending them. They are on this phone alone, under the account that
/// wrote them, and go as the privacy page says: when they are posted or sent, on signing out, when someone else signs
/// in here, and after a month.
@MainActor
enum SavedDrafts {
    nonisolated static let month: TimeInterval = 30 * 24 * 60 * 60

    nonisolated static func isOver(_ savedAt: Date) -> Bool {
        Date().timeIntervalSince(savedAt) > month
    }

    /// The app opens, whoever is signed in: what is older than a month goes.
    static func appOpened() {
        keepOnly { _ in true }
    }

    /// A session that ran out without a sign-out leaves its drafts: they stay for that person, not for the next one.
    static func signedIn(_ account: String) {
        keepOnly { $0 == account }
    }

    static func clear() {
        keepOnly { _ in false }
    }

    private static func keepOnly(_ stays: (String) -> Bool) {
        GigDraftQueue.shared.keepOnly(stays)
        BidDraftStore.keepOnly(stays)
        UnfinishedInstructions.keepOnly(stays)
        UnfinishedItem.keepOnly(stays)
    }
}

/// The private instructions of a task someone is still writing. The form itself waits with its window (`@SceneStorage`), which
/// isn't meant for private numbers, so a limit never goes in there.
@MainActor
enum UnfinishedInstructions {
    private struct Kept: Codable {
        let owner: String
        let savedAt: Date
        let terms: PosterTerms
    }

    private static let file = PhoneOnlyFile(name: "unfinished")
    /// By the form they belong to; read once.
    private static var all: [String: Kept] = file.read().flatMap { try? JSONDecoder().decode([String: Kept].self, from: $0) } ?? [:]

    static func terms(for form: String) -> PosterTerms? {
        guard let kept = all[form], kept.owner == ScreenStore.accountKey, !SavedDrafts.isOver(kept.savedAt) else { return nil }
        return kept.terms
    }

    static func keep(_ terms: PosterTerms?, for form: String) {
        guard all[form]?.terms != terms else { return }
        all[form] = terms.map { Kept(owner: ScreenStore.accountKey, savedAt: Date(), terms: $0) }
        save()
    }

    static func keepOnly(_ stays: (String) -> Bool) {
        let kept = all.filter { stays($0.value.owner) && !SavedDrafts.isOver($0.value.savedAt) }
        guard kept.count < all.count else { return }
        all = kept
        save()
    }

    private static func save() {
        file.write(all.isEmpty ? nil : try? JSONEncoder().encode(all))
    }
}

/// What a seller confirmed on a listing they are still writing, with the hours somebody is at home. Beside the form, which waits with
/// its window, for the same reason as the instructions above.
@MainActor
enum UnfinishedItem {
    private struct Kept: Codable {
        let owner: String
        let savedAt: Date
        let draft: ListingItemDraft
    }

    private static let file = PhoneOnlyFile(name: "unfinished-item")
    private static var kept: Kept? = file.read().flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }

    static var draft: ListingItemDraft? {
        guard let kept, kept.owner == ScreenStore.accountKey, !SavedDrafts.isOver(kept.savedAt) else { return nil }
        return kept.draft
    }

    static func keep(_ draft: ListingItemDraft?) {
        let wanted = draft.flatMap { $0.isEmpty ? nil : $0 }
        guard kept?.draft != wanted else { return }
        kept = wanted.map { Kept(owner: ScreenStore.accountKey, savedAt: Date(), draft: $0) }
        file.write(kept.flatMap { try? JSONEncoder().encode($0) })
    }

    static func keepOnly(_ stays: (String) -> Bool) {
        guard let kept, !stays(kept.owner) || SavedDrafts.isOver(kept.savedAt) else { return }
        self.kept = nil
        file.write(nil)
    }
}

/// Injection seam shared by the composer (enqueue) and the feed (retry /
/// discard). Tests drive a `GigDraftQueue` over an ephemeral suite.
@MainActor
public protocol GigDraftQueueing: AnyObject {
    /// The signed-in person's, oldest first.
    var drafts: [GigPendingDraft] { get }
    /// Append a form snapshot (oldest drafts are dropped past the cap).
    /// `replacing` removes a previously-enqueued draft first so repeated
    /// offline submits of the same wizard never duplicate. Returns the
    /// new draft's id.
    @discardableResult
    func enqueue(_ form: GigComposeFormState, replacing replacedId: String?) -> String
    func remove(id: String)
}

/// The queue on this phone. `@Observable` so the feed banner re-renders
/// when drafts are added / posted / discarded.
@Observable
@MainActor
public final class GigDraftQueue: GigDraftQueueing {
    /// Where the queue lies: its own file, or a test's defaults.
    struct Shelf {
        let read: () -> Data?
        let write: (Data?) -> Void

        static func defaults(_ defaults: UserDefaults) -> Shelf {
            Shelf(
                read: { defaults.data(forKey: storageKey) },
                write: { data in
                    if let data { defaults.set(data, forKey: storageKey) } else { defaults.removeObject(forKey: storageKey) }
                }
            )
        }

        /// Earlier versions kept it in the app's settings, which backups hold: what is there moves over, once.
        static func file(_ file: PhoneOnlyFile, movingFrom defaults: UserDefaults) -> Shelf {
            Shelf(
                read: {
                    guard let old = defaults.data(forKey: storageKey) else { return file.read() }
                    if file.write(old) { defaults.removeObject(forKey: storageKey) }
                    return old
                },
                write: { file.write($0) }
            )
        }
    }

    public static let shared = GigDraftQueue(shelf: .file(PhoneOnlyFile(name: "tasks"), movingFrom: .standard))

    /// Hard cap — enqueueing past it drops the oldest draft.
    public static let maxDrafts = 5
    private nonisolated static let storageKey = "gigPendingDraftsV1"

    /// Everybody's on this phone, oldest first.
    private var all: [GigPendingDraft]

    public var drafts: [GigPendingDraft] {
        let account = ScreenStore.accountKey
        return all.filter { $0.owner == account && !SavedDrafts.isOver($0.savedAt) }
    }

    /// The draft the task list asked to go on with: the composer opens it.
    @ObservationIgnored var opensNext: String?

    @ObservationIgnored private let shelf: Shelf

    public convenience init(defaults: UserDefaults) {
        self.init(shelf: .defaults(defaults))
    }

    init(shelf: Shelf) {
        self.shelf = shelf
        if let data = shelf.read(),
           let stored = try? Self.decoder.decode([GigPendingDraft].self, from: data) {
            // One that doesn't say whose it is could be anybody's: it goes, from the phone too.
            all = stored.filter { $0.owner != nil }
            if all.count < stored.count { persist() }
        } else {
            all = []
        }
    }

    @discardableResult
    public func enqueue(_ form: GigComposeFormState, replacing replacedId: String? = nil) -> String {
        if let replacedId {
            all.removeAll { $0.id == replacedId }
        }
        let draft = GigPendingDraft(form: form, owner: ScreenStore.accountKey)
        all.append(draft)
        let past = drafts.dropLast(Self.maxDrafts).map(\.id)
        all.removeAll { past.contains($0.id) }
        persist()
        return draft.id
    }

    public func remove(id: String) {
        all.removeAll { $0.id == id }
        persist()
    }

    /// Drops the drafts of accounts that don't stay, and those older than a month.
    func keepOnly(_ stays: (String) -> Bool) {
        let kept = all.filter { draft in draft.owner.map(stays) == true && !SavedDrafts.isOver(draft.savedAt) }
        guard kept.count < all.count else { return }
        all = kept
        persist()
    }

    private func persist() {
        guard !all.isEmpty else { return shelf.write(nil) }
        guard let data = try? Self.encoder.encode(all) else { return }
        shelf.write(data)
    }

    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return encoder
    }()

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()
}

// MARK: - Magic-post body builder

/// Builds a `POST /api/gigs/magic-post` body from a bare form snapshot.
/// Shared by the live wizard (`GigComposeViewModel.buildMagicPostBody`)
/// and the feed's draft-queue retry, which has no view model — only the
/// persisted `GigComposeFormState`.
@MainActor
enum GigMagicPostBuilder {
    /// Returns nil when a required field is missing (mirrors the wizard's
    /// per-step validation gates).
    static func body(
        from form: GigComposeFormState,
        privacyLevel: String = "exact_after_accept",
        aiConfidence: Double? = nil,
        aiDraft: MagicDraftDTO? = nil
    ) -> MagicPostBody? {
        let title = form.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let description = form.description.trimmingCharacters(in: .whitespacesAndNewlines)
        guard title.count >= GigComposeLimits.titleMin,
              title.count <= GigComposeLimits.titleMax,
              description.count >= GigComposeLimits.descriptionMin
        else { return nil }
        guard let style = form.pricing.style, priceStyles(for: form).contains(style),
              form.pricing.isComplete(for: style) else { return nil }
        // One-time needs its date; aPlace needs a complete address.
        if form.scheduleType == .oneTime, form.scheduledStartISO == nil { return nil }
        if form.locationMode == .aPlace, !form.placeAddress.isComplete { return nil }
        let group = moduleGroup(for: form)
        // Pro-service: a deposit toggle with no amount is incomplete.
        if group == .proService, form.proServiceDetails?.isDepositAmountMissing == true { return nil }

        let wireSchedule = form.scheduleType?.wireValue ?? "flexible"
        // Every task needs a Where, as on Android and web: an in-person
        // place needs its picked point; a virtual task posts none.
        guard let mode = form.locationMode else { return nil }
        let location = composedLocation(for: mode, form: form)
        if mode != .virtual, location == nil { return nil }
        let isVirtual = mode == .virtual
        let items = form.items.filter { !($0.name ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        // Flat module columns only ride when their module is the active
        // one — mirrors RN's `showDelivery` / `showProServices` gates
        // (`gig-v2/new.tsx:325-343`).
        let delivery = group == .delivery ? form.deliveryDetails : nil
        let pro = group == .proService ? form.proServiceDetails : nil
        let usesScope = GigScopeFlags.shared.isOn
        // Only what was chosen for the kind of work the task is now.
        let requirements = form.requirementsCategory == form.category ? form.requirements ?? [] : []
        let windowEnd = usesScope && form.scheduleType == .oneTime ? form.windowEndISO : nil
        let draft = MagicPostDraft(
            title: title,
            description: description,
            category: form.category?.backendLabel,
            tags: form.tags.isEmpty ? nil : form.tags,
            payType: style.payType,
            budgetFixed: style.hasPostersPrice ? form.pricing.amount : nil,
            hourlyRate: nil,
            estimatedHours: form.pricing.length?.hours,
            scheduleType: wireSchedule,
            timeWindowStart: form.scheduleType == .oneTime ? form.scheduledStartISO : nil,
            // E.1's optional deadline rides as the window's end.
            timeWindowEnd: windowEnd ?? form.deadlineISO,
            locationMode: draftLocationMode(for: form),
            privacyLevel: privacyLevel,
            isUrgent: form.isUrgent,
            attachments: form.photoIds.isEmpty ? nil : Array(form.photoIds.prefix(10)),
            items: items.isEmpty ? nil : Array(items.prefix(20)),
            cancellationPolicy: form.cancellationPolicy?.wireValue,
            taskArchetype: form.taskArchetype,
            careDetails: group == .care ? form.careDetails : nil,
            logisticsDetails: group == .logistics ? form.logisticsDetails : nil,
            remoteDetails: group == .remote ? form.remoteDetails : nil,
            urgentDetails: form.isUrgent ? form.urgentDetails : nil,
            eventDetails: group == .event ? form.eventDetails : nil,
            pickupAddress: trimmedOrNil(delivery?.pickupAddress),
            pickupNotes: trimmedOrNil(delivery?.pickupNotes),
            dropoffAddress: trimmedOrNil(delivery?.dropoffAddress),
            dropoffNotes: trimmedOrNil(delivery?.dropoffNotes),
            deliveryProofRequired: delivery.map { $0.proofRequired ?? false },
            requiresLicense: pro.map { $0.requiresLicense ?? false },
            licenseType: trimmedOrNil(pro?.licenseType),
            requiresInsurance: pro.map { $0.requiresInsurance ?? false },
            scopeDescription: trimmedOrNil(pro?.scopeDescription),
            depositRequired: pro.map { $0.depositRequired ?? false },
            depositAmount: pro.flatMap { $0.depositRequired == true ? Double($0.depositAmount ?? "") : nil },
            requirements: usesScope ? requirements : nil
        )
        // magic-post requires `text` (min 3 chars) — manual/classic posts
        // may have an empty describe field, so fall back to the title.
        let describe = form.describeText.trimmingCharacters(in: .whitespacesAndNewlines)
        return MagicPostBody(
            text: describe.count >= 3 ? describe : title,
            draft: draft,
            location: location,
            // P6c — persona switching: nil posts as yourself, a business
            // user id posts on the business's behalf.
            beneficiaryUserId: form.beneficiaryUserId,
            sourceFlow: form.composeMode == .magic ? "magic" : "classic",
            engagementMode: style.engagementMode,
            holdPaymentMethodId: style == .needNow ? form.pricing.cardId : nil,
            taskFormat: isVirtual ? "remote" : nil,
            aiConfidence: form.composeMode == .magic ? aiConfidence : nil,
            aiDraftJson: form.composeMode == .magic ? aiDraft : nil
        )
    }

    /// The ways this task can be posted. A Need now price is held on a card of
    /// whoever the task belongs to, and a business's cards can't be read here,
    /// so a task posted for a business has no Need now.
    static func priceStyles(for form: GigComposeFormState) -> [GigPriceStyle] {
        GigPriceStyle.choices.filter { $0 != .needNow || form.beneficiaryUserId == nil }
    }

    /// The way that applies: the poster's choice, else quotes for licensed work and a set price for the rest.
    static func priceStyle(for form: GigComposeFormState) -> GigPriceStyle {
        if let chosen = form.pricing.style, priceStyles(for: form).contains(chosen) { return chosen }
        let licensed = form.category?.isLicensedWork == true || form.taskArchetype == "pro_service_quote"
        return licensed ? .quotes : .setPrice
    }

    /// Which archetype module field group applies — parsed archetype
    /// first, category default on the manual path.
    static func moduleGroup(for form: GigComposeFormState) -> GigModuleGroup? {
        switch form.taskArchetype {
        case "care_task": return .care
        case "home_service", "quick_help", "recurring_service": return .logistics
        case "remote_task": return .remote
        case "event_shift": return .event
        case "delivery_errand": return .delivery
        case "pro_service_quote": return .proService
        case "general": return nil
        default:
            break
        }
        return form.category?.moduleGroup
    }

    /// Whitespace-trimmed, or nil when the field is blank — RN sends
    /// `value || null` for every optional module string.
    private static func trimmedOrNil(_ value: String?) -> String? {
        let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }

    /// `draft.location_mode` wire value (home | current | address |
    /// map_pin). Virtual tasks keep `home` and signal remoteness via
    /// `task_format`.
    private static func draftLocationMode(for form: GigComposeFormState) -> String {
        switch form.locationMode {
        case .aPlace: "address"
        case .yourAddress, .virtual, nil: "home"
        }
    }

    /// The picked point: the primary Home's for `yourAddress`, the
    /// resolved suggestion's for `aPlace`. A virtual task posts no place.
    private static func composedLocation(
        for mode: GigComposeLocationMode,
        form: GigComposeFormState
    ) -> CreateGigLocation? {
        let place: GigComposePlaceAddress? = switch mode {
        case .yourAddress: form.homeAddress
        case .aPlace: form.placeAddress.isComplete ? form.placeAddress : nil
        case .virtual: nil
        }
        guard let place, let latitude = place.latitude, let longitude = place.longitude else { return nil }
        return CreateGigLocation(
            mode: mode.wireMode,
            latitude: latitude,
            longitude: longitude,
            address: place.line1.trimmingCharacters(in: .whitespacesAndNewlines),
            city: trimmedOrNil(place.city),
            state: trimmedOrNil(place.state),
            zip: trimmedOrNil(place.zip),
            homeId: place.homeId
        )
    }
}

extension GigComposeCategory {
    /// The manual path's module field group for this category. Mirrors the
    /// backend's `inferArchetypeFromCategory` (backend/services/magicTaskService.js).
    var moduleGroup: GigModuleGroup? {
        switch self {
        case .petcare, .childcare: .care
        case .handyman, .cleaning, .moving, .tutoring, .tech, .photography, .cooking, .gardening: .logistics
        case .delivery, .errands, .groceryPickup: .delivery
        case .eventHelp: .event
        case .plumbing, .electrical, .hvac, .roofing, .generalContractor, .landscapingPro, .homeInspector,
             .paintingPro, .flooring: .proService
        case .other: nil
        }
    }

    /// Work that takes a licence, where each helper names a price first.
    var isLicensedWork: Bool {
        moduleGroup == .proService
    }
}

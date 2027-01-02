//
//  DeliveryPhotos.swift
//  Pantopus
//
//  The photo of an order left at the door, on this phone until the server has it: a doorstep often has no signal. It is written down first
//  and sent from there, and then the order is said to be delivered; until the server answers, it isn't, and the ticket says so. The file is
//  closed while the phone is locked and in no backup. Photo and place go once they were sent, when they are taken back, after a day, on
//  signing out, and when this person no longer handles the orders.
//

import Foundation
import Observation
import UIKit

@Observable
@MainActor
final class DeliveryPhotos {
    static let shared = DeliveryPhotos()

    struct Waiting: Codable, Equatable, Identifiable, CustomStringConvertible, CustomReflectable {
        /// The request's own: the same photo sent twice is kept once.
        let id: String
        let account: String
        let businessId: String
        let orderId: String
        let orderNumber: String
        /// The order's `rev` it was taken at, or where it is since on the very same trip.
        var seen: Int
        /// The trip it was taken on, and who had the order then.
        let trip: Int
        let by: String?
        /// When that trip began: a slip taken back gives its number to the next one.
        var leftAt: String?
        let takenAt: Date
        /// Shared by a tap, for this photo.
        var place: Place?
        /// What they said of its seal, for one that has one.
        var seal: OrderDeliveryStepBody.Seal?
        /// The server has the photo; that it is delivered is still to be said.
        var isSent = false
        /// Why the server didn't take it: the photo is gone, and another one is needed.
        var said: String?

        struct Place: Codable, Equatable {
            let latitude: Double
            let longitude: Double
            let accuracyMeters: Double
        }

        /// Its photo is deleted after a day, the word about that after another one.
        var isOver: Bool {
            Date().timeIntervalSince(takenAt) > 24 * 60 * 60
        }

        var isLongOver: Bool {
            Date().timeIntervalSince(takenAt) > 48 * 60 * 60
        }

        /// Printed, in a log or a crash report, it says nothing of where a customer lives.
        var description: String {
            "A photo at a door"
        }

        var customMirror: Mirror {
            Mirror(self, children: [])
        }
    }

    /// What goes with a photo of a door.
    struct DoorShot {
        let takenAt: Date
        let place: Waiting.Place?
        let seal: OrderDeliveryStepBody.Seal?
    }

    /// What the server said about one, for the queue that shows it.
    struct Heard: Equatable {
        let id = UUID()
        let businessId: String
        /// The order as it is now.
        let order: BusinessOrderDTO?
        let toast: ToastMessage

        static func == (one: Heard, other: Heard) -> Bool {
            one.id == other.id
        }
    }

    /// On the ticket of one that waited too long; the photo and its place are gone.
    private static let tooLong = "Your photo waited more than a day without being sent, so it was deleted. "
        + "Take another one, or look at the order again."
    private static let notSaid = "Your photo arrived, but not that it is delivered. Say it again."

    private var all: [Waiting] = []
    /// The order whose photo is on its way now.
    private(set) var sending: String?
    /// Not told yet: a queue that opens later says it, too.
    private(set) var heard: [Heard] = []

    @ObservationIgnored private let background = CrewDayBackgroundTime("Delivery photo")
    @ObservationIgnored private var tries = 0
    @ObservationIgnored private var again: Task<Void, Never>?
    @ObservationIgnored private var opening: (any NSObjectProtocol)?

    private init() {
        opening = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.sendWaiting() }
        }
        watch()
    }

    private var account: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// Why one wasn't taken is said while the order is where it was then.
    func waiting(for order: BusinessOrderDTO) -> Waiting? {
        guard let account else { return nil }
        return all.first { $0.orderId == order.id && $0.account == account && ($0.said == nil || $0.seen == order.delivery?.rev) }
    }

    /// This person's own that still go by themselves: signing out loses them (`SignOutWords`).
    var unsent: Int {
        guard let account else { return 0 }
        return all.count { $0.account == account && $0.said == nil }
    }

    // MARK: - Keeping

    /// Written down, and on its way at once. False where the phone couldn't: nothing was kept.
    func keep(_ jpeg: Data, of order: BusinessOrderDTO, businessId: String, _ shot: DoorShot) -> Bool {
        guard let account, let seen = order.delivery?.rev, sending != order.id else { return false }
        let photo = Waiting(
            id: UUID().uuidString.lowercased(),
            account: account,
            businessId: businessId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            seen: seen,
            trip: order.delivery?.trips ?? 0,
            by: order.delivery?.by?.id,
            leftAt: order.delivery?.leftAt,
            takenAt: shot.takenAt,
            place: shot.place,
            seal: shot.seal
        )
        guard DeliveryPhotoFiles.write(photo, jpeg) else { return false }
        remove(order.id)
        all.append(photo)
        tries = 0
        sendWaiting()
        return true
    }

    /// Taken back, or read: nothing of it stays. One on its way can't be called back.
    func remove(_ orderId: String) {
        guard sending != orderId else { return }
        drop { $0.orderId == orderId }
    }

    /// This person doesn't handle the business's orders any more.
    func ended(_ businessId: String) {
        drop { $0.businessId == businessId }
    }

    /// Also where no queue was opened since the app started, so nothing was read yet.
    static func signedOut() {
        shared.again?.cancel()
        (shared.all, shared.heard) = ([], [])
        DeliveryPhotoFiles.removeAll()
    }

    /// What there is to tell in this business's queue, once.
    func take(for businessId: String) -> [Heard] {
        let mine = heard.filter { $0.businessId == businessId }
        if !mine.isEmpty { heard.removeAll { $0.businessId == businessId } }
        return mine
    }

    private func drop(_ isGone: (Waiting) -> Bool) {
        all.filter(isGone).forEach { DeliveryPhotoFiles.remove($0.id) }
        all.removeAll(where: isGone)
    }

    /// What lies on this phone and isn't here yet: from before the app was opened, or closed until now because the phone was locked.
    private func readKept() {
        guard let account else { return }
        let known = Set(all.map(\.id))
        all += DeliveryPhotoFiles.all().filter { !known.contains($0.id) }
        // One left from somebody else, whose session ended some other way, goes too.
        drop { $0.account != account || $0.isLongOver }
        for photo in all where photo.isOver && photo.said == nil && sending != photo.orderId {
            refuse(photo, photo.isSent ? Self.notSaid : Self.tooLong)
        }
    }

    // MARK: - Sending

    /// Everything that waits, one after another. A second call while one is on its way does nothing. `now`: at a person's tap, also where
    /// the phone thinks that it has no connection.
    func sendWaiting(now: Bool = false) {
        guard sending == nil else { return }
        readKept()
        guard now || NetworkMonitor.shared.isOnline, let first = next([]) else { return }
        again?.cancel()
        background.begin()
        sending = first.orderId
        Task {
            var failed: Set<String> = []
            while let photo = next(failed) {
                sending = photo.orderId
                if await send(photo) { tries = 0 } else { failed.insert(photo.id) }
            }
            sending = nil
            background.end()
            if !failed.isEmpty { tryLater() }
        }
    }

    private func next(_ failed: Set<String>) -> Waiting? {
        guard let account else { return nil }
        return all.first { $0.account == account && $0.said == nil && !failed.contains($0.id) }
    }

    /// It is still to go: its person is signed in, and handles the orders.
    private func isStill(_ photo: Waiting) -> Bool {
        photo.account == account && all.contains { $0.id == photo.id }
    }

    /// The sign-in a photo goes out with, asked again right before each request leaves: it is its own person's, or it doesn't go.
    private struct Owner {
        let session: Int
        let check: @MainActor @Sendable () throws -> Void
    }

    private func guardOf(_ photo: Waiting) -> Owner {
        let session = AuthManager.shared.requestSessionGeneration
        return Owner(session: session) { [weak self] in
            guard let self, isStill(photo), AuthManager.shared.requestSessionGeneration == session else { throw CancellationError() }
        }
    }

    /// True once it needn't be tried again: it is delivered, or the server said no.
    private func send(_ given: Waiting) async -> Bool {
        var photo = given
        let owner = guardOf(given)
        do {
            if !photo.isSent {
                guard let jpeg = DeliveryPhotoFiles.photo(photo.id) else {
                    // Closed because the phone was locked meanwhile: it is read once it is open again.
                    guard UIApplication.shared.isProtectedDataAvailable else { return false }
                    refuse(photo, "The photo can\u{2019}t be read any more. Take it again.")
                    return true
                }
                guard isStill(photo) else { return true }
                _ = try await MultipartUploader.shared.uploadDeliveryPhoto(jpeg, of: photo, session: owner.session)
                guard isStill(photo) else { return true }
                // Neither photo nor place is needed here any more.
                (photo.isSent, photo.place) = (true, nil)
                replace(photo)
                guard isStill(photo) else { return true }
            }
            let answer: BusinessOrderResponse = try await StorefrontAPI.send(StorefrontEndpoints.moveDelivery(
                businessId: photo.businessId,
                orderId: photo.orderId,
                body: .init(step: .done, seen: photo.seen, how: .atDoor, seal: photo.seal),
                owner: owner.check
            ))
            guard isStill(photo) else { return true }
            isDelivered(photo, answer.order)
            return true
        } catch {
            guard isStill(photo) else { return true }
            return await failed(photo, error as? StorefrontFailure, owner)
        }
    }

    private func isDelivered(_ photo: Waiting, _ order: BusinessOrderDTO) {
        drop { $0.id == photo.id }
        tell(photo, order, "\(photo.orderNumber) is delivered.", .success)
    }

    /// No answer, or a server in trouble: it goes on waiting. After a no, how the order stands decides what is said.
    private func failed(_ photo: Waiting, _ failure: StorefrontFailure?, _ owner: Owner) async -> Bool {
        guard let failure, failure.isPlainNo, let refusal = failure.refusal, ![401, 429].contains(refusal.status) else { return false }
        let words = failure.message(or: "The photo wasn\u{2019}t taken. Take it again.")
        if [403, 404].contains(refusal.status) {
            drop { $0.id == photo.id }
            tell(photo, nil, words, .error)
            return true
        }
        let answer: BusinessOrderResponse? = try? await StorefrontAPI.send(
            StorefrontEndpoints.orderOfPhoto(businessId: photo.businessId, orderId: photo.orderId, owner: owner.check)
        )
        guard isStill(photo) else { return true }
        // Not known how it stands: asked again with the next try.
        guard let order = answer?.order else { return false }
        if order.status == .completed, order.delivery?.isCollected != true {
            // Only the answer was lost.
            isDelivered(photo, order)
        } else if order.status.isOpen, let now = order.delivery, now.state == .out, !now.isCalledOff, now.trips == photo.trip,
                  now.leftAt == photo.leftAt {
            if now.rev != photo.seen, now.by?.id == photo.by {
                // Something else was done with it meanwhile, and it is the same trip in the same hands: the photo counts as before.
                var moved = photo
                moved.seen = now.rev
                replace(moved, keepsPicture: !photo.isSent)
                return false
            }
            var stays = photo
            stays.seen = now.rev
            refuse(stays, words)
        } else {
            drop { $0.id == photo.id }
            tell(photo, order, words, .neutral)
        }
        return true
    }

    private func tell(_ photo: Waiting, _ order: BusinessOrderDTO?, _ words: String, _ kind: ToastKind) {
        heard.append(Heard(businessId: photo.businessId, order: order, toast: ToastMessage(text: words, kind: kind)))
    }

    /// The photo is no use any more; why stays on the ticket until another one is taken.
    private func refuse(_ photo: Waiting, _ words: String) {
        var photo = photo
        (photo.said, photo.place) = (words, nil)
        replace(photo)
    }

    private func replace(_ photo: Waiting, keepsPicture: Bool = false) {
        guard let at = all.firstIndex(where: { $0.id == photo.id }) else { return }
        all[at] = photo
        DeliveryPhotoFiles.rewrite(photo, keepsPicture: keepsPicture)
    }

    /// With a connection that didn't carry it: after a quarter of a minute, then a little later each time.
    private func tryLater() {
        tries += 1
        let wait = min(15 * tries, 120)
        again?.cancel()
        again = Task {
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled else { return }
            sendWaiting()
        }
    }

    /// A connection that comes back, or their own sign-in, sends what waits.
    private func watch() {
        withObservationTracking {
            _ = NetworkMonitor.shared.isOnline
            _ = AuthManager.shared.state
        } onChange: { [weak self] in
            Task { @MainActor in
                self?.watch()
                self?.sendWaiting()
            }
        }
    }
}

/// Where they lie: for each its words, and the picture until it is sent.
enum DeliveryPhotoFiles {
    private static var root: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("DeliveryPhotos", isDirectory: true)
    }

    private static func words(_ id: String) -> URL {
        root.appendingPathComponent(id).appendingPathExtension("json")
    }

    private static func picture(_ id: String) -> URL {
        root.appendingPathComponent(id).appendingPathExtension("jpg")
    }

    static func photo(_ id: String) -> Data? {
        try? Data(contentsOf: picture(id))
    }

    static func all() -> [DeliveryPhotos.Waiting] {
        let files = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        // A picture without its words: the app was closed while it was written down.
        for file in files where file.pathExtension == "jpg" {
            let id = file.deletingPathExtension().lastPathComponent
            if !FileManager.default.fileExists(atPath: words(id).path) { remove(id) }
        }
        return files.filter { $0.pathExtension == "json" }.compactMap { file in
            (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(DeliveryPhotos.Waiting.self, from: $0) }
        }
    }

    static func write(_ photo: DeliveryPhotos.Waiting, _ jpeg: Data) -> Bool {
        do {
            try FileManager.default.createDirectory(
                at: root, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete]
            )
            var folder = root
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
            try jpeg.write(to: picture(photo.id), options: [.atomic, .completeFileProtection])
            try JSONEncoder().encode(photo).write(to: words(photo.id), options: [.atomic, .completeFileProtection])
            return true
        } catch {
            remove(photo.id)
            return false
        }
    }

    /// Its picture is sent, or no use any more. While the phone is locked nothing can be written down: then it stays, and the same request
    /// is sent again, which changes nothing.
    static func rewrite(_ photo: DeliveryPhotos.Waiting, keepsPicture: Bool) {
        guard let data = try? JSONEncoder().encode(photo),
              (try? data.write(to: words(photo.id), options: [.atomic, .completeFileProtection])) != nil else { return }
        if !keepsPicture { try? FileManager.default.removeItem(at: picture(photo.id)) }
    }

    static func remove(_ id: String) {
        try? FileManager.default.removeItem(at: words(id))
        try? FileManager.default.removeItem(at: picture(id))
    }

    static func removeAll() {
        try? FileManager.default.removeItem(at: root)
    }
}

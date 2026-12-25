//
//  ShareInCoordinator.swift
//  Pantopus
//
//  What another app's share sheet handed to Pantopus, opened in the app
//  (founder, 2026-11-27). The share extension (`PantopusShare`) leaves the
//  photos, videos, link or words in the shared App Group with the place the
//  person picked (`ShareInbox`) and brings the app forward. Here the app
//  reads it whenever it comes forward, as well as on the extension's link, so
//  a share still opens if the link never arrived, and sends it on:
//
//  - Moments: the composer, with the photo or video as its draft. While
//    "Pulse, reinvented" is on, every Moment is made in Pulse's Studio, so
//    Pulse's card opens the Studio the same way.
//  - Pulse: the post composer, with the photos attached and the words written.
//  - Message: the chat picker, then that chat with it all in its composer.
//  - Plans: one of the person's plans, then that plan's chat the same way
//    (`ShareInPlanFlow`).
//  - Mail: the Christmas card flow; the photo goes on the card at "Write on
//    the back" (`ShareInCardPhoto`).
//
//  Only the account that shared it opens it, and only within the hour, or
//  once the Studio it was told to wait for has closed.
//

import AVFoundation
import SwiftUI

@Observable
@MainActor
final class ShareInCoordinator {
    static let shared = ShareInCoordinator()

    /// The shares opened since the app started (their ids): none opens twice. A share's folder goes only once its photos
    /// are read, and until then a page that closed, or the app's other window, asks again.
    @ObservationIgnored private var opened: Set<String> = []
    /// Counts the extension's link arriving, for the tabs to read the App Group again.
    private(set) var arrivals = 0
    /// The shares (their ids) that wait for the Studio open in another window to close; the person was told of each.
    @ObservationIgnored private var waiting: Set<String> = []
    /// Counts the shares told to wait: the tabs' own covers close, so the message about it can come up over Pulse.
    private(set) var waits = 0

    private init() {}

    /// `pantopus://share-in`, the link the extension opens the app with. True when `url` is that link.
    func take(_ url: URL) -> Bool {
        guard url.scheme == "pantopus", url.host == ShareInbox.linkHost else { return false }
        arrivals += 1
        return true
    }

    /// The Studio closed: a share that waited for it opens, once its cover has gone.
    func studioClosed() {
        guard keepsShare else { return }
        Task {
            try? await Task.sleep(for: .milliseconds(600))
            arrivals += 1
        }
    }

    /// Something shared waits for the Studio to close.
    var keepsShare: Bool {
        !waiting.isEmpty
    }

    /// "Pulse, reinvented" is on for the person: Moments are made in Pulse's Studio and the Moments tab isn't drawn.
    static var studioIsPulse: Bool {
        PulseReinventedFlags.shared.isOn && !ReinventedServer.shared.behind
    }

    /// What the extension shows this account: its name and the places it can share to.
    static func publish(account: String?, places: ShareInPlaces) {
        guard let account, case let .signedIn(user) = AuthManager.shared.state, user.id == account else { return }
        // The name the person goes by, or their username until they have one.
        let name = user.displayName.flatMap { $0.isEmpty ? nil : $0 } ?? user.username
        var destinations: [ShareInDestination] = [.pulse, .messages]
        // One camera while "Pulse, reinvented" is on: Pulse's card is the Studio, and there is no second one.
        if places.moments, !studioIsPulse { destinations.insert(.moments, at: 0) }
        if places.cards { destinations.append(.mail) }
        if places.plans { destinations.append(.plans) }
        ShareInbox.write(account: ShareInAccount(userId: account, name: name, destinations: destinations))
    }

    /// The app came forward, or the extension's link arrived: open the newest share, if there is one for `account`.
    /// True when one opened. One with a page of its own (Pulse's composer, a chat, a plan's chat) goes to `show`, for the
    /// window that asked.
    func arrive(account: String?, tabs: RootTabModel, places: ShareInPlaces, show: (ShareInArrival) -> Void) -> Bool {
        guard let account else { return false }
        guard let payload = ShareInbox.latest(skipping: opened, keeping: waiting) else {
            // Another account signed in: nothing waits any more.
            waiting = []
            ShareInbox.sweep(keeping: opened)
            return false
        }
        ShareInbox.sweep(keeping: opened.union(waiting).union([payload.id]))
        // Shared while another account was signed in: never this account's to open.
        guard payload.account == account else {
            ShareInbox.remove(id: payload.id)
            return false
        }
        let media = payload.files.first
        let opens: Bool
        switch payload.destination {
        case .moments where places.moments, .pulse where places.moments && Self.studioIsPulse && media != nil:
            opens = openComposer(payload, tabs: tabs)
        case .mail where places.cards:
            opens = openCards(payload)
        case .pulse, .messages:
            show(reading(payload))
            opens = true
        case .plans where places.plans:
            show(reading(payload))
            opens = true
        case .moments, .mail, .plans:
            // That place isn't on, or its switch hasn't been read yet: right after a cold start none of them is, and
            // deleting the share here lost it. It waits; the tabs ask again when the places change, and a share
            // nobody opened goes after the hour.
            opens = false
        }
        guard opens else { return false }
        opened.insert(payload.id)
        // Older shares nobody saw open go with the one taken, or each would open by itself at a later return. One that
        // another window is still reading stays until it has, and so do the ones that wait for the Studio.
        ShareInbox.removeOthers(keeping: opened.union(waiting))
        return true
    }

    /// A share's page starts reading at once, and keeps what it read however often the page is built: a sheet already
    /// up (a first-run notice on a cold start) makes SwiftUI build it before it can show.
    private func reading(_ payload: ShareInPayload) -> ShareInArrival {
        let arrival = ShareInArrival(payload: payload)
        Task { await arrival.read() }
        return arrival
    }

    /// The Christmas card flow in Mail, with the first photo waiting for "Write on the back".
    private func openCards(_ payload: ShareInPayload) -> Bool {
        defer { ShareInbox.remove(id: payload.id) }
        guard let first = payload.files.first(where: { $0.kind == .image }),
              let folder = ShareInbox.folder(id: payload.id),
              let data = try? Data(contentsOf: folder.appendingPathComponent(first.name)) else { return false }
        ShareInCardPhoto.shared.leave(data)
        DeepLinkRouter.shared.handle(path: "/app/mailbox/cards")
        return true
    }

    /// The Moments composer (or the Studio from Pulse) with the first photo or video as its draft.
    private func openComposer(_ payload: ShareInPayload, tabs: RootTabModel) -> Bool {
        let studio = ReinventedStudioPresenter.shared
        // One half made in this window keeps its place too: it says so, and what was shared opens once it is out or closed.
        let making = studio.isHere ? studio.composing?.model : nil
        let holdsWork = making.map { $0.draft != nil || !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } ?? false
        if Self.studioIsPulse, studio.composing != nil, !studio.isHere || holdsWork || waiting.contains(payload.id) {
            // It isn't put in the place of the Moment being made there: it stays in the App Group, and opens once that
            // Studio has closed, also when the person has gone to its window by then.
            if AppScenes.shared.takesLinks(in: tabs.sceneID), waiting.insert(payload.id).inserted {
                waits += 1
                tabs.selected = RootTab.pulseHome
                if holdsWork {
                    making?.error = "Share this Moment or close it first. Then what you shared opens."
                } else {
                    sayWhereStudioIs()
                }
            }
            return false
        }
        waiting.remove(payload.id)
        defer { ShareInbox.remove(id: payload.id) }
        guard let first = payload.files.first, let folder = ShareInbox.folder(id: payload.id) else { return false }
        // Out of the App Group, which is emptied now: the composer reads it when its gate opens.
        let copy = FileManager.default.temporaryDirectory
            .appendingPathComponent("shared-\(UUID().uuidString)-\(first.name)")
        guard (try? FileManager.default.copyItem(at: folder.appendingPathComponent(first.name), to: copy)) != nil else { return false }
        let shared = MomentsSharedMedia(file: copy, isVideo: first.kind == .video)
        if Self.studioIsPulse {
            tabs.selected = RootTab.pulseHome
            studio.open(MomentsComposeRequest(model: MomentsComposerModel(), studio: true, shared: shared), replacing: true)
        } else {
            tabs.selected = .moments
            MomentsNavigator.shared.pendingShare = shared
        }
        return true
    }

    /// Once what covered the tabs has gone (`waits`).
    private func sayWhereStudioIs() {
        Task {
            try? await Task.sleep(for: .milliseconds(600))
            _ = ReinventedStudioPresenter.shared.hasRoomOrShowsIt()
        }
    }
}

/// The places a person can share to right now, as the tabs know them.
struct ShareInPlaces: Equatable {
    /// The Moments switch is on for the person.
    var moments = false
    /// The Plans switch is on for the person.
    var plans = false
    /// Christmas cards are open and take a photo of the person's own.
    var cards = false
}

/// On the tabs' root: tells the extension who is signed in, opens a share when the app comes forward, and holds
/// the cover Pulse's composer and the chat flows show in.
struct ShareInLanding: ViewModifier {
    /// The signed-in account and its name.
    let account: String?
    let name: String
    let tabs: RootTabModel
    let places: ShareInPlaces
    /// Closes the tabs' own covers (the profile, an invitation), which would hide what opens.
    let closeCovers: () -> Void

    @State private var coordinator = ShareInCoordinator.shared
    /// The share this window shows (Pulse's composer, a chat, a plan's chat). Each window has a page of its own: it stays
    /// up long after its photos were sent, for the chat they went to.
    @State private var page: ShareInArrival?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.appSceneID) private var sceneID

    private var published: String {
        "\(account ?? "")|\(name)|\(places)|\(ShareInCoordinator.studioIsPulse)"
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: coordinator.waits) { _, _ in
                if AppScenes.shared.takesLinks(in: tabs.sceneID) { closeCovers() }
            }
            .task(id: published) {
                ShareInCoordinator.publish(account: account, places: places)
                arrive()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { arrive() }
            }
            .onChange(of: AppScenes.shared.waiting(coordinator.arrivals, in: sceneID)) { _, _ in arrive() }
            // A share that came while this page was up waited for it: it opens once the page has gone.
            .fullScreenCover(item: $page, onDismiss: { arrive() }, content: { arrival in
                ShareInCover(arrival: arrival) { page = nil }
                    .readableColumn()
            })
    }

    private func arrive() {
        // With two windows, the one in use opens it.
        guard page == nil, AppScenes.shared.takesLinks(in: sceneID) else { return }
        // Whatever a share opens (a cover here, the Moments composer, the card flow), the tabs' own covers close: the
        // composer opened under the profile cover and was never seen.
        if coordinator.arrive(account: account, tabs: tabs, places: places, show: { page = $0 }) { closeCovers() }
    }
}

/// One share on its way into its page: what was shared, read from the App Group once. Held by the window's tabs, not by
/// the page's screen, which SwiftUI may build more than once before it shows.
@Observable
@MainActor
final class ShareInArrival: Identifiable {
    let payload: ShareInPayload
    /// The photos and videos, read as ones picked from the album are; nil while reading.
    private(set) var media: [PulseComposePhoto]?
    /// The videos' first frames, by attachment, for what is being sent on a big screen (`ShareInSending`).
    private(set) var firstFrames: [String: UIImage] = [:]
    private(set) var failed = false
    private var started = false

    init(payload: ShareInPayload) {
        self.payload = payload
    }

    /// The words and the link, one under the other.
    var words: String {
        [payload.text, payload.link]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    /// The same pictures as a chat's composer takes them; a video goes as the album's are sent there.
    var attachments: [ChatQueuedAttachment] {
        (media ?? []).map { photo in
            let mimeType = photo.mimeType ?? "image/jpeg"
            return ChatQueuedAttachment(
                id: photo.id.uuidString,
                kind: mimeType.hasPrefix("image/") ? .image : .document,
                filename: photo.filename ?? "photo.jpg",
                mimeType: mimeType,
                data: photo.data,
                liveVideo: photo.liveVideo
            )
        }
    }

    /// Reads the files into memory, then empties the App Group folder: the composer owns them from here.
    func read() async {
        guard !started else { return }
        started = true
        defer { ShareInbox.remove(id: payload.id) }
        guard let folder = ShareInbox.folder(id: payload.id) else {
            failed = true
            return
        }
        // A post carries nine, a chat message five; the rest stay behind.
        let most = payload.destination == .pulse ? pulseComposeMaxPhotos : 5
        var read: [PulseComposePhoto] = []
        for file in payload.files.prefix(most) {
            let url = folder.appendingPathComponent(file.name)
            guard let photo = try? await PulseComposePhoto.shared(file: url, isVideo: file.kind == .video) else { continue }
            read.append(photo)
            // For the chat and plan pickers; Pulse's composer shows its own.
            if file.kind == .video, payload.destination != .pulse, WideLayout.mayBeBigScreen {
                firstFrames[photo.id.uuidString] = await firstFrame(of: url)
            }
        }
        if read.isEmpty, !payload.files.isEmpty {
            failed = true
            return
        }
        media = read
    }

    /// Read from the file, before it goes: a chat takes the video as bytes.
    private func firstFrame(of video: URL) async -> UIImage? {
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: video))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1200, height: 1200)
        guard let frame = try? await generator.image(at: .zero).image else { return nil }
        return UIImage(cgImage: frame)
    }
}

/// Pulse's composer, a chat or a plan's chat, once what was shared is read.
private struct ShareInCover: View {
    let arrival: ShareInArrival
    let onClose: @MainActor () -> Void

    var body: some View {
        Group {
            if let media = arrival.media {
                switch arrival.payload.destination {
                case .messages:
                    ShareInChatFlow(
                        attachments: arrival.attachments,
                        firstFrames: arrival.firstFrames,
                        text: arrival.words,
                        roomId: arrival.payload.conversationId,
                        onClose: onClose
                    )
                case .plans:
                    ShareInPlanFlow(
                        attachments: arrival.attachments,
                        firstFrames: arrival.firstFrames,
                        text: arrival.words,
                        onClose: onClose
                    )
                default:
                    PulseComposeFlowView(
                        prefillBody: arrival.words.isEmpty ? nil : arrival.words,
                        prefillPhotos: media,
                        onCancel: onClose
                    ) { _ in onClose() }
                }
            } else {
                reading
            }
        }
        .task { await arrival.read() }
    }

    private var reading: some View {
        VStack(spacing: Spacing.s4) {
            if arrival.failed {
                Text("Couldn't open what you shared.")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Share it again from the other app.")
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                ProgressView()
                    .accessibilityLabel("Opening what you shared")
            }
            GhostButton(title: arrival.failed ? "Close" : "Cancel") { onClose() }
                .frame(maxWidth: 200)
                .accessibilityIdentifier("shareIn.cover.close")
        }
        .padding(Spacing.s5)
        // Half folded like a book, Cancel keeps beside the fold instead of on the crease.
        .centeredClearOfFold()
        .background(Theme.Color.appBg.ignoresSafeArea())
    }
}

//
//  ReinventedOwnPost.swift
//  Pantopus
//
//  Your new post shows first (founder, 2026-12-21). By distance and time it could be anywhere in the list, so people
//  thought it hadn't posted. A post or a Moment made from the new Pulse now leads the list it went to (the server puts it
//  there when asked, `first`), the list goes to its top, a line says where it went and the row stands out for four
//  seconds. All of it waits until Pulse is in front again: the composer or the Studio is still over it when the post is
//  announced. Passing on, reposts and Retakes stay as they were.
//

import SwiftUI
import UIKit

/// The person's new post or Moment, and the list it leads.
struct ReinventedOwnFirst: Equatable {
    let id: String
    let reach: String
}

@MainActor
@Observable
final class ReinventedOwnPost {
    static let shared = ReinventedOwnPost()

    /// Made, and not shown yet: Pulse isn't in front, or its list isn't read.
    struct Waiting: Equatable {
        let id: String
        /// What to say; nil for a Moment, whose own line says it.
        let line: String?
        /// The window whose Pulse shows it (`\.appSceneID`): the one it was posted from.
        let sceneID: String?
    }

    private(set) var waiting: Waiting?
    /// The row that stands out now.
    private(set) var lit: String?
    /// When the last one was shown; nil while it waits.
    @ObservationIgnored private(set) var shownAt: Date?
    /// Moments made from the new Pulse whose files may still be going up, by id.
    @ObservationIgnored private var moments: Set<String> = []

    func made(moment id: String) {
        moments.insert(id)
    }

    /// Whether the Moment that just went live was made here.
    func takes(moment id: String) -> Bool {
        moments.remove(id) != nil
    }

    func wait(for id: String, line: String? = nil, in sceneID: String?) {
        shownAt = nil
        waiting = Waiting(id: id, line: line, sceneID: sceneID)
    }

    /// What Pulse in the window `sceneID` is to show: also what was for a window that has gone since.
    func waiting(in sceneID: String?) -> Waiting? {
        guard let waiting else { return nil }
        if waiting.sceneID == sceneID { return waiting }
        let hasGone = waiting.sceneID.flatMap(AppScenes.scene(withID:)) == nil
        return hasGone ? AppScenes.shared.waiting(waiting, in: sceneID) : nil
    }

    /// Its row is on the screen.
    func shown(_ own: Waiting) {
        guard waiting == own else { return }
        waiting = nil
        shownAt = Date()
        lit = own.id
        Task {
            try? await Task.sleep(for: .seconds(4))
            if lit == own.id { lit = nil }
        }
    }
}

/// Whether the person has the tabs before them, in one of the app's windows (`\.appSceneID`), or for nil in the one in use.
@MainActor
enum ReinventedFront {
    private static func window(_ sceneID: String?) -> UIWindow? {
        let scene = sceneID.flatMap(AppScenes.scene(withID:)) ?? AppScenes.current
        return scene?.activationState == .foregroundActive ? scene?.keyWindow : nil
    }

    /// The app is in front, and no sheet, cover or question is open in it, nor the side menu or the app's lock, which it
    /// draws itself.
    static func isClear(in sceneID: String?) -> Bool {
        guard !GuidanceCenter.shared.sideMenuOpen, !AppLockManager.shared.isLocked, !AppLockManager.shared.isPrompting else { return false }
        guard let root = window(sceneID)?.rootViewController else { return false }
        return root.presentedViewController == nil
    }

    /// A finger is on the screen.
    static func isTouched(in sceneID: String?) -> Bool {
        guard let window = window(sceneID) else { return false }
        var views: [UIView] = [window]
        while let view = views.popLast() {
            if view.gestureRecognizers?.contains(where: { $0.numberOfTouches >= 1 }) == true { return true }
            views += view.subviews
        }
        return false
    }

    static func wait(in sceneID: String? = nil) async {
        while !Task.isCancelled, !isClear(in: sceneID) {
            try? await Task.sleep(for: .milliseconds(150))
        }
    }
}

extension ReinventedPulseModel {
    /// The new post leads its list, read again from the top; on another list, that one opens.
    func lead(with first: ReinventedOwnFirst) async {
        place.startsAtTop = true
        guard reach == first.reach else { return await pick(reach: first.reach, miles: miles, first: first) }
        place.first = first
        await refresh(forgettingKept: true)
    }

    /// Pulled to refresh: the list as it is now, the new post in its own place.
    func pulled() async {
        place.first = nil
        await refresh(forgettingKept: true)
    }

    /// The When or the filters changed. By the person, the new post no longer leads; by the app itself (posting turns
    /// Tonight back to All time) it does.
    func filtersChanged() {
        if !place.appChangesTime { place.first = nil }
        place.appChangesTime = false
    }

    func goToTop() {
        place.leavesOff()
        place.startsAtTop = false
        place.landing = nil
        landings += 1
    }

    /// An evening card or the strip of Moments can stand above the rows, and the new one would be half hidden at the list's
    /// top: then the list goes to the row itself.
    func bringIntoView(_ id: String) {
        guard let row = ["post-\(id)", "moment-\(id)"].lazy.compactMap(shownRow).first, !place.showsWhole(row) else { return }
        scrollTarget = row
    }

    /// A post was just made: the list it is in opens with it at its top. One sent to connections only is in Close
    /// circle, one sent to people nearby in Around me; on the other list it was missing, as if it hadn't posted. Moved,
    /// the answer is the line that says where it went; on its own list already, the list reads again so the post shows,
    /// and there is no line. `moves` is false in an app window it wasn't posted from: that one keeps its list.
    func showPosted(_ created: PulsePostCreated, moves: Bool) async -> String? {
        let home = created.toConnections ? "close" : "around"
        guard reach != home else {
            await refresh()
            return nil
        }
        guard moves else { return nil }
        Task { await pick(reach: home, miles: miles) }
        return Self.movedLine(created)
    }

    fileprivate static func movedLine(_ created: PulsePostCreated) -> String {
        created.toConnections
            ? "Posted to your connections. It's here under Connections."
            : "Posted for people near you. It's here in Around me."
    }
}

/// A post was made (`PulsePostsRefresh.notifyPostCreated`): the new Pulse opens the list it is in and says where it went
/// until the line fades. Made from Pulse itself, the post leads that list and stands out once Pulse is in front, and the
/// Home question waits behind it (`ReinventedHomePrompt`).
struct ReinventedPostedNote: ViewModifier {
    let pulse: ReinventedPulseModel
    let map: ReinventedMapModel
    /// Something of Pulse's own is open: the search, a post's window.
    let busy: Bool
    @State private var note: String?
    @State private var own = ReinventedOwnPost.shared
    @State private var home = ReinventedHomePrompt.shared
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .pulsePostsDidChange)) { change in
                guard let created = change.userInfo?[PulsePostsRefresh.createdKey] as? PulsePostCreated else {
                    return readAgain(after: change.userInfo?[PulsePostsRefresh.changeKey] as? PulsePostChange)
                }
                let moves = AppScenes.shared.takesLinks(in: sceneID)
                if created.fromPulse, moves {
                    lead(with: created)
                } else {
                    Task { note = await pulse.showPosted(created, moves: moves) }
                }
            }
            .task(id: own.waiting(in: sceneID)) { await showOwn() }
            .task(id: "\(home.offers)|\(busy)") { if !busy { await home.askWhenQuiet(in: sceneID) } }
            .overlay(alignment: .bottom) {
                if let note {
                    ToastView(message: ToastMessage(text: note, kind: .success))
                        .padding(.bottom, Spacing.s10)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .dismissToast(after: note, minimum: 4) { self.note = nil }
                        .accessibilityIdentifier("reinventedPulse.postedNote")
                }
            }
    }

    /// A post deleted on its own page (in its window, the list stays beside it), or one edited, closed or its author
    /// blocked: the list reads again, as today's feed does. One changed where it is (a reaction, a save, a reply) leaves
    /// the list and the reader's place in it alone.
    private func readAgain(after changed: PulsePostChange?) {
        // The loaded list hears this itself (`ReinventedPulseList`): read here only when it is not drawn (its skeleton or
        // failure, or My Atlas in its place). Both reading, one cancelled the other.
        guard pulse.load != .loaded || map.atlas, changed == nil || changed?.removed == true else { return }
        Task { await pulse.refresh(forgettingKept: true) }
    }

    private func lead(with created: PulsePostCreated) {
        let first = ReinventedOwnFirst(id: created.postId, reach: created.toConnections ? "close" : "around")
        let stays = !created.toConnections && pulse.reach == first.reach
        let line = stays ? "Posted. People near you can see it." : ReinventedPulseModel.movedLine(created)
        own.wait(for: first.id, line: line, in: sceneID)
        Task { await pulse.lead(with: first) }
    }

    /// Once nothing is over Pulse and the list with the new row is here (or, without a connection, after a while).
    private func showOwn() async {
        guard let waiting = own.waiting(in: sceneID) else { return }
        await ReinventedFront.wait(in: sceneID)
        // The cover's own closing, and the read it was over.
        try? await Task.sleep(for: .milliseconds(350))
        for _ in 0..<50 where pulse.counting || pulse.load == .loading {
            try? await Task.sleep(for: .milliseconds(100))
        }
        guard !Task.isCancelled else { return }
        pulse.goToTop()
        try? await Task.sleep(for: .milliseconds(80))
        guard !Task.isCancelled else { return }
        pulse.bringIntoView(waiting.id)
        if let line = waiting.line { note = line }
        own.shown(waiting)
    }
}

/// The new post's row stands out for a moment.
struct ReinventedOwnLight: ViewModifier {
    /// The rows this line shows.
    let rows: [String]

    func body(content: Content) -> some View {
        let id = ReinventedOwnPost.shared.lit
        let lit = id.map { rows.contains("post-\($0)") || rows.contains("moment-\($0)") } ?? false
        content
            .overlay {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.primarySolid, lineWidth: 3)
                    .padding(.horizontal, Spacing.s3)
                    .opacity(lit ? 1 : 0)
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            .animation(.easeInOut(duration: 0.4), value: lit)
    }
}

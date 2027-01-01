//
//  MomentsTabRoot.swift
//  Pantopus
//
//  The Moments tab (founder decision 2026-11-08, design canvas "Pantopus
//  Moments Screens"), between Pulse and Plans and present only while the
//  `moments` switch is on (`RootTabView` adds and removes it at runtime).
//  Its screen is the map; watching (V1–V5) and posting (P1–P4) open over it
//  full screen, and the map shows a Moment's progress after the Post sheet
//  closes (P5).
//
//  The map's rings, camera and the spot zoomed into are held here, above the
//  screen that shows them, so watching or posting comes back to the map as
//  it was. So is watching itself (`MomentsWatchSession`): on the iPhone Duo a
//  fold can build the viewer again, and it picks up where it was.
//

import SwiftUI

/// Watching: these rings in this order, from one of them.
struct MomentsWatchRequest: Identifiable {
    let id = UUID()
    let rings: [MomentRingDTO]
    let start: Int
    /// Play all: only the Moments not watched yet.
    let newOnly: Bool
}

/// Hand-off into the Moments tab from outside it: the "added a Moment" push and its link
/// (`/app/moments/<id>`). `MomentsTabRoot` plays it.
@Observable
@MainActor
final class MomentsNavigator {
    static let shared = MomentsNavigator()

    /// A Moment to play once the Moments tab shows.
    var pending: String?
    /// A photo or video shared from another app, for the composer to open with once the Moments tab shows
    /// (`ShareInCoordinator`).
    var pendingShare: MomentsSharedMedia?
    /// "Post a Moment" from "Create or ask" (spec 2.1): the composer opens once the Moments tab shows.
    var pendingCompose = false
    /// A Moment the assistant wrote ("Open in Moments"): the composer opens on it once the Moments tab shows.
    var pendingDraft: AIMomentDraft?

    private init() {}
}

/// Posting, from + or "Add a Moment". What's being written is held here, above the composer's cover: on the
/// iPhone Duo a fold can build the composer again, and it picks up where it was.
struct MomentsComposeRequest: Identifiable {
    let id = UUID()
    let model: MomentsComposerModel
    /// "Pulse, reinvented" was on for the person when + was tapped: the Studio (`MomentsStudioComposer`) opens, and
    /// stays while the switch stays on (`MomentsComposerChoice`). Off, today's composer.
    var studio = false
    /// Shared from another app: the composer takes it once it may take anything (`MomentsComposerChoice`).
    var shared: MomentsSharedMedia?
}

/// One photo or video another app's share sheet handed to Pantopus, as a file. It becomes the draft once
/// (`taken`), however often a fold on the iPhone Duo builds the composer again.
@MainActor
final class MomentsSharedMedia: Equatable {
    let file: URL
    let isVideo: Bool
    var taken = false

    init(file: URL, isVideo: Bool) {
        self.file = file
        self.isVideo = isVideo
    }

    nonisolated static func == (lhs: MomentsSharedMedia, rhs: MomentsSharedMedia) -> Bool {
        lhs === rhs
    }
}

public struct MomentsTabRoot: View {
    @State private var flags = MomentsFlags.shared
    @State private var map = MomentsMapViewModel()
    @State private var watching: MomentsWatchSession?
    @State private var composing: MomentsComposeRequest?
    /// How the iPhone Duo is held (`.phone` on phones), for the screens opened over the map.
    @State private var duo = MomentsDuoScreen()
    @State private var showsAreaPicker = false
    @State private var navigator = MomentsNavigator.shared
    /// The window this tab is in: what another screen or a link hands over opens in the one the person is using.
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// The phone's light or dark, for the sheets over the always-dark viewer.
    @Environment(\.colorScheme) private var colorScheme

    public init() {}

    public var body: some View {
        NavigationStack {
            // Open sideways, the iPhone Duo shows watching as a card beside the map (board O2).
            MomentsMapView(
                viewModel: map,
                actions: actions,
                watching: duo.pose.isWide ? watching : nil,
                viewerHooks: viewerHooks
            )
            .toolbar(.hidden, for: .navigationBar)
            .guidanceScreen(.moments)
        }
        .sheet(isPresented: $showsAreaPicker) {
            MomentsAreaPicker(viewModel: map) { showsAreaPicker = false }
                // The card's height on an iPad: a list has none of its own.
                .frame(idealHeight: 280)
                .presentationDetentsFittingContentOnIPad([.medium])
                .presentationBackground(Theme.Color.appSurface)
        }
        // Everywhere else it's full screen. A fold that moves it into the card takes the cover down without ending
        // it: only the person's close ends watching.
        .fullScreenCover(item: Binding(get: { duo.pose.isWide ? nil : watching }, set: { _ in })) { session in
            MomentsViewer(
                session: session,
                systemScheme: colorScheme,
                onShowPlace: { ring in map.showPlace(latitude: ring.latitude, longitude: ring.longitude) },
                onHideAuthor: viewerHooks.onHideAuthor,
                onShowAuthor: viewerHooks.onShowAuthor,
                onClose: viewerHooks.onClose
            )
        }
        .fullScreenCover(item: $composing) { request in
            MomentsComposerChoice(request: request) { composing = nil }
        }
        // Over the card beside the map: its Moment waits under the camera, and plays on when that closes.
        .onChange(of: composing != nil) { _, open in watching?.isUnderStudio = open && duo.pose.isWide }
        .onChange(of: flags.moments) { _, isOn in
            // Moments switched off: nothing of Moments is left open (the bar drops this tab).
            if !isOn {
                endWatching()
                composing?.model.abandon()
                composing = nil
                showsAreaPicker = false
                navigator.pending = nil
                navigator.pendingShare = nil
                navigator.pendingDraft = nil
            }
        }
        .onChange(of: waiting(navigator.pending), initial: true) { _, _ in playLinked() }
        // Shared from another app into Moments: the composer opens with it.
        .onChange(of: waiting(navigator.pendingShare), initial: true) { _, shared in
            guard flags.moments, composing == nil, let shared else { return }
            navigator.pendingShare = nil
            showsAreaPicker = false
            composing = MomentsComposeRequest(
                model: MomentsComposerModel(), studio: PulseReinventedFlags.shared.isOn, shared: shared
            )
        }
        // "Post a Moment" from "Create or ask": the composer, as the tab's own + opens it.
        .onChange(of: navigator.pendingCompose && AppScenes.shared.takesLinks(in: rootTabs?.sceneID), initial: true) { _, wanted in
            guard wanted else { return }
            navigator.pendingCompose = false
            guard flags.moments, composing == nil else { return }
            showsAreaPicker = false
            composing = MomentsComposeRequest(model: MomentsComposerModel(), studio: PulseReinventedFlags.shared.isOn)
        }
        // "Open in Moments" on a Moment the assistant wrote: the composer, with it filled in.
        .onChange(of: waiting(navigator.pendingDraft), initial: true) { _, draft in
            guard let draft else { return }
            navigator.pendingDraft = nil
            guard flags.moments, composing == nil else { return }
            showsAreaPicker = false
            composing = MomentsComposeRequest(
                model: MomentsComposerModel(assistantDraft: draft), studio: PulseReinventedFlags.shared.isOn
            )
        }
        // A link that came while a Moment was being written waits for the composer to close.
        .onChange(of: composing == nil) { _, _ in playLinked() }
        // A fold or a turn switches layouts at once (the card and the cover trade places without sliding).
        .readsMomentsDuoScreen(Binding(get: { duo }, set: { screen in
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) { duo = screen }
        }))
        // The screens opened over the map know how the Duo is held from their first frame.
        .environment(\.momentsDuoScreen, duo)
    }

    /// What watching does to the map, in the cover or the card: hides a muted or blocked person, and on close reads
    /// the map again.
    private var viewerHooks: MomentsViewerHooks {
        MomentsViewerHooks(
            onHideAuthor: { map.hide(authorId: $0) },
            onShowAuthor: { map.unhide(authorId: $0) },
            onClose: {
                // The map shows where the last person watched was, when it isn't showing it (a push's Moment too).
                // Open sideways the card is beside the map, which moves for it already.
                if !duo.pose.isWide { map.showWatched(watching?.model.ring) }
                endWatching()
                Task { await map.load() }
                // A Moment opened from a push while another tab was up: what was watched is no longer new.
                Task { await MomentsTabDot.shared.reread() }
            }
        )
    }

    /// Watching starts: whatever was playing before stops.
    private func watch(_ request: MomentsWatchRequest) {
        watching?.end()
        watching = MomentsWatchSession(request: request) { map.markWatched($0) }
    }

    /// The person closed it (or Moments went away): it stops. A screen going away never stops it.
    private func endWatching() {
        watching?.end()
        watching = nil
    }

    /// What was handed to Moments, while this window is the one to open it.
    private func waiting<Value>(_ value: Value?) -> Value? {
        AppScenes.shared.waiting(value, in: rootTabs?.sceneID)
    }

    /// A Moment named by a link (the "added a Moment" push): the viewer opens on that one, as from a chat
    /// quote. Ended, or not yours to see: the map, with a line saying so.
    private func playLinked() {
        guard flags.moments, composing == nil, let id = waiting(navigator.pending) else { return }
        navigator.pending = nil
        showsAreaPicker = false
        Task {
            do {
                let moment = try await MomentsAPI.send(MomentsEndpoints.moment(id: id), as: MomentEnvelope.self).moment
                var me: String?
                if case let .signedIn(user) = AuthManager.shared.state { me = user.id }
                let ring = MomentRingDTO(moment: moment, mine: moment.author.id == me)
                watch(MomentsWatchRequest(rings: [ring], start: 0, newOnly: false))
            } catch {
                let failure = error as? MomentsFailure
                // The map's short note (the pill that says "Your Moment is live"), without its check mark.
                MomentsUploader.shared.plainNote = failure == .ended || failure == .notFound
                    ? "This Moment has ended."
                    : failure?.message ?? "Couldn't open that Moment."
            }
        }
    }

    private var actions: MomentsMapActions {
        MomentsMapActions(
            watch: { rings, start, newOnly in
                guard !rings.isEmpty else { return }
                watch(MomentsWatchRequest(rings: rings, start: start, newOnly: newOnly))
            },
            compose: {
                composing = MomentsComposeRequest(model: MomentsComposerModel(), studio: PulseReinventedFlags.shared.isOn)
            },
            areaPicker: { showsAreaPicker = true }
        )
    }
}

/// The area pill's sheet: where the map is.
struct MomentsAreaPicker: View {
    let viewModel: MomentsMapViewModel
    let onClose: () -> Void

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row(title: "Near you", icon: .locationArrow, selected: viewModel.centerSource == .gps) {
                        Task { await viewModel.locate() }
                    }
                    .accessibilityIdentifier("moments.area.nearYou")
                    if viewModel.homeCenter != nil {
                        row(title: "Your home", icon: .home, selected: viewModel.centerSource == .home) {
                            Task { await viewModel.useHome() }
                        }
                        .accessibilityIdentifier("moments.area.home")
                    }
                } footer: {
                    Text("Your location only moves the map. Nobody sees it.")
                }
            }
            .navigationTitle("Area")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", action: onClose)
                }
            }
        }
        .closesOnEscape("Done", perform: onClose)
    }

    private func row(title: String, icon: PantopusIcon, selected: Bool, action: @escaping () -> Void) -> some View {
        Button {
            action()
            onClose()
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, color: Theme.Color.primaryTint)
                Text(title)
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: 0)
                if selected { Icon(.check, size: 16, strokeWidth: 2.5, color: Theme.Color.primaryTint) }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

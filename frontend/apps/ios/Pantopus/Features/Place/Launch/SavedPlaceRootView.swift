//
//  SavedPlaceRootView.swift
//  Pantopus
//
//  The Place tab for someone who saved their address privately but has no
//  Home yet: their address, one next step (set it up as their Home), and
//  what's public about it. They are never asked for the address again.
//  The facts are the preview's own (`PlacePreviewContent`), read for the
//  saved point by `GET /api/saved-places/:id/preview`, with an account-scoped
//  copy shared with its public detail pages.
//

import SwiftUI

@Observable
@MainActor
final class SavedPlaceRootViewModel {
    enum State {
        case loading
        case loaded(PlacePreview)
        case error
    }

    let place: SavedPlaceDTO
    private(set) var state: State = .loading
    private(set) var isRefreshing = false
    var refreshFailureMessage: String?
    private let store: ScreenStore

    init(place: SavedPlaceDTO, api: APIClient = .shared) {
        self.place = place
        store = ScreenStore.store(for: api)
        if let copy = store.peek(SavedPlacesEndpoints.preview(id: place.id), as: PlacePreview.self) {
            state = .loaded(copy.value)
        }
    }

    /// A failed re-read keeps the facts already on screen.
    func load(force: Bool = false) async {
        do {
            let copy = try await store.load(
                SavedPlacesEndpoints.preview(id: place.id),
                as: PlacePreview.self,
                kind: .today,
                topics: [ScreenTopic.savedPlaces, ScreenTopic.today],
                force: force
            )
            state = .loaded(copy.value)
            refreshFailureMessage = copy.refreshFailed ? "Couldn't refresh. Showing saved information." : nil
        } catch is CancellationError {
            return
        } catch {
            if case .loaded = state, !ScreenStore.isRefusal(error) {
                refreshFailureMessage = "Couldn't refresh. Showing saved information."
                return
            }
            state = .error
        }
    }

    func refresh() async {
        isRefreshing = true
        defer { isRefreshing = false }
        await load(force: true)
    }
}

struct SavedPlaceRootView: View {
    @State private var kept: KeptModel<SavedPlaceRootViewModel>
    private let unreadCount: Int
    private let scrollToTop: UUID?
    private let onOpenNotifications: () -> Void
    private let onOpenMenu: () -> Void
    private let onSetUpHome: () -> Void
    private let onLookUpAddress: () -> Void
    private let onOpenDetail: ((PlaceDetailGroup) -> Void)?
    /// "Ask Pantopus: what does this mean for me?": the assistant, about this saved address.
    @State private var askTopic: AIAskTopic?

    init(
        viewModel: @autoclosure @escaping @MainActor () -> SavedPlaceRootViewModel,
        unreadCount: Int,
        scrollToTop: UUID?,
        onOpenNotifications: @escaping () -> Void,
        onOpenMenu: @escaping () -> Void,
        onSetUpHome: @escaping () -> Void,
        onLookUpAddress: @escaping () -> Void,
        onOpenDetail: ((PlaceDetailGroup) -> Void)? = nil
    ) {
        _kept = State(initialValue: KeptModel(viewModel))
        self.unreadCount = unreadCount
        self.scrollToTop = scrollToTop
        self.onOpenNotifications = onOpenNotifications
        self.onOpenMenu = onOpenMenu
        self.onSetUpHome = onSetUpHome
        self.onLookUpAddress = onLookUpAddress
        self.onOpenDetail = onOpenDetail
    }

    private var viewModel: SavedPlaceRootViewModel {
        kept.model
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    header
                        .id(Self.topAnchor)
                    nextStep
                        .padding(.top, Spacing.s4)
                    content { id in withAnimation(.easeOut(duration: 0.3)) { proxy.scrollTo(id, anchor: .top) } }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, Spacing.s10)
            }
            .onChange(of: scrollToTop) { _, _ in
                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
            }
        }
        .background(Theme.Color.appBg)
        // With the navigation bar hidden the content slid under the status
        // bar; this zero-height inset paints the app background there.
        .safeAreaInset(edge: .top, spacing: 0) {
            Color.clear.frame(height: 0).background(Theme.Color.appBg.ignoresSafeArea(edges: .top))
        }
        .toolbar(.hidden, for: .navigationBar)
        // The facts sit in two columns where both fit, the open iPhone Duo held sideways included.
        .placeColumnsWiden()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .refreshable { await viewModel.refresh() }
        .refreshFailureToast(Bindable(viewModel).refreshFailureMessage)
        .askPantopus($askTopic)
        .refreshesOnStoreChange { await viewModel.load() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("place.savedRoot")
    }

    private static let topAnchor = "place.savedRoot.top"

    /// ☰ first, then the title and address, and the bell and chat button at
    /// the end (founder decision 2026-11-08).
    private var header: some View {
        HStack(alignment: .top, spacing: 4) {
            Button(action: onOpenMenu) {
                Icon(.menu, size: 20, color: Theme.Color.appText)
                    .frame(width: Spacing.s12, height: Spacing.s12)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Menu")
            .menuButtonHint()
            .accessibilityIdentifier("place.menu")
            .guidanceAnchor(.tipMenu)
            VStack(alignment: .leading, spacing: 5) {
                Text("Your Place")
                    .font(.system(size: 28, weight: .bold))
                    .kerning(-0.56)
                    .foregroundStyle(Theme.Color.appText)
                HStack(spacing: 5) {
                    Icon(.mapPin, size: 14, strokeWidth: 2, color: Theme.Color.appTextMuted)
                    Text(viewModel.place.label)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                .accessibilityElement(children: .combine)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 0) {
                PlaceBellButton(unreadCount: unreadCount, action: onOpenNotifications)
                MessagesButton(accessibilityIdentifier: "place.chat")
            }
        }
        .padding(.horizontal, 2)
        .padding(.top, Spacing.s2)
        // On an iPad the row runs the window's width: the menu in its top-left corner, the bell and Messages in its
        // top-right.
        .topBarSpansWindow()
    }

    /// The one next step: make the saved address their Home. On a wide screen the buttons sit beside the words, so they
    /// don't run across the window. Each part has the card's side padding, not the card, so its columns are the facts'
    /// columns: they split at the same width, on the same side of the open iPhone Duo's fold.
    private var nextStep: some View {
        PlaceColumns {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .fill(Theme.Color.homeBg)
                    Icon(.home, size: 20, strokeWidth: 2, color: Theme.Color.home)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Is this your home?")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    Text("Set it up for pickup and radon reminders and your household's tasks.")
                        .font(.system(size: 13.5))
                        .lineSpacing(2)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s4)
            .placeColumn(.leading, order: 0)
            VStack(spacing: Spacing.s3) {
                PrimaryButton(title: "Set up this Home") { onSetUpHome() }
                    .accessibilityIdentifier("place.savedRoot.setUp")
                Button(action: onLookUpAddress) {
                    Text("Look up a different address")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("place.savedRoot.lookUp")
            }
            .modifier(PlaceColumnGap(oneColumn: Spacing.s3, twoColumns: 0))
            .padding(.horizontal, Spacing.s4)
            .placeColumn(.trailing, order: 1)
            HStack(spacing: 6) {
                Icon(.shieldCheck, size: 14, strokeWidth: 2.25, color: Theme.Color.home)
                Text("Saved privately. Only you can see it.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .accessibilityElement(children: .combine)
            .padding(.top, Spacing.s3)
            .padding(.horizontal, Spacing.s4)
            .placeColumn(.leading, order: 2)
        }
        .padding(.vertical, Spacing.s4)
        .placeCard()
        // One place in VoiceOver's order: its parts and the facts' sections below count from the same number.
        .modifier(PlaceSectionsReadTogether())
    }

    /// The facts, in the server's order; a glance row's tap scrolls to its card.
    @ViewBuilder
    private func content(scrollTo: @escaping (String) -> Void) -> some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: 8) {
                ForEach(0..<3, id: \.self) { _ in
                    PlaceSkeleton(widthFraction: 1, height: 76, radius: 16)
                }
            }
            .padding(.top, 20)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading what's public about this address")
        case let .loaded(preview):
            if preview.status == .couldNotPlace || preview.status == .unsupportedRegion {
                Text(preview.message ?? "We couldn't place this address.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.top, 20)
            } else {
                PlacePreviewContent(
                    preview: preview,
                    showsLocked: false,
                    onOpenDetail: onOpenDetail,
                    onAsk: { askTopic = .savedPlace(id: viewModel.place.id) },
                    onScrollTo: scrollTo,
                    onAction: onSetUpHome,
                    onRetry: { Task { await viewModel.refresh() } },
                    retrying: viewModel.isRefreshing
                )
            }
        case .error:
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Couldn't load what's public about this address.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Button("Try again") { Task { await viewModel.refresh() } }
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("place.savedRoot.retry")
            }
            .padding(.top, 20)
        }
    }
}

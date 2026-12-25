//
//  OwnersListView.swift
//  Pantopus
//
//  P15 / T6.3g — Thin wrapper around `ListOfRowsView`. The data source
//  carries rows + chrome; the view dispatches model `pendingEvent`s to
//  the Invite Owner sheet (a page on the open Duo) and the remove-owner
//  confirm alert.
//

import SwiftUI

/// Pushed onto the You or Hub stack from the `me.owners` action.
public struct OwnersListView: View {
    @Environment(AuthManager.self) private var auth
    @Environment(\.openBeside) private var openBeside
    @State private var viewModel: OwnersListViewModel
    @State private var invitingOwner = false
    /// The invitation as a page, its fields beside what it says (`HomeSheetWay.fillsWindow`).
    @State private var invitePage: HomeFormOpening?
    @State private var removeConfirm: RemoveTarget?
    /// The row whose profile is open beside the list, or over it once the window was narrowed.
    @State private var openedOwner: String?
    /// Set when Transfer opens: after a transfer the roster and the viewer's
    /// own access have changed, so the list reloads when it shows again.
    @State private var refreshOnReturn = false

    private let homeId: String
    /// H6 — host-supplied push to the per-home claim-review surface.
    private let onOpenClaimReview: (@MainActor () -> Void)?
    /// H5 — host-supplied push to the Transfer Ownership form. RN keeps
    /// this as a sticky bottom action on the Owners list
    /// (`src/app/homes/[id]/owners/index.tsx:116-123`).
    private let onOpenTransfer: (@MainActor () -> Void)?

    public init(
        homeId: String,
        currentUserId: String? = nil,
        onOpenClaimReview: (@MainActor () -> Void)? = nil,
        onOpenTransfer: (@MainActor () -> Void)? = nil
    ) {
        self.homeId = homeId
        self.onOpenClaimReview = onOpenClaimReview
        self.onOpenTransfer = onOpenTransfer
        _viewModel = State(
            initialValue: OwnersListViewModel(
                homeId: homeId,
                currentUserId: currentUserId,
                showsClaimReview: onOpenClaimReview != nil
            )
        )
    }

    public var body: some View {
        roster
            .toolbar(.visible, for: .navigationBar)
            .safeAreaInset(edge: .bottom) {
                transferBar.modifier(UnderListColumn(isOn: openBeside != nil, isListCovered: openedOwner != nil))
            }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("ownersList")
            // Someone changed this Home (`sync:changed`) or the socket came back: re-check the open roster,
            // the rows staying on screen meanwhile (Instant Screens).
            .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.home(homeId), kind: .homes) }, perform: {
                await viewModel.load()
            })
            .onAppear {
                Analytics.track(.screenOwnersListViewed)
                if refreshOnReturn {
                    refreshOnReturn = false
                    Task { await viewModel.refresh() }
                }
            }
            .onChange(of: viewModel.pendingEvent) { _, event in
                handle(event)
            }
            .sheet(isPresented: $invitingOwner) {
                NavigationStack { inviteForm }
                    // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
                    .presentationSizingPageOnIPad()
            }
            .homeFormPage(item: $invitePage) { _ in inviteForm }
            .alert(
                "Remove owner?",
                isPresented: Binding(
                    get: { removeConfirm != nil },
                    set: { if !$0 { removeConfirm = nil } }
                ),
                presenting: removeConfirm
            ) { target in
                Button("Remove \(target.displayName)", role: .destructive) {
                    Task { await viewModel.removeOwner(ownerId: target.ownerId) }
                    removeConfirm = nil
                }
                .accessibilityIdentifier("ownersList_removeConfirm")
                Button("Cancel", role: .cancel) { removeConfirm = nil }
            } message: { target in
                Text(
                    "\(target.displayName) will lose owner privileges. " +
                        "If other owners exist, removal may need quorum approval."
                )
            }
            .alert(
                "Couldn't confirm removal",
                isPresented: Binding(
                    get: { viewModel.removalError != nil },
                    set: { if !$0 { viewModel.acknowledgeRemovalError() } }
                )
            ) {
                Button("Refresh owners") {
                    viewModel.acknowledgeRemovalError()
                    Task { await viewModel.refresh() }
                }
                .accessibilityIdentifier("ownersList_removalRefresh")
                Button("OK", role: .cancel) { viewModel.acknowledgeRemovalError() }
            } message: {
                Text(viewModel.removalError ?? "")
            }
    }

    /// The owners. On a big screen an owner's profile opens beside them, as in the members' list; a tap on a phone does
    /// nothing, as before.
    private var roster: ListOfRowsView<OwnersListViewModel, EmptyView> {
        let list = ListOfRowsView(dataSource: viewModel)
        guard let openBeside else { return list }
        return list.opensBeside(placeholder: "Pick an owner to see their profile here.", icon: .shield) { row in
            guard let userId = viewModel.profile(ofRow: row.id),
                  let profile = openBeside(HubRoute.publicProfile(userId: userId), YouRoute.publicProfile(userId: userId))
            else { return nil }
            return AnyView(
                profile
                    .onAppear { openedOwner = row.id }
                    // The next owner's profile appears before this one is gone.
                    .onDisappear { if openedOwner == row.id { openedOwner = nil } }
            )
        }
    }

    /// Sticky bottom action bar — mirrors RN's warning-tinted
    /// "Transfer Ownership" button under the roster.
    @ViewBuilder
    private var transferBar: some View {
        if viewModel.canTransferOwnership, let onOpenTransfer {
            VStack(spacing: Spacing.s0) {
                Button {
                    refreshOnReturn = true
                    onOpenTransfer()
                } label: {
                    HStack(spacing: Spacing.s2) {
                        Icon(.arrowRightLeft, size: 18, color: Theme.Color.warning)
                        Text("Transfer Ownership")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.Color.warning)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .background(Theme.Color.warningBg)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.warningLight, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .pointerLift(cornerRadius: Radii.md)
                .accessibilityIdentifier("ownersList_transferCTA")
            }
            // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
            .padBottomActionWidth()
            .besideFold()
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s4)
            .frame(maxWidth: .infinity)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) {
                Rectangle()
                    .fill(Theme.Color.appBorderSubtle)
                    .frame(height: 1)
            }
        }
    }

    private var inviteForm: some View {
        InviteOwnerFormView(
            homeId: homeId,
            currentUserEmail: currentUserEmail
        ) {
            invitingOwner = false
            invitePage = nil
            viewModel.handleInviteCompleted()
        }
    }

    private func handle(_ event: OwnersListEvent?) {
        guard let event else { return }
        switch event {
        case .openInvite:
            if HomeSheetWay.fillsWindow { invitePage = HomeFormOpening() } else { invitingOwner = true }
        case let .confirmRemove(ownerId, displayName):
            removeConfirm = RemoveTarget(ownerId: ownerId, displayName: displayName)
        case .openClaimReview:
            onOpenClaimReview?()
        }
        viewModel.pendingEvent = nil
    }

    private struct RemoveTarget: Identifiable, Equatable {
        let ownerId: String
        let displayName: String
        var id: String {
            ownerId
        }
    }

    private var currentUserEmail: String {
        if case let .signedIn(user) = auth.state { return user.email }
        return ""
    }
}

/// A bar that acts on the list, under the list's own column while an item can stand beside it (`ListBesideDetail`), not in
/// the middle of both. Gone while the opened item covers the list in a narrow window; the whole width elsewhere.
private struct UnderListColumn: ViewModifier {
    let isOn: Bool
    let isListCovered: Bool
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        let beside = isOn && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
            && width >= ListBesideDetailWidth.minimumScreenWidth
        ZStack {
            if beside || !isListCovered { content }
        }
        .frame(width: beside ? ListBesideDetailWidth.list(in: width, hinge: hinge) : nil)
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
    }
}

#Preview {
    NavigationStack {
        OwnersListView(homeId: "preview-home-id")
    }
    .environment(AuthManager.previewSignedIn)
}

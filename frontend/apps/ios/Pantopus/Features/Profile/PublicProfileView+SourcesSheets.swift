//
//  PublicProfileView+SourcesSheets.swift
//  Pantopus
//
//  The profile with sources' sheets: a month of the record, a piece, today's portfolio, the posts, the share sheet,
//  Known for's full list, "Leave your card" and the picture at the top.
//

import SwiftUI

/// The page's sheets: a month, a piece, the posts and the share sheet. The long ones (a piece, the circle, Known for,
/// the handshakes, Ask the record, the posts, your pieces and the share sheet) are page-sized on an iPad, so they show
/// the profile's column instead of a small form; phones keep their sheets.
struct SourcesSheets: ViewModifier {
    let view: PublicProfileView
    let payload: PublicProfileContent
    let page: ProfilePageModel
    let content: ProfileSourcesContent

    @Environment(\.dynamicTypeSize) private var typeSize

    /// The month a card opens for. A window that got wide enough moves it beside its chart: the card goes, the month
    /// stays.
    private var monthInCard: Binding<ProfileRingMonth?> {
        Binding(
            get: { page.monthIsBesideChart ? nil : page.openedMonth },
            set: { if $0 == nil, !page.monthIsBesideChart { page.closeMonth() } }
        )
    }

    func body(content body: Content) -> some View {
        body
            .sheet(item: monthInCard) { _ in
                ProfileMonthSheet(model: page, firstName: content.header.firstName) { link in
                    page.closeMonth()
                    view.openSourcesLink(link, payload: payload, page: page)
                }
                .presentationDetentsFittingContentOnIPad(
                    typeSize.isAccessibilitySize ? [.large] : [.medium, .large],
                    dragIndicator: .visible
                )
                .dismissesOnEscape()
            }
            .sheet(
                item: Binding(
                    get: { page.openingPieceId.map(ProfileOpenedPiece.init) },
                    set: { if $0 == nil { page.closePiece() } }
                )
            ) { _ in
                ProfilePieceSheet(
                    model: page,
                    isOwner: content.isOwner && view.viewModel.previewAudience == nil && page.openedPieceOwner == nil,
                    onOpenLink: { link in
                        page.closePiece()
                        view.openSourcesLink(link, payload: payload, page: page)
                    },
                    onClose: { page.closePiece() }
                )
                .presentationDragIndicator(.visible)
                .presentationSizingPageOnIPad()
            }
            .sheet(isPresented: view.$showOwnerPieces) { ownerPieces.presentationSizingPageOnIPad() }
            .sheet(isPresented: Binding(get: { page.circleOpen }, set: { if !$0 { page.closeCircle() } })) { circle }
            .sheet(isPresented: Binding(get: { page.knownFor != nil }, set: { if !$0 { page.closeKnownFor() } })) { knownFor }
            .sheet(isPresented: Binding(get: { page.leaveCard != nil }, set: { if !$0 { page.closeLeaveCard() } })) { leaveCard }
            .sheet(isPresented: Binding(get: { page.handshake != nil }, set: { if !$0 { page.closeHandshake() } })) { handshake }
            .sheet(isPresented: Binding(get: { page.handshakesOpen }, set: { page.handshakesOpen = $0 })) { handshakes }
            .sheet(isPresented: Binding(get: { page.ask != nil }, set: { if !$0 { page.closeAsk() } })) { ask }
            .sheet(isPresented: view.$showSourcesPosts) {
                view.sourcesPostsSheet(payload)
                    .presentationSizingPageOnIPad()
            }
            .sheet(isPresented: view.$showProfileShare) { share }
            .modifier(ProfileCoverSheets(
                page: page,
                header: content.header,
                avatarColor: payload.header.avatarColor,
                canChange: content.isOwner && view.viewModel.previewAudience == nil
            ))
    }

    /// Share your profile. What it leads to (the username, a preview, Edit profile) opens once the sheet has gone.
    private var share: some View {
        ProfileShareSheet(
            model: ProfileShareModel(),
            name: content.header.name,
            avatarURL: content.header.portraitURL,
            avatarColor: payload.header.avatarColor,
            userId: content.header.userId,
            onClose: { view.showProfileShare = false },
            onPickUsername: {
                view.showProfileShare = false
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(600))
                    view.usernameShare = UsernameShareSheetModel(currentUsername: view.viewModel.loadedUsername)
                }
            },
            onSeeAsVisitor: {
                view.showProfileShare = false
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(600))
                    view.shownPreview = .anyone
                }
            },
            // Who sees what's "See your profile as" (board 15): the sheet goes, then that preview opens.
            onPreviewAs: { audience in
                view.showProfileShare = false
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(600))
                    view.shownPreview = audience
                }
            },
            // The City track's "Change it" (the web's link to "Who sees your city"): Edit profile holds it here.
            onChangeCity: {
                view.showProfileShare = false
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(600))
                    view.showEditProfile = true
                }
            }
        )
        .presentationDragIndicator(.visible)
        .presentationSizingPageOnIPad()
    }

    /// Today's portfolio, for the owner.
    private var ownerPieces: some View {
        NavigationStack {
            ScrollView {
                ProfilePortfolioSection(
                    userId: content.header.userId,
                    isOwnProfile: true,
                    viewModel: view.viewModel.workModels(userId: content.header.userId, isOwnProfile: true).portfolio
                )
                .padding(Spacing.s4)
            }
            .profileColumn()
            .background(Theme.Color.appBg)
            .navigationTitle("Your pieces")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { view.showOwnerPieces = false }
                }
            }
            .closesOnEscape("Done") { view.showOwnerPieces = false }
        }
    }

    /// Every shown Known-for line (board 14); what a line is tied to opens over the page once the list has gone.
    @ViewBuilder private var knownFor: some View {
        if let model = page.knownFor {
            ProfileKnownForScreen(
                model: model,
                writeFirst: page.knownForWriteFirst,
                onOpenLink: { link in
                    page.closeKnownFor()
                    Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(450))
                        view.openSourcesLink(link, payload: payload, page: page)
                    }
                },
                onClose: { page.closeKnownFor() }
            )
            .presentationDragIndicator(.visible)
            .presentationSizingPageOnIPad()
        }
    }

    /// "Shake hands" (boards 18 and 19): the whole height on a phone (a sheet's default), a card a page wide on an iPad.
    @ViewBuilder private var handshake: some View {
        if let model = page.handshake {
            ProfileHandshakeSheet(model: model) { page.closeHandshake() }
                .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
                .interactiveDismissDisabled(model.offer?.state == .waitingForThem || model.offer?.state == .waitingForYou)
        }
    }

    /// Ask the record (board 16): a screen of its own over the page, in the reading column on an iPad.
    @ViewBuilder private var ask: some View {
        if let model = page.ask {
            ProfileAskRecordScreen(model: model) { page.closeAsk() }
                .presentationDragIndicator(.visible)
                .presentationSizingPageOnIPad()
        }
    }

    /// Your own handshakes, from "Met in person"; a person opens their page, "isn't finished" opens the handshake.
    private var handshakes: some View {
        ProfileHandshakesList(
            onShakeHands: {
                page.handshakesOpen = false
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(450))
                    page.openHandshake()
                }
            },
            onOpenPerson: { target in
                page.handshakesOpen = false
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(450))
                    view.onOpenProfile(target)
                }
            },
            onClose: { page.handshakesOpen = false }
        )
        .cardIdealHeight(520)
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
    }

    /// "Leave your card for Maria" (board 20).
    @ViewBuilder private var leaveCard: some View {
        if let model = page.leaveCard {
            ProfileLeaveCardSheet(model: model, viewerId: PublicProfileViewModel.signedInUserId()) { page.closeLeaveCard() }
                .presentationDetentsFittingContentOnIPad(
                    typeSize.isAccessibilitySize ? [.large] : [.medium, .large],
                    dragIndicator: .visible
                )
        }
    }

    /// The work circle (board 9); a piece chosen there opens over the page once the circle has gone.
    private var circle: some View {
        ProfileCircleScreen(model: page) { piece in
            page.closeCircle()
            Task {
                try? await Task.sleep(for: .milliseconds(450))
                if case let .piece(id, owner) = piece.opening {
                    await page.open(pieceId: id, owner: owner, ownerName: piece.with?.name)
                }
            }
        }
        .presentationDragIndicator(.visible)
        .presentationSizingPageOnIPad()
    }
}

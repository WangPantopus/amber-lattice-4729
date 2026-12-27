//
//  MailboxRootView.swift
//  Pantopus
//
//  The Mailbox, drawn as physical mail (Mail tab drawings, boards "Main",
//  "R1-Before", "R2-Delivery", "R4-NoMail"; reskinned in place from the B.1
//  Mailbox root): the side menu, "Mail" and search on top; your mailbox, your
//  address and today's round; the Me · Home · Biz drawers and the Incoming ·
//  Counter · Vault tabs; then the mail itself, each piece drawn as the object
//  it is (`MailPieceView`), by the day it came. No scanning: mail comes from
//  digital senders (founder decision 2026-10-26).
//

import SwiftUI

public struct MailboxRootView: View {
    @State private var viewModel: MailboxRootViewModel
    /// The Mail tab's top screen carries the side menu, as every tab's does;
    /// pushed anywhere else it has Back.
    private let showsMenuButton: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The open Duo's fold where it runs down the Mailbox: opened from another tab it has both halves, one piece of mail
    /// on each. In the Mail tab it lies on one half, beside the open piece.
    @State private var hinge: PlaceHinge?
    @State private var showsShredded = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The piece open beside the Mailbox on the open Duo.
    @Environment(\.openMailPieceId) private var openPieceId
    @Environment(\.appSceneID) private var sceneID
    private static let heroAnchor = "mailboxHero"

    /// Split init (see GigsFeedView): avoids a Swift 6.1.2 / Xcode 16.4 SILGen
    /// crash in the defaulted-view-model argument generator. Behaviour is
    /// unchanged.
    public init(viewModel: MailboxRootViewModel) {
        self.init(viewModel: viewModel, showsMenuButton: false)
    }

    public init(viewModel: MailboxRootViewModel, showsMenuButton: Bool) {
        _viewModel = State(initialValue: viewModel)
        self.showsMenuButton = showsMenuButton
    }

    public init() {
        self.init(viewModel: MailboxRootViewModel())
    }

    /// The mail lies on both sides of the open Duo's fold, one piece across at the largest text sizes.
    private var besideFold: Bool {
        hinge != nil && !dynamicTypeSize.isAccessibilitySize
    }

    public var body: some View {
        // The mailbox and the mail scroll under the header, which slides away
        // while they scroll down and comes back near the top (founder request
        // 2026-11-07).
        Group {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        Group {
                            // A day with no mail while cards are open: the top card invites a card instead.
                            if viewModel.showsEmptyDayCard, let cards = viewModel.christmasCards {
                                MailEmptyDayCard(hero: viewModel.hero, cards: cards) { viewModel.openChristmasCards() }
                            } else {
                                MailboxHero(model: viewModel.hero, accountId: accountId) { viewModel.selectSent() }
                            }
                        }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, 6)
                        .id(Self.heroAnchor)
                        if let hold = viewModel.vacationHold {
                            MailHoldBanner(hold: hold) { viewModel.openVacationHold() }
                                .padding(.horizontal, Spacing.s4)
                                .padding(.top, Spacing.s3)
                        }
                        MailboxRootHeader(viewModel: viewModel)
                        MailboxPieceList(viewModel: viewModel)
                            .padding(.bottom, Spacing.s6)
                    }
                    // Where the Mailbox has a big screen to itself (the open Duo held upright, an iPad window too narrow for
                    // a piece beside it, the largest text sizes), it is as wide as two pieces of mail, centered.
                    .mailPadFormWidth(besideFold ? .infinity : MailPadLayout.mailboxWidth)
                }
                // Scrolling puts the Vault search's keyboard away.
                .scrollDismissesKeyboard(.immediately)
                .refreshable { await viewModel.refresh() }
                // A new round: back to the top, where the mailbox opens and
                // today's mail lies, wherever the list was left.
                .onChange(of: viewModel.hero.roundKey) { _, key in
                    guard MailboxHero.isNew(roundKey: key, accountId: accountId) else { return }
                    viewModel.keptPieceIds = []
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) {
                        proxy.scrollTo(Self.heroAnchor, anchor: .top)
                    }
                }
                // A new layout of the Mail tab (folding, turning the open Duo) draws a new Mailbox: at the piece
                // open beside it, or at the mail the last one showed.
                .modifier(MailboxPlaceKeeper(model: viewModel, openPieceId: openPieceId, proxy: proxy))
                .modifier(MailListKeys(proxy: proxy, lines: viewModel.mailLines, pieceId: { $0 }, open: viewModel.openFromKeys))
            }
        }
        .scrollAwayHeader { topBar }
        .overlay(alignment: .bottomTrailing) {
            // Writing letters (Mail extras, off for the first launch).
            if let fab = viewModel.fab {
                // An iPad with the round's switch on (cards on big screens): up and in, off the row the tab bar covers.
                let up = WideLayout.isPad && viewModel.christmasCards?.improved == true
                FABButton(action: fab)
                    .padding(Spacing.s4)
                    .padding(EdgeInsets(top: 0, leading: 0, bottom: up ? Spacing.s10 : 0, trailing: up ? Spacing.s2 : 0))
                    // On an iPad the keyboard is usually the piece's beside the Mailbox (a card being written): the
                    // button stays in the Mailbox's corner instead of riding up over the mail.
                    .ignoresSafeArea(.keyboard, edges: WideLayout.isPad ? .bottom : [])
            }
        }
        .background(Theme.Color.appBg)
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: besideFold ? WideLayout.minimumScreenWidth : .infinity)
        .toolbar(.hidden, for: .navigationBar)
        .task { await viewModel.load() }
        // A container, so its buttons keep their own identifiers.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailboxRoot")
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .refreshFailureToast($viewModel.refreshFailureMessage)
        .onReceive(NotificationCenter.default.publisher(for: .mailboxMailLeftList)) { note in
            if let mailId = note.object as? String { viewModel.dropLoadedMail(mailId) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .mailboxMailViewed)) { note in
            if let mailId = note.object as? String { viewModel.markLoadedMailViewed(mailId) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .mailboxMailChanged)) { _ in
            viewModel.markListStale()
            // Beside the open piece the list stays on screen: it reads again now, not when it's next shown.
            if openPieceId != nil { Task { await viewModel.load() } }
        }
        .modifier(MailLocalOffersNavigation(viewModel: viewModel))
        // "See it in Sent" after sending: Sent, then that card.
        .onReceive(NotificationCenter.default.publisher(for: .mailboxOpenSent)) { note in
            viewModel.showSentAfterSending(note.object as? String)
        }
        // A card notice opened the card's page over the Mailbox: Back lands on Sent.
        .onReceive(NotificationCenter.default.publisher(for: .mailboxShowSent)) { _ in
            viewModel.showSentIfPending(in: sceneID)
        }
        // A card taken back on its page: gone from Sent; the flag follows.
        .onReceive(NotificationCenter.default.publisher(for: .mailboxSentChanged)) { note in
            if let id = note.object as? String { viewModel.sent.dropPiece(id) }
            Task { await viewModel.sentChanged() }
        }
        .onAppear {
            Analytics.track(.screenMailboxRootViewed)
            viewModel.showSentIfPending(in: sceneID)
        }
        // The Mail tab's card, on the tab's own Mailbox once it has loaded (after Face ID when the lock is on).
        .guidanceScreen(
            .mail,
            ready: viewModel.state.showsContent,
            variants: GuidanceVariants(writesLetters: viewModel.fab != nil, sentAny: viewModel.sentSummary?.any == true),
            active: showsMenuButton
        )
    }

    private var accountId: String {
        if case let .signedIn(user) = AuthManager.shared.state { user.id } else { "" }
    }

    /// ☰ (or Back), "Mail", search, and the "…" menu.
    private var topBar: some View {
        HStack(spacing: Spacing.s1) {
            if showsMenuButton {
                NavigationMenuButton(accessibilityIdentifier: "mail.menu")
            } else {
                Button { dismiss() } label: {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("mailboxRootBack")
            }
            Text(viewModel.title)
                .font(.system(size: 30, weight: .bold))
                .tracking(-0.6)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: viewModel.openSearch) {
                Icon(.search, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Search all mail")
            .accessibilityIdentifier("mailboxRootSearch")
            moreMenu
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s1)
        // On an iPad the bar runs the window's width: ☰ in its top-left corner, search and "…" in its top-right.
        .topBarSpansWindow()
    }

    /// Stamps, vacation hold, mail tasks and Home records. No scanning and no
    /// map: mail comes from digital senders.
    private var moreMenu: some View {
        Menu {
            Button {
                viewModel.openMailTasks()
            } label: {
                Label("Mail tasks", systemImage: "checklist")
            }
            .accessibilityIdentifier("mailboxRootSettings.mailTasks")
            // Launch cut #8 (Mail extras): Mail party and the community
            // mail stream are hidden for the first launch.
            if LaunchFeatures.mailExtras {
                Button {
                    viewModel.openMailParty()
                } label: {
                    Label("Mail party", systemImage: "party.popper")
                }
                .accessibilityIdentifier("mailboxRootSettings.mailParty")
                Button {
                    viewModel.openCommunity()
                } label: {
                    Label("Community mail", systemImage: "megaphone")
                }
                .accessibilityIdentifier("mailboxRootSettings.community")
            }
            Button {
                viewModel.openRecords()
            } label: {
                Label("Home records", systemImage: "house")
            }
            .accessibilityIdentifier("mailboxRootSettings.homeRecords")
            Button {
                viewModel.openStamps()
            } label: {
                Label("Stamps", systemImage: "giftcard")
            }
            .accessibilityIdentifier("mailboxRootSettings.stamps")
            Button {
                viewModel.openVacationHold()
            } label: {
                Label("Hold my mail", systemImage: "calendar")
            }
            .accessibilityIdentifier("mailboxRootSettings.vacationHold")
            Button {
                showsShredded = true
            } label: {
                Label("Recently shredded", systemImage: "arrow.uturn.backward")
            }
            .accessibilityIdentifier("mailboxRootSettings.recentlyShredded")
        } label: {
            Icon(.moreVertical, size: 22, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .sheet(isPresented: $showsShredded) {
            RecentlyShreddedSheet(onBroughtBack: { Task { await viewModel.refresh() } }, onClose: { showsShredded = false })
        }
        .accessibilityLabel("More mail options")
        .accessibilityIdentifier("mailboxRootSettings")
    }
}

/// The mail of the selected drawer and tab, or what to say instead: the
/// closed Home box, the Counter's tags and the Vault's folders.
private struct MailboxPieceList: View {
    let viewModel: MailboxRootViewModel
    @Environment(\.mailPaneIsEmpty) private var paneIsEmpty

    var body: some View {
        if viewModel.showsSent {
            MailSentShelf(viewModel: viewModel.sent) { piece in viewModel.openSentCard(piece.id) }
                .padding(.bottom, Spacing.s4)
        } else if let home = viewModel.closedHome {
            if paneIsEmpty {
                // The prompt itself lies in the empty pane beside the list (`MailPiecePlaceholder`).
                MailHomeWaitingBanner(home: home) { viewModel.onVerifyHome?(home.homeId) }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s5)
            } else {
                MailClosedHomeDrawer(
                    home: home,
                    onVerify: { viewModel.onVerifyHome?(home.homeId) },
                    onGoToMe: { viewModel.selectDrawer(.me) }
                )
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s5)
            }
        } else {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                // On a big screen with the round's switch on these lie in the empty pane beside the list (`MailCardsPane`).
                let inPane = paneIsEmpty && viewModel.cardsLieInPane
                // The mantel (experience plan Part 7): this season's opened cards, first in your own mail.
                let mantel = inPane ? [] : viewModel.mantelCards
                if !mantel.isEmpty {
                    HolidayCardMantel(cards: mantel) { viewModel.openMail($0) }
                        .padding(.bottom, Spacing.s1)
                }
                // The welcome strip under the mantel (cards-next 4.1, only while the cards' read carries `welcome`).
                if !inPane, let welcome = viewModel.cardWelcome {
                    HolidayCardWelcomeStrip(
                        welcome: welcome,
                        stamps: viewModel.christmasCards?.stamps,
                        onWriteBack: { viewModel.writeBackFromWelcome(welcome) },
                        onSendCard: { viewModel.openChristmasCards() },
                        onDismiss: { viewModel.dismissCardWelcome() },
                        sendTitle: viewModel.christmasCards?.entryTitle ?? "Send a Christmas card"
                    )
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s2)
                }
                // Christmas cards (holiday_cards): the way in, at the top of your own mail, then the other days' cards.
                if !inPane { MailCardRows(mailbox: viewModel) }
                if viewModel.isLive, viewModel.selectedDrawer == .home, let waiting = viewModel.homesWaitingForProof.first {
                    MailHomeWaitingBanner(home: waiting) { viewModel.onVerifyHome?(waiting.homeId) }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s4)
                }
                content
                MailLocalOffersSection(viewModel: viewModel)
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            MailPieceGrid {
                ForEach(0..<(WideLayout.isBigScreen ? 6 : 3), id: \.self) { _ in
                    Shimmer(height: 150, cornerRadius: Radii.sm)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, 18)
            .accessibilityLabel("Loading your mail")
        case .empty where viewModel.isLive && viewModel.currentTab == .vault:
            // The folders and the archive still show when nothing is filed here.
            MailVaultShelf(viewModel: viewModel, filedEmpty: true, hasMore: false)
        case let .empty(content):
            EmptyState(
                icon: content.icon,
                headline: content.headline,
                subcopy: content.subcopy,
                cta: content.ctaTitle.flatMap { title in
                    content.onCTA.map { handler in
                        EmptyState.CTA(title: title) { await MainActor.run { handler() } }
                    }
                }
            )
            .padding(.top, Spacing.s8)
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("mailboxRootEmpty")
        case let .error(message):
            ErrorState(headline: "Couldn't load your mail", message: message) {
                await viewModel.refresh()
            }
            .padding(.top, Spacing.s8)
            .padding(.horizontal, Spacing.s4)
            .accessibilityIdentifier("mailboxRootError")
        case let .loaded(sections, hasMore):
            if viewModel.pieceSections.isEmpty {
                // The sample seam (previews and tests) has rows, not pieces.
                VStack(spacing: Spacing.s2) {
                    ForEach(sections.flatMap(\.rows)) { row in
                        RowView(row: row)
                    }
                }
                .padding(Spacing.s4)
            } else if viewModel.currentTab == .counter {
                MailCounterShelf(viewModel: viewModel, hasMore: hasMore)
            } else if viewModel.currentTab == .vault {
                MailVaultShelf(viewModel: viewModel, filedEmpty: false, hasMore: hasMore)
            } else {
                pieces(hasMore: hasMore)
            }
        }
    }

    private func pieces(hasMore: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            MailPieceGrid {
                ForEach(viewModel.pieceSections) { section in
                    mailDay(title: dayTitle(section.title)) {
                        ForEach(section.pieces) { piece in
                            MailPieceRow(piece: piece) { viewModel.openMail(piece.id) }
                                .onAppear {
                                    if piece.id == viewModel.pieceSections.last?.pieces.last?.id {
                                        Task { await viewModel.loadMoreIfNeeded() }
                                    }
                                }
                        }
                    }
                }
            }
            MailLoadMoreFooter(viewModel: viewModel, hasMore: hasMore)
                .padding(.top, Spacing.s4)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, 18)
    }

    private func dayTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 11, weight: .semibold))
            .tracking(0.7)
            .textCase(.uppercase)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .padding(.top, Spacing.s2)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Under a list of mail: the next page's spinner, or why it didn't come.
struct MailLoadMoreFooter: View {
    let viewModel: MailboxRootViewModel
    let hasMore: Bool

    var body: some View {
        if let error = viewModel.loadMoreError {
            VStack(spacing: Spacing.s2) {
                Text(error)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                Button("Try again") { Task { await viewModel.retryLoadMore() } }
                    .font(.system(size: 14, weight: .semibold))
                    .frame(minHeight: 44)
                    .mailWordHighlight()
                    .accessibilityIdentifier("mailboxRootLoadMoreRetry")
            }
            .frame(maxWidth: .infinity)
        } else if hasMore {
            ProgressView()
                .frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityLabel("Loading more mail")
        }
    }
}

#if DEBUG
// Previews drive the deterministic sample projection (the documented
// preview/test seam) by injecting `dataProvider` — the default init is the
// live path that fetches `GET /api/mailbox/v2/drawer/:drawer`.
#Preview("Me · Incoming") {
    NavigationStack {
        MailboxRootView(viewModel: MailboxRootViewModel(
            initialDrawer: .me,
            initialTab: .incoming,
            dataProvider: MailboxRootSampleData.sections
        ))
    }
}

#Preview("Biz · Counter") {
    NavigationStack {
        MailboxRootView(viewModel: MailboxRootViewModel(
            initialDrawer: .business,
            initialTab: .counter,
            dataProvider: MailboxRootSampleData.sections
        ))
    }
}

#Preview("Earn · empty") {
    NavigationStack {
        MailboxRootView(viewModel: MailboxRootViewModel(
            initialDrawer: .earn,
            initialTab: .incoming,
            dataProvider: MailboxRootSampleData.sections
        ))
    }
}
#endif

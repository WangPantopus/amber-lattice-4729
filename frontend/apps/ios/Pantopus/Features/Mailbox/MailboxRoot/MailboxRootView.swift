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
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The piece open beside the Mailbox on the open Duo.
    @Environment(\.openMailPieceId) private var openPieceId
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
                    // Where an iPad shows the Mailbox alone across a big window (pushed from Place, the largest text
                    // sizes), its mail keeps about a large phone's width, centered, instead of pieces the window's width.
                    .mailPadFormWidth()
                    // The open iPhone Duo with the round's switch on: no wider than an iPad's Mail column.
                    .modifier(MailDuoWidth(improved: viewModel.christmasCards?.improved == true))
                }
                // Scrolling puts the Vault search's keyboard away.
                .scrollDismissesKeyboard(.immediately)
                .refreshable { await viewModel.refresh() }
                // A new round: back to the top, where the mailbox opens and
                // today's mail lies, wherever the list was left.
                .onChange(of: viewModel.hero.roundKey) { _, key in
                    guard MailboxHero.isNew(roundKey: key, accountId: accountId) else { return }
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) {
                        proxy.scrollTo(Self.heroAnchor, anchor: .top)
                    }
                }
                // A new layout of the Mail tab (folding, turning the open Duo) draws a new Mailbox: at the piece
                // open beside it, or where the last one was.
                .modifier(MailboxPlaceKeeper(model: viewModel, openPieceId: openPieceId, proxy: proxy))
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
        // Local Offers (Wave E): an offer opens over the Mailbox; the shelf reads again when one changes.
        .navigationDestination(item: $viewModel.openOffer) { open in
            LocalOfferDetailView(
                deliveryId: open.deliveryId,
                homeId: open.homeId,
                onOpenSavedCopy: open.savedMailId.map { mailId in { viewModel.openSavedCopy(mailId) } }
            )
        }
        .navigationDestination(isPresented: $viewModel.showsEarnWallet) {
            MailEarnWalletView(seed: viewModel.earnSummary)
        }
        .sheet(item: $viewModel.offerSettingsHome) { home in
            HomeOfferSettingsSheet(homeId: home.id)
        }
        .onReceive(NotificationCenter.default.publisher(for: .localOffersChanged)) { _ in
            Task { await viewModel.reloadLocalOffers() }
        }
        // "See it in Sent" after sending: Sent, then that card.
        .onReceive(NotificationCenter.default.publisher(for: .mailboxOpenSent)) { note in
            viewModel.showSentAfterSending(note.object as? String)
        }
        // A card notice opened the card's page over the Mailbox: Back lands on Sent.
        .onReceive(NotificationCenter.default.publisher(for: .mailboxShowSent)) { _ in
            viewModel.showSentIfPending()
        }
        // A card taken back on its page: gone from Sent; the flag follows.
        .onReceive(NotificationCenter.default.publisher(for: .mailboxSentChanged)) { note in
            if let id = note.object as? String { viewModel.sent.dropPiece(id) }
            Task { await viewModel.sentChanged() }
        }
        .onAppear {
            Analytics.track(.screenMailboxRootViewed)
            viewModel.showSentIfPending()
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
        } label: {
            Icon(.moreVertical, size: 22, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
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
        } else if viewModel.isLive, viewModel.showsClosedHome, let home = viewModel.homesWaitingForProof.first {
            MailClosedHomeDrawer(
                home: home,
                onVerify: { viewModel.onVerifyHome?(home.homeId) },
                onGoToMe: { viewModel.selectDrawer(.me) }
            )
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s5)
        } else {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                // On an iPad with the round's switch on these lie in the empty pane beside the list (`MailCardsPane`).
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
                // Christmas cards (holiday_cards): the way in, at the top of your own mail.
                if !inPane, viewModel.showsChristmasCardRow, let cards = viewModel.christmasCards {
                    HolidayCardRow(cards: cards) { viewModel.openChristmasCards() }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s4)
                }
                if viewModel.isLive, viewModel.selectedDrawer == .home, let waiting = viewModel.homesWaitingForProof.first {
                    MailHomeWaitingBanner(home: waiting) { viewModel.onVerifyHome?(waiting.homeId) }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s4)
                }
                content
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s4) {
                ForEach(0..<3, id: \.self) { _ in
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
            // No household mail today, but the morning's offers are still on their shelf.
            MailLocalOffersSection(viewModel: viewModel)
                .padding(.top, Spacing.s6)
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
                // Under the household's own mail, never among it.
                if !hasMore {
                    MailLocalOffersSection(viewModel: viewModel)
                        .padding(.top, Spacing.s5)
                }
            }
        }
    }

    private func pieces(hasMore: Bool) -> some View {
        LazyVStack(alignment: .leading, spacing: Spacing.s4) {
            ForEach(viewModel.pieceSections) { section in
                Text(section.title)
                    .font(.system(size: 11, weight: .semibold))
                    .tracking(0.7)
                    .textCase(.uppercase)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.top, Spacing.s2)
                    .accessibilityAddTraits(.isHeader)
                ForEach(section.pieces) { piece in
                    MailPieceRow(piece: piece) { viewModel.openMail(piece.id) }
                        .onAppear {
                            if piece.id == viewModel.pieceSections.last?.pieces.last?.id {
                                Task { await viewModel.loadMoreIfNeeded() }
                            }
                        }
                }
            }
            MailLoadMoreFooter(viewModel: viewModel, hasMore: hasMore)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, 18)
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

/// A piece and the line under it, opening the piece.
struct MailPieceRow: View {
    let piece: MailPieceModel
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 6) {
                MailPieceView(model: piece)
                    .mailOpenOutline(id: piece.id)
                MailPieceMetaLine(meta: piece.meta)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(MailPieceButtonStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(piece.spokenWithArrival)
        .accessibilityAddTraits(.isButton)
        .mailOpenSelection(id: piece.id)
        .accessibilityIdentifier("mailPiece.\(piece.id)")
        // The letter opens out of this piece and goes back into it.
        .itemZoomSource(.mailPiece, id: piece.id)
    }
}

/// The line under a piece: when it came, opened or not, what's due.
struct MailPieceMetaLine: View {
    let meta: MailPieceMeta

    var body: some View {
        (Text(meta.parts.joined(separator: " · "))
            + Text(meta.due.map { " · \($0)" } ?? "")
            .foregroundColor(meta.dueIsSettled ? Theme.Color.success : Theme.Color.warning)
            .fontWeight(.semibold))
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appTextMuted)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Pressing a piece lifts it a little, like picking up an envelope.
struct MailPieceButtonStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.985 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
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

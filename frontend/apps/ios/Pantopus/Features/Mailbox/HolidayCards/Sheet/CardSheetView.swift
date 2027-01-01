//
//  CardSheetView.swift
//  Pantopus
//
//  "Send a card": the sheet the founder picked on December 23, 2026
//  (docs/product/card-sheet-2026-12-23), the same as pantopus.com/cards. A
//  box that understands what is typed, then real cards and a stamp for
//  every other occasion (`CardSheetPlaces`). A tap opens that card:
//  Christmas in the app's own screens, every other on its page
//  (`CardPageView`). It asks for no Face ID: nothing here is anyone's mail.
//

import SwiftUI

/// What is typed on the sheet, kept by the stack while a Duo turns or folds.
@Observable
@MainActor
final class CardSheetTyped {
    var words = ""
    /// Occasions looked for here with no card of their own yet, each counted once.
    @ObservationIgnored var told: Set<String> = []
}

struct CardSheetView: View {
    @Bindable var typed: CardSheetTyped
    let onOpen: @MainActor (CardSheetList.Kind, CardGoing) -> Void
    /// "Cards you made here".
    let onMade: @MainActor () -> Void
    let onBack: @MainActor () -> Void

    @State private var doors = HolidayCardDoors.shared
    @State private var today = CardSheetDay.today()
    @State private var width: CGFloat = 0
    /// It was asked for again and still isn't here.
    @State private var failed = false
    @FocusState private var typing: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let longestSearch = 80
    /// From this width there is room for more side by side, and this is the most the sheet takes.
    static let wide: CGFloat = 600
    static let widest: CGFloat = 1000

    var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            if let search = doors.sheet {
                page(search)
            } else if failed {
                ErrorState(headline: "Couldn’t get the cards", message: "Check your connection and try again.") { await load() }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(HolidayCardDesk.background(scheme).ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        // Full screen, like the card flow it leads to, and as wide as an iPad's window lets it be.
        .hidesTabBar()
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .task { await load() }
        .onChange(of: phase) { if phase == .active { today = CardSheetDay.today() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cardSheet")
    }

    private func load() async {
        failed = false
        if case let .signedIn(user) = AuthManager.shared.state {
            await doors.refresh(account: user.id, force: doors.sheet == nil)
        }
        failed = doors.sheet == nil
        if let sheet = doors.sheet?.sheet {
            let real = sheet.comingUp(today: today) + [sheet.birthday].compactMap(\.self)
            HolidayCardPicture.loadAhead(real.compactMap(\.picture?.design), thumb: true)
            loadStampsAhead(sheet.kinds)
        }
    }

    private var header: some View {
        HStack(spacing: Spacing.s1) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 24, color: HolidayCardDesk.text(scheme))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("cardSheetBack")
            Text("Send a card")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(HolidayCardDesk.text(scheme))
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
        }
        .padding(.horizontal, Spacing.s1)
        .padding(.top, Spacing.s2)
        .topBarSpansWindow()
    }

    // MARK: The page

    private func page(_ search: CardSheetSearch) -> some View {
        let sheet = search.sheet
        let found = search.find(typed.words, today: today)
        return ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                // Half folded like a book, the Duo's crease runs down the middle: what is in the middle keeps to one side.
                box(sheet, found)
                    .frame(maxWidth: 560)
                    .frame(maxWidth: .infinity)
                    .besideFold()
                if let found {
                    CardSheetAnswers(found: found, sheet: sheet, today: today, columns: columns(typed: true), onOpen: open)
                        .frame(maxWidth: 560)
                        .frame(maxWidth: .infinity)
                        .besideFold()
                } else {
                    CardSheetPlaces(sheet: sheet, today: today, width: width, columns: columns(typed: false), onOpen: open)
                }
                Text("The stamps are drawn with AI.")
                    .scaledFont(12.5)
                    .foregroundStyle(HolidayCardDesk.muted(scheme))
                    .frame(maxWidth: .infinity)
                    .besideFold()
                if doors.cardsMade > 0 { made.frame(maxWidth: 560).frame(maxWidth: .infinity).besideFold() }
            }
            .frame(maxWidth: Self.widest)
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s1)
            .padding(.bottom, Spacing.s8)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.immediately)
        .task(id: missing(found)) { await tell(missing(found)) }
        // What the box found, for someone who can't see it change.
        .onChange(of: said(found, sheet)) { _, words in
            if !words.isEmpty { AccessibilityNotification.Announcement(words).post() }
        }
    }

    /// The box that understands whatever is typed. The search key opens the first answer.
    private func box(_ sheet: CardSheetList, _ found: CardSheetSearch.Found?) -> some View {
        HStack(spacing: 10) {
            Icon(.search, size: 20, color: MailPaper.cardTextMuted)
                .allowsHitTesting(false)
            TextField("", text: $typed.words, prompt: Text("Birthday, Mom, get well…").foregroundStyle(MailPaper.cardTextMuted))
                .scaledFont(16)
                .foregroundStyle(MailPaper.cardText)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
                .focused($typing)
                .onSubmit {
                    if let found, let (kind, going) = CardSheetAnswers.first(found, in: sheet) { open(kind, going) }
                }
                .onChange(of: typed.words) { _, text in
                    if text.count > Self.longestSearch { typed.words = String(text.prefix(Self.longestSearch)) }
                }
                .accessibilityLabel("What’s it for?")
                .accessibilityIdentifier("sheetFind")
            if !typed.words.isEmpty {
                Button {
                    typed.words = ""
                    typing = true
                } label: {
                    Icon(.x, size: 18, color: MailPaper.cardTextMuted)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear")
                .accessibilityIdentifier("sheetClear")
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, typed.words.isEmpty ? 14 : 2)
        .frame(minHeight: 48)
        .typesInFieldOnTap($typing)
        .background(MailPaper.cardField, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(typing ? MailPaper.wax : MailPaper.cardFieldEdge, lineWidth: 1)
        )
    }

    /// The way back to the cards made on this phone: only this phone has their links.
    private var made: some View {
        Button(action: onMade) {
            HStack(spacing: Spacing.s3) {
                Text("Cards you made here")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(MailPaper.cardText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text("\(doors.cardsMade)")
                    .scaledFont(15)
                    .foregroundStyle(MailPaper.cardTextSoft)
                Icon(.chevronRight, size: 18, color: MailPaper.cardFooter)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .cardSheetPaper()
        }
        .buttonStyle(MailPieceButtonStyle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("sheetMade")
    }

    // MARK: What is missing

    /// Which of the server's occasions a search ended on that has no card of its own yet, or "other". Never the words.
    private func missing(_ found: CardSheetSearch.Found?) -> String? {
        guard let found, found.ownFirst, let own = found.own, !own.name.isEmpty else { return nil }
        return own.kind ?? "other"
    }

    /// Counted once they have stopped typing, without saying who looked: the admin page shows what to draw next.
    private func tell(_ kind: String?) async {
        guard let kind, !typed.told.contains(kind) else { return }
        try? await Task.sleep(for: .seconds(1.5))
        guard !Task.isCancelled else { return }
        typed.told.insert(kind)
        _ = try? await APIClient.shared.request(HolidayCardEndpoints.wanted(kind))
    }

    // MARK: Rules

    /// Four across on any phone, fewer with large type, more where there is room.
    private func columns(typed: Bool) -> Int {
        if typeSize.isAccessibilitySize { return 2 }
        if width >= Self.wide { return typed ? 4 : 8 }
        return typeSize >= .xxLarge ? 3 : 4
    }

    private func open(_ kind: CardSheetList.Kind, _ going: CardGoing = CardGoing()) {
        typing = false
        onOpen(kind, going)
    }

    /// "Birthday, and 2 more".
    private func said(_ found: CardSheetSearch.Found?, _ sheet: CardSheetList) -> String {
        guard let found else { return "" }
        guard let best = CardSheetAnswers.best(found) else {
            guard let own = found.own else { return "" }
            return own.name.isEmpty ? sheet.ownWords?.name ?? "" : own.name
        }
        return found.kinds.count > 1 ? "\(best.name), and \(found.kinds.count - 1) more" : best.name
    }
}

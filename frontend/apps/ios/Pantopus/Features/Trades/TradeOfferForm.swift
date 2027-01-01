//
//  TradeOfferForm.swift
//  Pantopus
//
//  "A trade" in the offer sheet: what do you give, with any money and a note, and the one button under it.
//

import SwiftUI

/// Money or a trade, where an item is open to both.
enum TradeWay: String, CaseIterable {
    case money, trade

    var label: String {
        self == .money ? "Money" : "A trade"
    }
}

/// When the sheet spans a fold, put the price on one side and the note on the other.
/// At accessibility sizes the whole form stays on one side, including its buttons.
struct MoneyOfferColumn: ViewModifier {
    let maxWidth: CGFloat
    @Binding var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        let width = hinge.map { typeSize.isAccessibilitySize ? $0.minX : CGFloat.infinity }
        content
            .frame(maxWidth: width ?? maxWidth)
            .frame(minWidth: 0, maxWidth: .infinity, alignment: hinge == nil ? .center : .leading)
            .readsPlaceHinge($hinge)
    }
}

struct MoneyOfferFields<Price: View, Note: View>: View {
    let hinge: PlaceHinge?
    let spacing: CGFloat
    @ViewBuilder var price: Price
    @ViewBuilder var note: Note

    var body: some View {
        if hinge != nil {
            MailSheetColumns {
                VStack(alignment: .leading, spacing: spacing) { price }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: spacing) { note }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, spacing)
                    .placeColumn(.trailing, order: 1, trimsTop: spacing)
            }
            .modifier(PlaceSectionsReadTogether())
        } else {
            VStack(alignment: .leading, spacing: spacing) {
                price
                note
            }
        }
    }
}

struct TradeWaySwitch: View {
    @Binding var way: TradeWay

    var body: some View {
        Picker("What you offer", selection: $way) {
            ForEach(TradeWay.allCases, id: \.self) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("trade.way")
    }
}

/// The form under the sheet's own bar, with "Send trade offer" pinned below it.
struct TradeOfferForm<Switcher: View>: View {
    @Bindable var model: TradeOfferModel
    let onSent: @MainActor (String) -> Void
    @ViewBuilder var switcher: Switcher
    @State private var isListing = false
    @FocusState private var editingMoney: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ScrollViewReader { proxy in
                fields
                    // When a mistake adds a line above Send, keep the number in sight to correct it.
                    .onChange(of: editingMoney && !model.isMoneyRight) { _, correcting in
                        if correcting { proxy.scrollTo("trade.money", anchor: .center) }
                    }
                    .onChange(of: typeSize) { _, _ in
                        if editingMoney { proxy.scrollTo("trade.money", anchor: .center) }
                    }
            }
            if model.mine?.isEmpty == false { footer }
        }
        .background(Theme.Color.appBg)
        .task { if model.mine == nil { await model.read() } }
        // Read again however the form is closed: its last page has an X beside "View".
        .fullScreenCover(isPresented: $isListing, onDismiss: readAgain) {
            ListingComposeWizardView { _ in isListing = false }
                .sheetLeavesScreenColumn()
        }
    }

    private var fields: some View {
        ScrollView {
            // Two columns where they fit, one each side of the Duo's fold: what is given, then any money and the note.
            // A sheet's own columns: the open Duo's sheet is too narrow for a page's (`WideColumns`).
            MailSheetColumns {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    wanted
                    switcher
                    if let wish = model.target.tradePreferences, !wish.isEmpty {
                        line("\(model.firstCapital) would like: \(wish)")
                    }
                    content
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .placeColumn(.leading, order: 0)
                if model.mine?.isEmpty == false {
                    extras
                        .padding(.top, Spacing.s3)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
                }
            }
            .modifier(PlaceSectionsReadTogether())
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s6)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func readAgain() {
        Task { await model.read() }
    }

    private var wanted: some View {
        HStack(spacing: Spacing.s3) {
            TradePicture(url: model.target.mediaUrls?.first)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(model.title)
                    .scaledFont(16, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let price = model.target.price, price > 0 {
                    line("\(model.firstCapital) asks \(TradeWords.cash(price))")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .dealBox()
    }

    @ViewBuilder private var content: some View {
        if model.isUnread {
            VStack(spacing: Spacing.s3) {
                line("We couldn\u{2019}t load your things.")
                GhostButton(title: "Try again") { await model.read() }
            }
            .frame(maxWidth: .infinity)
        } else if let mine = model.mine {
            if mine.isEmpty { nothing } else { picking(mine) }
        } else {
            DealSkeleton(rows: 3)
        }
    }

    private var nothing: some View {
        EmptyState(
            icon: .package,
            headline: "You have nothing on sale yet",
            subcopy: "You can trade things that are on sale under your own name. List something first, then come back here.",
            cta: .init(title: "List something") { isListing = true }
        )
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("trade.nothing")
    }

    @ViewBuilder
    private func picking(_ mine: [ListingDTO]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            heading("What do you give?")
            line("One thing or more, from your own things on sale.")
        }
        if mine.count > 6 {
            TextField("Search your things", text: $model.search)
                .textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("trade.search")
        }
        if model.shown.isEmpty { line("Nothing of yours has those words.") }
        ForEach(model.shown, id: \.id) { item in row(item) }
    }

    /// Any money and a note, under what is given or beside it.
    private var extras: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            moneyAndNote
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var moneyAndNote: some View {
        heading("Add money, if you like")
        money
        line("You hand it to \(model.first) yourself when you meet. It doesn\u{2019}t go through Pantopus.")
        heading("Note to \(model.first), if you like")
        TextField("", text: $model.note, axis: .vertical)
            .lineLimit(2...5)
            .textFieldStyle(.roundedBorder)
            .accessibilityLabel("Note to \(model.first)")
            .accessibilityIdentifier("trade.note")
            .onChange(of: model.note) { _, words in if words.count > 500 { model.note = String(words.prefix(500)) } }
        line("What you offer stays on sale until \(model.first) says yes. Until then you can take your offer back.")
    }

    /// Dollars, with the sign beside what is typed. Keep invalid input visible until corrected.
    private var money: some View {
        HStack(spacing: Spacing.s2) {
            Text("$")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            TextField("", text: $model.money)
                .focused($editingMoney)
                .keyboardType(.decimalPad)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityLabel("Add money, in dollars")
                .accessibilityIdentifier("trade.money")
        }
        .padding(Spacing.s3)
        .typesInFieldOnTap($editingMoney)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .frame(maxWidth: 160, alignment: .leading)
        .id("trade.money")
    }

    private func row(_ item: ListingDTO) -> some View {
        let isPicked = model.picked.contains(item.id)
        let picture = TradePicture(url: item.mediaUrls?.first)
        let words = VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(item.title ?? "Item")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            line(onSale(item))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        let mark = Icon(isPicked ? .checkCircle : .circle, size: 24, color: isPicked ? Theme.Color.primary600 : Theme.Color.appTextMuted)
        return Button { model.toggle(item.id) } label: {
            Group {
                if typeSize.isAccessibilitySize {
                    // As drawn for the largest text: the picture and the mark, then the words under them.
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        HStack(alignment: .top) {
                            picture
                            Spacer(minLength: Spacing.s2)
                            mark
                        }
                        words
                    }
                } else {
                    HStack(spacing: Spacing.s3) {
                        picture
                        words
                        mark
                    }
                }
            }
            .dealBox(isChosen: isPicked)
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
        .accessibilityIdentifier("trade.pick")
    }

    private func onSale(_ item: ListingDTO) -> String {
        if item.isFree == true { return "On sale for free" }
        guard let price = item.price, price > 0 else { return "On sale" }
        return "On sale for \(TradeWords.cash(price))"
    }

    private var footer: some View {
        // It says why the button rests; on a big screen it also says what is offered, beside the button where there is room.
        let says = model.chosen.isEmpty || !model.isMoneyRight || WideLayout.isBigScreen
        return MailSheetColumns {
            if says {
                line(model.summary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .placeColumn(.leading, order: 0)
            }
            sending
                .padding(.top, says ? Spacing.s2 : 0)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s2)
        }
        .modifier(PlaceSectionsReadTogether())
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
    }

    private var sending: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let refusal = model.refusal {
                Text(refusal)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("trade.refusal")
            }
            DecisionButton(
                act: Decision.Act(
                    id: "trade.send", title: "Send trade offer", style: .filled, isBusy: model.isSending, isEnabled: model.canSend
                )
            ) { if model.canSend { Task { await send() } } }
                .disabled(!model.canSend)
                .accessibilityIdentifier("trade.send")
        }
    }

    private func send() async {
        Keyboard.close()
        if await model.send() { onSent("Sent. Your trade offer is with \(model.first).") }
    }

    private func heading(_ words: String) -> some View {
        Text(words)
            .scaledFont(16, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    private func line(_ words: String) -> some View {
        Text(words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// A sheet of its own, for who already has an offer of money and would rather trade.
struct TradeOfferSheet: View {
    @State private var model: TradeOfferModel
    let onSent: @MainActor (String) -> Void
    let onClose: @MainActor () -> Void

    init(target: ListingDTO, onSent: @escaping @MainActor (String) -> Void, onClose: @escaping @MainActor () -> Void) {
        _model = State(initialValue: TradeOfferModel(target: target))
        self.onSent = onSent
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Make an offer", isBusy: model.isSending, onClose: close)
            TradeOfferForm(model: model, onSent: onSent) { EmptyView() }
        }
        .background(Theme.Color.appBg)
        .keepsTypedWords(model.isTouched, isBusy: model.isSending)
        .closesOnEscape(enabled: !model.isTouched && !model.isSending, perform: close)
        .cardIdealHeight(760)
        // Page-wide on an iPad, for the two columns; a phone and the Duo keep the tall sheet.
        .presentationSizingPageFittedOnIPad([.large])
        .accessibilityIdentifier("trade.offerSheet")
    }

    private func close() {
        guard !model.isSending else { return }
        Keyboard.close()
        onClose()
    }
}

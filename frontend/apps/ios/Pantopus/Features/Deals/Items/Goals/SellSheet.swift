//
//  SellSheet.swift
//  Pantopus
//
//  "Sell with Pantopus" (`docs/product/deal-agent/17-review-screens.html`, 78B): one of three levels, a few rules, and what Pantopus
//  may do for a seller, read in whole before it is allowed. What is left after the fee stands right where the minimum is typed.
//

import SwiftUI

struct SellSheet: View {
    @State private var model: SellModel
    @State private var seesRunning = false
    /// On a listing that is up: it is on.
    private let onOn: (String) -> Void
    /// On the form: kept until the listing is posted.
    private let onChosen: (Selling) -> Void
    private let onClose: () -> Void

    init(
        model: SellModel,
        onOn: @escaping (String) -> Void = { _ in },
        onChosen: @escaping (Selling) -> Void = { _ in },
        onClose: @escaping () -> Void
    ) {
        _model = State(initialValue: model)
        self.onOn = onOn
        self.onChosen = onChosen
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Sell with Pantopus", isBusy: model.reader.isSaving, onClose: onClose)
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton(rows: 6)
                    case let .unread(words): DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s10)
                    case let .full(words): DealUnread(words: words, isFull: true) { await model.read() }.padding(.top, Spacing.s10)
                    case .ready: form
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.reader.refusal)
            .bringsProblemIntoSight(model.stoppedAt)
            .bringsSumsIntoSight()
        }
        .background(Theme.Color.appBg)
        .task { await model.read() }
        .task(id: model.stage == .ready ? model.terms : nil) {
            if model.stage == .ready { await model.reader.readBack(model.terms) }
        }
        .keepsTypedWords(model.isTouched, isBusy: model.reader.isSaving)
        .closesOnEscape(enabled: !model.isTouched && !model.reader.isSaving, perform: onClose)
        .cardIdealHeight(820)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sell")
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let changed = model.changedElsewhere {
                DealCard(title: changed, tone: .warning, identifier: "sell.changed").id(DealProblemPlace.changedElsewhere)
            }
            HStack(spacing: Spacing.s3) {
                if let url = model.photoUrl { ItemPicture(card: nil, url: url, size: 56) }
                DealGoal(title: model.title.isEmpty ? "Your item" : model.title, line: model.askingLine, identifier: "sell.goal")
            }
            if let photos = model.photos {
                DealCard(title: "From your photos", line: "\(photos). Check the details before posting.", identifier: "sell.photos")
            }
            if model.levels.count > 1 {
                DealLevels(choices: model.levels, chosen: model.level, identifier: "sell") { level in
                    Keyboard.close()
                    withAnimation(.easeInOut(duration: 0.2)) { model.level = level }
                }
            }
            SellRules(model: model)
            DealAdjust(
                line: model.reader.seen?.adjustLine,
                isFresh: model.reader.isRead(model.terms),
                isOpen: $model.isAdjusting,
                identifier: "sell"
            ) { SellPreferences(model: model) }
            SellLearning(model: model) { permission }
            buttons
        }
        .onChange(of: model.reader.isRead(model.terms)) { _, isRead in if isRead { model.wasRead() } }
    }

    @ViewBuilder private var permission: some View {
        if let seen = model.reader.seen {
            // "Handle everything" without its amount allows something else than what it says.
            DealAllows(
                words: DealPermission(seen),
                isFresh: model.reader.isRead(model.terms) && !(model.saysYes && model.terms.auto == nil),
                identifier: "sell"
            )
        }
        if let starts { DealNote(text: starts).accessibilityIdentifier("sell.starts") }
        ForEach(model.otherProblems, id: \.self) { DealCard(title: $0, tone: .warning, identifier: "sell.problem") }
        if let words = model.reader.refusal {
            VStack(spacing: Spacing.s2) {
                DealCard(title: words, tone: .warning, identifier: "sell.refusal")
                if model.reader.isFull {
                    DealQuietButton(act: DealAct(title: DealWords.seeRunning, identifier: "sell.running") { seesRunning = true })
                        .showsWhatRuns($seesRunning) { await model.reader.readBack(model.terms) }
                } else if !model.reader.isRead(model.terms) {
                    DealQuietButton(act: DealAct(title: DealWords.tryAgain, identifier: "sell.readAgain") {
                        Task { await model.reader.readBack(model.terms) }
                    })
                }
            }
            .id(RefusalInSight.place)
        }
    }

    /// Only where it doesn't start with this tap.
    private var starts: String? {
        model.isDraft ? "I\u{2019}ll start when you post the listing." : nil
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: "Use these instructions",
                isEnabled: NetworkMonitor.shared.isOnline && model.reader.isRead(model.terms),
                isBusy: model.reader.isSaving,
                identifier: "sell.use",
                run: use
            ),
            quiet: DealAct(title: model.isChange ? "Leave it as it is" : "Not now", identifier: "sell.notNow", run: onClose),
            why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline,
            isInline: true
        )
    }

    private func use() {
        Keyboard.close()
        if model.isDraft {
            if let chosen = model.chosen() { onChosen(chosen) }
            return
        }
        Task {
            guard await model.save() else { return }
            onOn("On. \(model.reader.seen?.endsLine ?? "")".trimmingCharacters(in: .whitespaces))
        }
    }
}

/// "Your rules": the least after fees with what it means as a price, from which offer to say yes, by when it is gone, and what
/// counts most.
private struct SellRules: View {
    @Bindable var model: SellModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Your rules")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                SellAmount(
                    model: model, label: "Minimum after fees", text: $model.minimum, hint: least, isFresh: isFresh, field: "min_net_cents"
                )
                if model.level == .handle {
                    PlaceRowDivider()
                    SellAmount(
                        model: model,
                        label: "Accept from",
                        text: $model.yesFrom,
                        hint: [model.sum(\.from), "For the item. Once, and only once."].compactMap(\.self).joined(separator: ". "),
                        isFresh: isFresh,
                        field: "auto"
                    )
                }
                // Nothing suggests one, so it is asked here.
                if model.level == .negotiate, model.targetPlace == .rules {
                    PlaceRowDivider()
                    SellFirstOffer(model: model)
                }
                PlaceRowDivider()
                SellTime(
                    model: model,
                    row: .by,
                    label: "Collect by",
                    empty: "No day in particular",
                    usual: 5,
                    date: Binding(
                        get: { DealTimes.date(model.terms.by) },
                        set: { model.terms.by = $0.map(DealTimes.iso) }
                    )
                )
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("What matters most")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                DealSegments(
                    choices: ["fast", "balanced", "top"],
                    chosen: $model.terms.strategy,
                    identifier: "sell.strategy",
                    about: "What matters most"
                ) { ["fast": "Sell fast", "balanced": "Balanced"][$0] ?? "Top price" }
                if let line = model.reader.seen?.strategies?.first(where: { $0.id == model.terms.strategy })?.line {
                    Text(line)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .dealBox()
            if let words = DealTimes.note(zone: model.zone.identifier, place: "the item") { DealNote(text: words) }
        }
    }

    private var isFresh: Bool {
        model.reader.isRead(model.terms)
    }

    /// The server's sum for this seller and this sale, right under what it is about.
    private var least: String {
        if let line = model.sum(\.least) { return "\(line) It stays private." }
        guard let net = model.terms.minNetCents, let price = model.reader.seen?.grossCents else { return "Your minimum stays private." }
        return "At least \(DealMoney.text(cents: price)), so that you receive \(DealMoney.text(cents: net)). It stays private."
    }
}

/// Under "Adjust negotiation preferences": who loads, until when to compare, and the offers of "Negotiate for me".
private struct SellPreferences: View {
    @Bindable var model: SellModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if model.asksLoading { loading }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                SellTime(
                    model: model,
                    row: .until,
                    label: "Compare until",
                    empty: "",
                    usual: 7,
                    date: Binding(get: { model.until }, set: { model.terms.until = $0.map(DealTimes.iso) })
                )
                if model.level == .handle || model.targetPlace == .adjust {
                    PlaceRowDivider()
                    SellFirstOffer(model: model)
                }
                if model.level == .negotiate || model.level == .handle && model.terms.targetCents != nil {
                    PlaceRowDivider()
                    SellAmount(
                        model: model,
                        label: "Last offer",
                        text: $model.last,
                        hint: model.sum(\.last) ?? "My second and last one. It can stay empty.",
                        isFresh: model.reader.isRead(model.terms),
                        field: "last_cents"
                    )
                }
            }
        }
    }

    private var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Loading")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            DealSegments(
                choices: ["buyer", "seller", ""],
                chosen: Binding(get: { model.terms.loading ?? "" }, set: { model.terms.loading = $0.isEmpty ? nil : $0 }),
                identifier: "sell.loading",
                about: "Loading"
            ) { ["buyer": "Buyer handles it", "seller": "I help"][$0] ?? "Leave open" }
        }
        .dealBox()
    }
}

/// The first offer, and where it comes from while it stands as it was suggested.
private struct SellFirstOffer: View {
    @Bindable var model: SellModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SellAmount(
                model: model,
                label: "First offer",
                text: $model.target,
                hint: model.sum(\.target) ?? hint,
                isFresh: model.reader.isRead(model.terms),
                field: "target_cents"
            )
            if model.isTargetSuggested, let suggested = model.suggestedTarget { DealSuggested(suggestion: suggested) }
        }
    }

    private var hint: String? {
        if model.level == .handle { return "It can stay empty. With one I also negotiate." }
        return model.isTargetSuggested ? nil : "What I come down to first, for the item."
    }
}

/// An amount on its row, with what it means under it.
private struct SellAmount: View {
    let model: SellModel
    let label: String
    @Binding var text: String
    var hint: String?
    /// What stands under it is the server's, about what is typed now.
    var isFresh = true
    let field: String

    /// One that has to be said shows an amount to type, one that may stay empty "None".
    private var placeholder: String {
        field == "auto" || field == "target_cents" && model.level == .negotiate ? "$0" : "None"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(label: label, placeholder: placeholder, text: $text, problem: model.problem(field), identifier: "sell.\(field)")
            if let hint {
                FindItemHint(words: hint)
                    .opacity(isFresh ? 1 : 0.45)
                    .isSum(hint, id: "sell.sum.\(field)")
            }
        }
        .id("sell.at.\(field)")
    }
}

/// A day and an hour behind its row, on the clock where the item is.
private struct SellTime: View {
    let model: SellModel
    let row: SellModel.Row
    let label: String
    let empty: String
    /// So many days from now, where nothing was said.
    let usual: Int
    @Binding var date: Date?

    private var field: String {
        row == .by ? "by" : "until"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: label,
                value: date.map { DealTimes.moment($0, zone: model.zone) } ?? empty,
                problem: model.problem(field),
                opens: true,
                isOpen: model.open == row,
                identifier: "sell.\(field)"
            ) {
                Keyboard.close()
                withAnimation(.easeInOut(duration: 0.2)) {
                    // A time that is opened is one they want.
                    if model.open != row, date == nil { date = evening }
                    model.open = model.open == row ? nil : row
                }
            }
            if model.open == row {
                HStack(spacing: Spacing.s3) {
                    clock
                    if row == .by {
                        Button { date = nil } label: {
                            Text("Leave it out")
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("sell.by.clear")
                    }
                }
            }
        }
        .id("sell.at.\(field)")
    }

    private var clock: some View {
        let shown = date ?? evening
        let first = min(Date(), shown)
        return DatePicker(
            label,
            selection: Binding(get: { shown }, set: { date = $0 }),
            in: first...max(first.addingTimeInterval(60 * 24 * 3600), shown),
            displayedComponents: [.date, .hourAndMinute]
        )
        .datePickerStyle(.compact)
        .environment(\.timeZone, model.zone)
        .environment(\.calendar, DealTimes.calendar(model.zone))
        .labelsHidden()
        .tint(Theme.Color.primary600)
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier("sell.\(field).date")
    }

    private var evening: Date {
        let calendar = DealTimes.calendar(model.zone)
        let day = calendar.date(byAdding: .day, value: usual, to: Date()) ?? Date()
        return calendar.date(bySettingHour: 18, minute: 0, second: 0, of: day) ?? day
    }
}

/// On the seller's own listing and in its list of offers: the way in, or what runs now.
struct SellCard: View {
    /// Nil where nothing was set up, or it is over.
    let deal: ItemInbox.Instructions?
    /// Chosen before it was posted, and not on yet.
    var isKept = false
    /// A private match has its minimum already.
    var hasMinimum = false
    let onOpenDeal: (String) -> Void
    let onSell: () -> Void

    private var line: String {
        if isKept { return "Your listing is posted. Look at your instructions once more." }
        return hasMinimum ? "Let me compare the offers. You accept." : "Set a private minimum and let me compare offers. You accept."
    }

    var body: some View {
        if let deal, deal.state != "over" {
            DealCard(
                title: deal.state == "on" ? "Pantopus handles your offers" : "Paused: Pantopus handles your offers",
                line: "See what it does, change it or stop it.",
                tone: .info,
                opens: true,
                identifier: "sell.running"
            ) { onOpenDeal(deal.id) }
        } else {
            DealCard(
                title: "Sell with Pantopus",
                line: line,
                tone: .info,
                opens: true,
                identifier: "sell.card",
                action: onSell
            )
        }
    }
}

/// Opens "Sell with Pantopus" and the page of what runs, over a listing or its offers.
struct SellsItem: ViewModifier {
    @Binding var selling: SellModel?
    @Binding var deal: String?
    /// It was set up or changed, with what came of it; or its page closed.
    let onChanged: (String?) -> Void

    func body(content: Content) -> some View {
        content
            .sheet(item: $selling) { model in
                SellSheet(
                    model: model,
                    onOn: { words in
                        selling = nil
                        SellingHandover.forget()
                        onChanged(words)
                    },
                    onClose: { selling = nil }
                )
            }
            .navigationDestination(item: $deal) { id in
                DealPageView(id: id) { deal = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(id)
            }
            .onChange(of: deal) { _, now in if now == nil { onChanged(nil) } }
    }
}

//
//  SellSheet.swift
//  Pantopus
//
//  "Sell with Pantopus" (`docs/product/deal-agent/design-revision-2.html`, 04A, and `12-eight-screens.html`, 35): what Pantopus may do
//  for a seller, read in whole before it is allowed. That the minimum stays private stands right where it is typed.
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
            DealHeading(text: model.title.isEmpty ? "Your item" : model.title)
            if let photos = model.photos {
                DealCard(title: "From your photos", line: "\(photos). Check the details before posting.", identifier: "sell.photos")
            }
            let everyone = (model.reader.seen?.summary ?? []).filter { ["Who can see it", "Asking price"].contains($0.label) }
            if !everyone.isEmpty { DealRowGroup(rows: everyone, identifier: "sell.public") }
            SellFields(model: model)
            if model.levels.count > 1 {
                DealHeading(text: "What can I do for you?")
                DealLevels(choices: model.levels, chosen: model.level, identifier: "sell") { level in
                    Keyboard.close()
                    withAnimation(.easeInOut(duration: 0.2)) { model.level = level }
                }
            }
            if model.level == .negotiate { SellNegotiate(model: model) }
            if let automatic = model.automatic { SellAutomatic(model: model, automatic: automatic) }
            permission
            buttons
        }
    }

    @ViewBuilder private var permission: some View {
        if let seen = model.reader.seen {
            DealPermissionLists(words: DealPermission(seen), others: "What buyers see")
                .opacity(model.reader.isRead(model.terms) ? 1 : 0.45)
            DealCard(
                title: seen.terms.auto == nil ? "You accept." : "I accept only what you allowed.",
                line: "\(starts)\(seen.endsLine.map { " \($0)" } ?? "")",
                tone: .info,
                identifier: "sell.lastWord"
            )
        }
        DealNote(text: DealWords.promise)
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

    private var starts: String {
        if model.isDraft { return "I\u{2019}ll start when you post the listing." }
        return model.isChange ? "I\u{2019}ll use the new instructions from now on." : "I\u{2019}ll start now."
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

/// The least after fees, by when it is gone, who loads, until when to compare, and what counts most.
private struct SellFields: View {
    @Bindable var model: SellModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                VStack(alignment: .leading, spacing: 0) {
                    DealAmountRow(
                        label: "Minimum after fees",
                        placeholder: "None",
                        text: $model.minimum,
                        problem: model.problem("min_net_cents"),
                        identifier: "sell.minimum"
                    )
                    FindItemHint(words: isPrivate)
                }
                .id("sell.at.min_net_cents")
                PlaceRowDivider()
                by
                PlaceRowDivider()
                until
            }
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
            VStack(alignment: .leading, spacing: Spacing.s2) {
                DealOverline(text: "Selling strategy")
                DealSegments(
                    choices: ["fast", "balanced", "top"],
                    chosen: $model.terms.strategy,
                    identifier: "sell.strategy",
                    about: "Selling strategy"
                ) { ["fast": "Sell fast", "balanced": "Balanced"][$0] ?? "Top price" }
                if let line = model.reader.seen?.strategies?.first(where: { $0.id == model.terms.strategy })?.line { DealNote(text: line) }
            }
            if let words = DealTimes.note(zone: model.zone.identifier, place: "the item") { DealNote(text: words) }
        }
    }

    /// Right where it is typed; and what it means as a price, by the seller's real fee.
    private var isPrivate: String {
        let price = model.terms.minNetCents == nil ? nil : model.reader.seen?.grossCents
        let means = price.map { " It means \(DealMoney.text(cents: $0)) or more for the item, paid by card." }
        return "Your minimum stays private.\(means ?? "")"
    }

    private var by: some View {
        let date = DealTimes.date(model.terms.by)
        return VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Collect by",
                value: date.map { DealTimes.moment($0, zone: model.zone) } ?? "No day in particular",
                problem: model.problem("by"),
                opens: true,
                isOpen: model.open == .by,
                identifier: "sell.by"
            ) {
                if model.open != .by, date == nil { model.terms.by = DealTimes.iso(evening(5)) }
                toggle(.by)
            }
            if model.open == .by {
                HStack(spacing: Spacing.s3) {
                    clock("Collect by", date: date ?? evening(5), identifier: "sell.by.date") { model.terms.by = DealTimes.iso($0) }
                    Button { model.terms.by = nil } label: {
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
        .id("sell.at.by")
    }

    private var until: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Compare until",
                value: model.until.map { DealTimes.moment($0, zone: model.zone) } ?? "",
                problem: model.problem("until"),
                opens: true,
                isOpen: model.open == .until,
                identifier: "sell.until"
            ) { toggle(.until) }
            if model.open == .until {
                clock("Compare until", date: model.until ?? evening(7), identifier: "sell.until.date") {
                    model.terms.until = DealTimes.iso($0)
                }
            }
        }
        .id("sell.at.until")
    }

    private func clock(_ label: String, date: Date, identifier: String, onPick: @escaping (Date) -> Void) -> some View {
        let first = min(Date(), date)
        return DatePicker(
            label,
            selection: Binding(get: { date }, set: { onPick($0) }),
            in: first...max(first.addingTimeInterval(60 * 24 * 3600), date),
            displayedComponents: [.date, .hourAndMinute]
        )
        .datePickerStyle(.compact)
        .environment(\.timeZone, model.zone)
        .environment(\.calendar, DealTimes.calendar(model.zone))
        .labelsHidden()
        .tint(Theme.Color.primary600)
        .padding(.bottom, Spacing.s3)
        .accessibilityIdentifier(identifier)
    }

    private func evening(_ days: Int) -> Date {
        let calendar = DealTimes.calendar(model.zone)
        let day = calendar.date(byAdding: .day, value: days, to: Date()) ?? Date()
        return calendar.date(bySettingHour: 18, minute: 0, second: 0, of: day) ?? day
    }

    private func toggle(_ row: SellModel.Row) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) { model.open = model.open == row ? nil : row }
    }
}

/// "Negotiate for me": what to come down to first, and last.
private struct SellNegotiate: View {
    @Bindable var model: SellModel

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 0) {
                DealAmountRow(
                    label: "Come down to first",
                    placeholder: "$0",
                    text: $model.target,
                    problem: model.problem("target_cents"),
                    identifier: "sell.target"
                )
                FindItemHint(words: "My first offer to a buyer, for the item.")
            }
            .id("sell.at.target_cents")
            PlaceRowDivider()
            VStack(alignment: .leading, spacing: 0) {
                DealAmountRow(
                    label: "Last offer",
                    placeholder: "None",
                    text: $model.last,
                    problem: model.problem("last_cents"),
                    identifier: "sell.last"
                )
                FindItemHint(words: "My second and last one. It can stay empty.")
            }
            .id("sell.at.last_cents")
        }
    }
}

/// "Say yes for me": one automatic yes, off until the seller turns it on. The buyer always pays by hand.
private struct SellAutomatic: View {
    @Bindable var model: SellModel
    let automatic: ItemAutomatic

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            Toggle(isOn: $model.saysYes.animation(.easeInOut(duration: 0.2))) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(automatic.title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(automatic.line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            .tint(Theme.Color.primary600)
            .padding(.vertical, Spacing.s3)
            .accessibilityIdentifier("sell.automatic")
            if model.saysYes {
                PlaceRowDivider()
                DealAmountRow(
                    label: "For the item, at least",
                    placeholder: "$0",
                    text: $model.yesFrom,
                    isStrong: true,
                    problem: model.problem("auto"),
                    identifier: "sell.automatic.from"
                )
            }
        }
        .id("sell.at.auto")
    }
}

/// On the seller's own listing and in its list of offers: the way in, or what runs now.
struct SellCard: View {
    /// Nil where nothing was set up, or it is over.
    let deal: ItemInbox.Instructions?
    /// Chosen before it was posted, and not on yet.
    var isKept = false
    let onOpenDeal: (String) -> Void
    let onSell: () -> Void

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
                line: isKept ? "Your listing is posted. Look at your instructions once more."
                    : "Set a private minimum and let me compare offers. You accept.",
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
                DealPageView(id: id, onBack: { deal = nil })
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(id)
            }
            .onChange(of: deal) { _, now in if now == nil { onChanged(nil) } }
    }
}

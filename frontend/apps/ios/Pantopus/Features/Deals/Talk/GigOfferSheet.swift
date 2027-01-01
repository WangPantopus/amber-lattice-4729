//
//  GigOfferSheet.swift
//  Pantopus
//
//  The sheet behind "Suggest a change", "Suggest terms first" and "Look at it" (`docs/product/deal-agent/06-six-screens.html`,
//  21): the terms, then what they say and come to in the server's words, and only there the button that sends.
//

import SwiftUI

struct GigOfferSheet: View {
    @State private var model: GigOfferModel
    private let onSend: (GigTalkTerms) async -> GigTalkSteps.Went
    /// The page behind it has moved on: it closes, and the words are said there.
    private let onStale: (String) -> Void
    private let onClose: () -> Void

    init(
        model: GigOfferModel,
        onSend: @escaping (GigTalkTerms) async -> GigTalkSteps.Went,
        onStale: @escaping (String) -> Void,
        onClose: @escaping () -> Void
    ) {
        _model = State(initialValue: model)
        self.onSend = onSend
        self.onStale = onStale
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack(path: $model.path) {
            GigOfferForm(model: model, onStale: onStale, onClose: close)
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: GigOfferModel.Page.self) { page in
                    destination(page).toolbar(.hidden, for: .navigationBar)
                }
        }
        .keepsTypedWords(model.isTouched, isBusy: model.isSending)
        .closesOnEscape(enabled: !model.isTouched && !model.isSending, perform: close)
        .cardIdealHeight(760)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityIdentifier("offer")
    }

    private func close() {
        guard !model.isSending else { return }
        Keyboard.close()
        onClose()
    }

    @ViewBuilder
    private func destination(_ page: GigOfferModel.Page) -> some View {
        switch page {
        case .extras:
            BidExtrasPage(
                options: model.form.extras,
                extras: $model.extras,
                note: model.isPoster
                    ? "An extra is part of the total, so there\u{2019}s always one price."
                    : "An extra is part of your total, so the poster always sees one price.",
                onBack: { model.path = [] },
                onClose: close
            )
        case .preview:
            GigOfferPreview(model: model, onSend: onSend, onClose: close)
        }
    }
}

/// 21A: the terms.
private struct GigOfferForm: View {
    @Bindable var model: GigOfferModel
    let onStale: (String) -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Your offer", isBusy: model.isLooking, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    DealHeading(text: model.heading)
                    if let line = model.line { DealNote(text: line) }
                    if let table = model.table { DealRowGroup(rows: [table], identifier: "offer.table") }
                    DealOverline(text: "Your offer")
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        DealAmountRow(
                            label: "Total, with extras",
                            placeholder: "$0",
                            text: $model.total,
                            isStrong: true,
                            identifier: "offer.total"
                        )
                    }
                    DealNote(text: "This is for discussion. Nothing is booked.")
                    DealOverline(text: "When")
                    DealTimeRows(time: $model.time, lengthLabel: "Or how long", identifier: "offer")
                    if let words = DealTimes.note(zone: model.form.timeZone) { DealNote(text: words) }
                    included
                    if let refusal = model.refusal { GigOfferRefusal(words: refusal, needsPayouts: model.needsPayouts) }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.path.isEmpty ? model.refusal : nil)
            buttons
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("offer.form")
    }

    @ViewBuilder private var included: some View {
        if !model.form.rows.isEmpty {
            DealOverline(text: "What\u{2019}s included")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(model.form.rows) { row in
                    if row.key != model.form.rows.first?.key { PlaceRowDivider() }
                    DealOneOfRow(
                        row: row,
                        chosen: Binding(
                            get: { model.answers[row.key] ?? row.choices.first?.answer ?? "" },
                            set: { model.answers[row.key] = $0 }
                        ),
                        identifier: "offer.row.\(row.key)"
                    )
                }
            }
        }
        if !model.form.extras.isEmpty {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "Extras", value: model.extrasText, opens: true, identifier: "offer.extras") {
                    Keyboard.close()
                    model.path = [.extras]
                }
            }
        }
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: "See what changes",
                isEnabled: model.totalCents != nil && NetworkMonitor.shared.isOnline,
                isBusy: model.isLooking,
                identifier: "offer.look"
            ) {
                Keyboard.close()
                Task { if let words = await model.look() { onStale(words) } }
            },
            quiet: DealAct(title: "Not now", identifier: "offer.notNow", run: onClose),
            why: !NetworkMonitor.shared.isOnline ? DealWords.offline : model.totalCents == nil ? "Enter your total first." : nil,
            isNextStep: NetworkMonitor.shared.isOnline
        )
    }
}

/// 21B: before it is sent.
private struct GigOfferPreview: View {
    let model: GigOfferModel
    let onSend: (GigTalkTerms) async -> GigTalkSteps.Went
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Your offer", isBusy: model.isSending, onBack: { model.path = [] }, onClose: onClose)
            ScrollView {
                if let seen = model.preview {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        DealHeading(text: seen.title)
                        GigTalkOfferCard(by: "You, for discussion", offer: seen.offer, identifier: "offer.card")
                        if let words = DealTimes.note(zone: model.form.timeZone) { DealNote(text: words) }
                        if let money = seen.money { GigTalkMoneyRows(money: money) }
                        if let note = seen.note { DealNote(text: note) }
                        if let refusal = model.refusal { GigOfferRefusal(words: refusal, needsPayouts: model.needsPayouts) }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s2)
                    .padding(.bottom, Spacing.s6)
                }
            }
            .bringsRefusalIntoSight(model.path.isEmpty ? nil : model.refusal)
            DealBottomBar(
                primary: DealAct(
                    title: model.preview?.button ?? "Send",
                    isEnabled: NetworkMonitor.shared.isOnline,
                    isBusy: model.isSending,
                    identifier: "offer.send"
                ) { Task { await model.send(onSend) } },
                quiet: DealAct(title: "Edit offer", identifier: "offer.edit") { model.path = [] },
                // How many are left is read before it is sent, never found below the button.
                why: NetworkMonitor.shared.isOnline ? model.preview?.turnsLine : DealWords.offline,
                isNextStep: NetworkMonitor.shared.isOnline
            )
        }
        .background(Theme.Color.appBg)
        // Swiped back while it is on its way, the form would stand there as if nothing was sent.
        .navigationBarBackButtonHidden(model.isSending)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("offer.preview")
    }
}

/// Why an offer couldn't be looked at or sent, above the buttons.
struct GigOfferRefusal: View {
    let words: String
    let needsPayouts: Bool
    @State private var showsWallet = false

    var body: some View {
        VStack(spacing: Spacing.s3) {
            DealCard(title: words, tone: .warning, identifier: "offer.refusal")
            if needsPayouts {
                DecisionButton(act: Decision.Act(id: "wallet", title: "Go to Wallet", style: .outlined)) {
                    Keyboard.close()
                    showsWallet = true
                }
                .accessibilityIdentifier("offer.wallet")
            }
        }
        .id(RefusalInSight.place)
        // Over the sheet it stands in: a link can't open under a sheet, and what was filled in is still there afterwards.
        .sheet(isPresented: $showsWallet) {
            // swiftlint:disable:next trailing_closure
            WalletView(onBack: { showsWallet = false })
                .closesOnEscape { showsWallet = false }
                .presentationDragIndicator(.visible)
                .presentationSizingPageOnIPad()
                .sheetLeavesScreenColumn()
        }
    }
}

/// A row of an offer with its two or three answers beside each other.
struct DealOneOfRow: View {
    let row: GigTalkForm.Row
    /// Empty while nothing is said.
    @Binding var chosen: String
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(row.label)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            DealSegments(choices: row.choices.map(\.answer), chosen: $chosen, identifier: identifier, about: row.label) { answer in
                row.choices.first { $0.answer == answer }?.label ?? answer
            }
        }
        .padding(.vertical, Spacing.s3)
    }
}

/// When, on the clock at the task: the day, from and to; and how long, while there is no time.
struct DealTimeRows: View {
    @Binding var time: DealTimeDraft
    /// Nil where a length alone is no answer.
    var lengthLabel: String?
    var asksTime = true
    /// Without a time there is still something to send.
    var mayLeaveOut = true
    let identifier: String

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if asksTime {
                if let starts = time.starts, let ends = time.ends {
                    chosen(starts, ends)
                } else {
                    DealRow(label: "Time", value: "Choose", opens: true, identifier: "\(identifier).time") {
                        Keyboard.close()
                        withAnimation(.easeInOut(duration: 0.2)) { time.propose() }
                    }
                }
            }
            if !time.isSaid, let lengthLabel {
                if asksTime { PlaceRowDivider() }
                length(lengthLabel)
            }
        }
        .environment(\.timeZone, time.zone)
        .environment(\.calendar, DealTimes.calendar(time.zone))
        .scaledFont(15)
        .tint(Theme.Color.primary600)
    }

    @ViewBuilder
    private func chosen(_ starts: Date, _ ends: Date) -> some View {
        let start = Binding(get: { starts }, set: { time.start(at: $0) })
        if time.hasOneDay {
            DealRow(label: "Day", value: DealTimes.day(starts, zone: time.zone), identifier: "\(identifier).day")
        } else {
            DatePicker("Day", selection: start, in: time.range, displayedComponents: .date)
                .padding(.vertical, Spacing.s2)
                .accessibilityIdentifier("\(identifier).day")
        }
        PlaceRowDivider()
        DatePicker("From", selection: start, in: time.range, displayedComponents: .hourAndMinute)
            .padding(.vertical, Spacing.s2)
            .accessibilityIdentifier("\(identifier).from")
        PlaceRowDivider()
        DatePicker("To", selection: Binding(get: { ends }, set: { time.end(at: $0) }), displayedComponents: .hourAndMinute)
            .padding(.vertical, Spacing.s2)
            .accessibilityIdentifier("\(identifier).to")
        if let problem = time.problem {
            Text(problem)
                .scaledFont(13, weight: .medium)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, Spacing.s2)
        }
        if mayLeaveOut {
            PlaceRowDivider()
            leaveOut
        }
    }

    private var leaveOut: some View {
        Button { withAnimation(.easeInOut(duration: 0.2)) { time.clear() } } label: {
            Text("Leave the time out")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("\(identifier).clear")
    }

    private func length(_ label: String) -> some View {
        Menu {
            Picker(label, selection: $time.minutes) {
                Text("Not said").tag(Int?.none)
                ForEach(lengths, id: \.self) { Text(Self.words($0)).tag(Int?.some($0)) }
            }
        } label: {
            DealRow(label: label, value: time.minutes.map(Self.words) ?? "Not said", opens: true)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("\(identifier).length")
    }

    /// Half an hour to a day's work, and what the task says.
    private var lengths: [Int] {
        let usual = [30, 60, 90, 120, 180, 240, 300, 360, 480]
        return Set(usual + [time.minutes].compactMap(\.self)).sorted()
    }

    static func words(_ minutes: Int) -> String {
        guard minutes >= 60 else { return "\(minutes) minutes" }
        let hours = "\(minutes / 60) \(minutes < 120 ? "hour" : "hours")"
        return minutes % 60 == 0 ? hours : "\(hours) \(minutes % 60) min"
    }
}

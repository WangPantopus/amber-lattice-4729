//
//  HandoverSheets.swift
//  Pantopus
//
//  "Something is wrong", why somebody cancels, and the buyer's code (`docs/product/deal-agent/17-review-screens.html`, 82, and
//  `13-spending-design.html`, "The code"). What follows an answer is read before it is sent, and nothing is chosen at first.
//

import SwiftUI

struct HandoverSheet: View {
    let sheet: HandoverModel.Sheet
    let model: HandoverModel

    private var heading: String {
        switch sheet {
        case .problem: model.title ?? model.now?.problem?.label ?? "Something is wrong"
        case .cancel: model.title ?? (model.isSeller ? "Cancel this sale" : "Cancel this purchase")
        case .code: "Your code"
        }
    }

    private func close() {
        model.sheet = nil
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: heading, isBusy: model.busy != nil, onClose: close)
            switch sheet {
            case .problem: if let problem = model.now?.problem { HandoverProblem(model: model, problem: problem, onClose: close) }
            case .cancel: if let cancel = model.now?.cancel { HandoverCancel(model: model, cancel: cancel, onClose: close) }
            case .code: HandoverCodePage(model: model, onClose: close)
            }
        }
        .background(Theme.Color.appBg)
        .keepsTypedWords(false, isBusy: model.busy != nil)
        .closesOnEscape(enabled: model.busy == nil, perform: close)
        // On an iPad the card is as tall as what it holds, so its button is in sight.
        .cardIdealHeight(sheet == .code ? 560 : 860)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("handover.sheet.\(sheet.rawValue)")
    }
}

/// What happens next, in the server's words: its first sentence leads.
private struct HandoverFollows: View {
    let words: String
    let identifier: String

    var body: some View {
        let end = words.range(of: ". ")
        DealCard(
            title: end.map { String(words[..<$0.lowerBound]) } ?? words,
            line: end.map { String(words[$0.upperBound...]) },
            tone: .info,
            identifier: identifier
        )
    }
}

/// Two short questions, and what follows the second.
private struct HandoverProblem: View {
    let model: HandoverModel
    let problem: HandoverNow.Problem
    let onClose: () -> Void
    @State private var what: String?
    @State private var hasIt: Bool?

    /// These say by themselves that the buyer doesn't have it.
    private static let without = ["no_show", "not_received"]

    private var asks: Bool {
        what.map { !Self.without.contains($0) } ?? false
    }

    private var follows: String? {
        guard what != nil, !asks || hasIt != nil else { return nil }
        return (asks && hasIt == true ? problem.hasIt.yesLine : problem.hasIt.noLine) ?? problem.line
    }

    /// What the gray button waits for.
    private var why: String? {
        if !NetworkMonitor.shared.isOnline { return DealWords.offline }
        if what == nil { return "Choose what\u{2019}s wrong first." }
        return follows == nil ? "Say whether you have it." : nil
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let warning = problem.warning { DealCard(title: warning, tone: .warning, identifier: "handover.problem.warning") }
                DealHeading(text: problem.title)
                ForEach(problem.choices) { choice in
                    DealCard(title: choice.label, isChosen: what == choice.key, identifier: "handover.problem.\(choice.key)") {
                        what = choice.key
                    }
                }
                if asks {
                    DealHeading(text: problem.hasIt.question).padding(.top, Spacing.s2)
                    DealCard(title: problem.hasIt.yes, isChosen: hasIt == true, identifier: "handover.hasIt.yes") { hasIt = true }
                    DealCard(title: problem.hasIt.no, isChosen: hasIt == false, identifier: "handover.hasIt.no") { hasIt = false }
                }
                if let follows { HandoverFollows(words: follows, identifier: "handover.problem.follows") }
                DealBottomBar(
                    primary: DealAct(
                        title: "Send",
                        isEnabled: follows != nil && !model.rests,
                        isBusy: model.busy == .problem,
                        identifier: "handover.problem.send"
                    ) { send() },
                    quiet: DealAct(title: "Not now", identifier: "handover.problem.notNow", run: onClose),
                    why: why,
                    isNextStep: NetworkMonitor.shared.isOnline,
                    // What follows is read before it is sent.
                    isInline: true
                )
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private func send() {
        guard let what else { return }
        Task { await model.report(what, hasIt: asks && hasIt == true) }
    }
}

/// Why it is canceled, once the first thirty minutes are over. A reason that is kept private is told to nobody but Pantopus.
private struct HandoverCancel: View {
    let model: HandoverModel
    let cancel: HandoverNow.Cancel
    let onClose: () -> Void
    @State private var reason: HandoverNow.Choice?

    private var them: String {
        model.isSeller ? "The buyer" : "The seller"
    }

    private var isPrivate: Bool {
        cancel.privateReasons?.choices.contains { $0.key == reason?.key } == true
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealHeading(text: "Why are you canceling?")
                if cancel.privateReasons != nil { DealOverline(text: "\(them) reads this") }
                choices(cancel.reasons ?? [])
                if let own = cancel.privateReasons {
                    DealOverline(text: own.line.hasSuffix(".") ? String(own.line.dropLast()) : own.line)
                    choices(own.choices)
                }
                if let reason {
                    DealNote(text: "\(them) reads: \u{201C}\(isPrivate ? "This was canceled." : "\(reason.label).")\u{201D}")
                        .accessibilityIdentifier("handover.reads")
                }
                if let safety = reason?.safety { HandoverSafety(model: model, safety: safety, reason: reason?.key ?? "") }
                HandoverFollows(words: cancel.line, identifier: "handover.cancel.line")
                if let late = cancel.lateLine { DealCard(title: late, tone: .warning, identifier: "handover.cancel.late") }
                buttons
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private func choices(_ list: [HandoverNow.Choice]) -> some View {
        VStack(spacing: Spacing.s2) {
            ForEach(list) { choice in
                DealCard(title: choice.label, isChosen: reason?.key == choice.key, identifier: "handover.reason.\(choice.key)") {
                    reason = choice
                }
            }
        }
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: model.cancelWords,
                isEnabled: reason != nil && !model.rests,
                isBusy: model.busy == .cancel,
                identifier: "handover.cancel.send"
            ) { if let reason { Task { await model.cancel(because: reason.key) } } },
            quiet: DealAct(title: "Keep it", identifier: "handover.cancel.keep", run: onClose),
            why: !NetworkMonitor.shared.isOnline ? DealWords.offline : reason == nil ? "Choose a reason first." : nil,
            isNextStep: NetworkMonitor.shared.isOnline,
            // What happens to the hold is read before the tap, on a small window too.
            isInline: true
        )
    }
}

/// "In danger? Call 911.", with blocking and reporting beside it.
private struct HandoverSafety: View {
    let model: HandoverModel
    let safety: HandoverNow.Choice.Safety
    /// Goes along with the block.
    let reason: String
    @State private var asksToBlock = false
    @State private var isBlocked = false
    @State private var isReporting = false
    @State private var words: String?

    private var person: ListingOfferUserDTO? {
        model.partner
    }

    /// A block ends the sale as a cancellation does: from the handover time on the seller is asked first.
    private var hold: String {
        if model.isSeller { return "The hold on their card is released, as with a cancellation." }
        return model.now?.cancel?.asksSeller == true
            ? "As with a cancellation, we first ask whether they still have it, and release the hold on your card then."
            : "The hold on your card is released, as with a cancellation."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(safety.line)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.warning)
                .fixedSize(horizontal: false, vertical: true)
            if let words { DealNote(text: words) }
            if person != nil {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Spacing.s4) { ways(isTight: true) }
                    VStack(spacing: 0) { ways(isTight: false) }
                }
            }
        }
        .dealBox(tone: .warning)
        .alert("\(safety.block)?", isPresented: $asksToBlock) {
            Button(safety.block, role: .destructive) { Task { await block() } }
            Button("Not now", role: .cancel) {}
        } message: {
            Text("They can\u{2019}t write to you or see your things. \(hold) They read only \u{201C}This was canceled.\u{201D}")
        }
        .sheet(isPresented: $isReporting) {
            if let person {
                ReportUserSheet(
                    userId: person.id,
                    handle: person.username,
                    displayName: person.displayName ?? "",
                    onClose: { isReporting = false },
                    onSubmitted: {
                        isReporting = false
                        words = "Reported. Somebody at Pantopus looks at it."
                    }
                )
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("handover.safety")
    }

    @ViewBuilder
    private func ways(isTight: Bool) -> some View {
        DealQuietButton(
            act: DealAct(title: isBlocked ? "Blocked" : safety.block, isDestructive: true, identifier: "handover.block") {
                asksToBlock = true
            },
            rests: isBlocked || model.busy != nil,
            isTight: isTight
        )
        DealQuietButton(act: DealAct(title: safety.report, identifier: "handover.report") { isReporting = true }, isTight: isTight)
    }

    private func block() async {
        guard let person else { return }
        words = await model.block(person.id, because: reason)
        isBlocked = words == nil
    }
}

/// The digits, for a door without a connection. They leave the screen as soon as the app isn't in front.
private struct HandoverCodePage: View {
    let model: HandoverModel
    let onClose: () -> Void
    @Environment(\.scenePhase) private var phase

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                DealHeading(text: "Pay with a code instead")
                if let warning = model.codeWarning { DealCard(title: warning, tone: .warning, identifier: "handover.code.warning") }
                TimelineView(.periodic(from: .now, by: 5)) { moment in digits(at: moment.date) }
                DealNote(
                    text: "It works once. Nobody from Pantopus ever asks for it. If someone asks before you have it in front of you, "
                        + "don\u{2019}t give it."
                )
                DealBottomBar(
                    primary: DealAct(title: "Confirm on this phone instead", identifier: "handover.code.instead", run: onClose),
                    last: model.now?.problem?.enabled == true
                        ? DealAct(title: "Something is wrong", identifier: "handover.code.problem") { model.sheet = .problem } : nil,
                    isInline: true
                )
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
        }
        .scrollBounceBehavior(.basedOnSize)
        .sensitiveScreen()
        .onChange(of: phase) { _, now in if now == .background { onClose() } }
    }

    @ViewBuilder
    private func digits(at moment: Date) -> some View {
        if phase == .active, model.showsCode(at: moment), let code = model.code?.code {
            Text("\(code.prefix(3)) \(code.dropFirst(3))")
                .scaledFont(36, weight: .bold)
                .monospacedDigit()
                .kerning(3)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .frame(maxWidth: .infinity, minHeight: 72)
                .dealBox()
                .accessibilityLabel(code.map(String.init).joined(separator: " "))
                .accessibilityIdentifier("handover.code.digits")
        } else if model.isAskingForCode {
            HStack(spacing: Spacing.s2) {
                ProgressView()
                DealNote(text: "One moment\u{2026}")
            }
            .frame(maxWidth: .infinity, minHeight: 72)
        } else {
            DealCard(title: model.noCode, identifier: "handover.code.none")
        }
    }
}

/// A listing that can't be read, at a door without a connection: its buyer's code is on this phone all the same.
struct CodeWithoutConnection: ViewModifier {
    let isUnread: Bool
    let listingId: String
    let onOpen: (String) -> Void
    @State private var offerId: String?

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom) {
                if isUnread, let offerId {
                    DealCard(
                        title: "At the door without a connection?",
                        line: "Your code for this item is on this phone.",
                        tone: .info,
                        opens: true,
                        identifier: "listing.code"
                    ) { onOpen(offerId) }
                        .padding(Spacing.s4)
                }
            }
            .onChange(of: isUnread, initial: true) { _, isUnread in
                offerId = isUnread ? KeptHandoverCodes.offer(listingId: listingId) : nil
            }
    }
}

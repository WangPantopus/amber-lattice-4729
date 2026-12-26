//
//  DealParts.swift
//  Pantopus
//
//  What the deal agent's screens are drawn with (`docs/product/deal-agent/design-revision-2.html`, pages 3, 4, 27 to 30):
//  a heading, a small heading over a group, rows of a label and its value, a card that can be chosen, a note, and the two
//  buttons at the bottom. One look for the poster's side and the helper's.
//

import SwiftUI

/// "What must the job include?", "Two jobs fit".
struct DealHeading: View {
    let text: String

    var body: some View {
        Text(text.dotsStay)
            .scaledFont(22, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}

/// "HOW TO SET THE PRICE", "ASK FIRST": over a group.
struct DealOverline: View {
    let text: String
    var isHeader = true

    var body: some View {
        Text(text)
            .textCase(.uppercase)
            .scaledFont(12, weight: .semibold)
            .tracking(0.7)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Spacing.s2)
            .accessibilityLabel(text)
            .accessibilityAddTraits(isHeader ? .isHeader : [])
    }
}

/// Quiet words under a group.
struct DealNote: View {
    let text: String

    var body: some View {
        Text(text.dotsStay)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 2)
    }
}

extension String {
    /// "Sat–Sun · 9–5": the dot stays with what it follows, never first on a line, and a dash holds its two sides together, as
    /// a cross does ("84 × 36 × 33 in").
    var dotsStay: String {
        replacingOccurrences(of: " · ", with: "\u{00A0}· ")
            .replacingOccurrences(of: " \u{00D7} ", with: "\u{00A0}\u{00D7}\u{00A0}")
            .replacingOccurrences(of: "\u{2013}", with: "\u{2060}\u{2013}\u{2060}")
    }
}

/// A label and its value; with an action the whole row opens something.
struct DealRow: View {
    let label: String
    let value: String
    var isStrong = false
    /// It says so when a row can't be right as it is.
    var problem: String?
    /// What the value comes to, right under it.
    var note: String?
    var opens = false
    /// Its editor stands open under it.
    var isOpen = false
    var identifier: String?
    var action: (() -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if let action {
            Button(action: action) {
                content
                    .contentShape(Rectangle())
                    .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier(identifier ?? "deal.row")
        } else {
            content
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(identifier ?? "deal.row")
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 2) {
            // Side by side where both fit on a line, else the value under its label.
            if typeSize.isAccessibilitySize {
                stacked
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                        labelText.fixedSize()
                        Spacer(minLength: Spacing.s3)
                        valueText.fixedSize()
                        if opens { chevron }
                    }
                    stacked
                }
            }
            if let note {
                Text(note)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: typeSize.isAccessibilitySize ? .leading : .trailing)
            }
            if let problem {
                Text(problem)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 13)
        .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
    }

    private var stacked: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                labelText
                valueText
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            if opens { chevron }
        }
    }

    private var labelText: some View {
        Text(label)
            .scaledFont(isStrong ? 17 : 15, weight: isStrong ? .bold : .regular)
            .foregroundStyle(isStrong ? Theme.Color.primaryInkStrong : Theme.Color.appText)
    }

    private var valueText: some View {
        Text(value)
            .scaledFont(isStrong ? 17 : 15, weight: isStrong ? .bold : .semibold)
            .foregroundStyle(isStrong ? Theme.Color.primaryInkStrong : Theme.Color.appText)
            .monospacedDigit()
    }

    private var chevron: some View {
        Icon(isOpen ? .chevronUp : .chevronRight, size: 15, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
            .accessibilityHidden(true)
    }
}

/// The server's rows, in its order.
struct DealRowGroup: View {
    let rows: [DealRowDTO]
    var identifier = "deal.rows"

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 { PlaceRowDivider() }
                DealRow(label: row.label, value: row.value, isStrong: row.strong == true, note: row.note)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

/// A title and a line in a box of its own: one of a few to choose, something to open, or something to know.
struct DealCard: View {
    enum Tone {
        case plain, info, warning, good
    }

    let title: String
    var line: String?
    /// The one sentence of it that nobody may miss, in bold after the line.
    var strong: String?
    /// Where it leads, said as a button: "See the sale".
    var leads: String?
    var tone = Tone.plain
    /// Where it stands, under the title.
    var badge: DealBadge?
    var isChosen = false
    /// A yes that is given here: an empty circle until then.
    var isChoice = false
    /// A green check in its corner: everything asked for is there. Nil: a chosen one has the plain check.
    var isComplete: Bool?
    var opens = false
    /// It can't be chosen: gray, with its reason as the line.
    var isOff = false
    var identifier: String?
    /// A box that only says something has none.
    var action: (() -> Void)?

    var body: some View {
        if isOff {
            box
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                .accessibilityRespondsToUserInteraction(false)
                .accessibilityIdentifier(identifier ?? "deal.card")
        } else if let action {
            Button(action: action) {
                box
                    .contentShape(shape)
                    .pointerCardHover(cornerRadius: Radii.xl)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
            .accessibilityIdentifier(identifier ?? "deal.card")
        } else {
            box
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(isChosen ? .isSelected : [])
                .accessibilityIdentifier(identifier ?? "deal.card")
        }
    }

    private var box: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(ink)
                DealBadgeLabel(badge: badge, on: tone).padding(.vertical, 2)
                if let line, !line.isEmpty {
                    Text(line)
                        .scaledFont(14)
                        .foregroundStyle(tone == .plain ? Theme.Color.appTextSecondary : Theme.Color.appTextStrong)
                }
                if let strong {
                    Text(strong)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                if let leads { Text(leads).scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.primaryInk).padding(.top, 2) }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            if isComplete ?? isChosen {
                Icon(.check, size: 18, strokeWidth: 2.6, color: isComplete == nil ? Theme.Color.primaryInk : Theme.Color.success)
                    .accessibilityHidden(true)
            } else if opens || isChoice {
                Icon(isChoice ? .circle : .chevronRight, size: 16, strokeWidth: 2.25, color: tone == .plain ? Theme.Color.appTextMuted : ink)
                    .padding(.top, 2)
                    .accessibilityHidden(true)
            }
        }
        .dealBox(tone: tone, isChosen: isChosen, isOff: isOff)
    }

    private var ink: Color {
        if isChosen { return Theme.Color.primaryInkStrong }
        if isOff { return Theme.Color.appTextSecondary }
        return switch tone {
        case .plain: Theme.Color.appText
        case .info: Theme.Color.primaryInkStrong
        case .warning: Theme.Color.warning
        case .good: Theme.Color.success
        }
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }
}

extension View {
    /// The box a card is drawn in.
    func dealBox(tone: DealCard.Tone = .plain, isChosen: Bool = false, isOff: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        let fill: Color = if isChosen {
            Theme.Color.primary50
        } else {
            switch tone {
            case .plain: isOff ? Theme.Color.appSurfaceSunken : Theme.Color.appSurface
            case .info: Theme.Color.primary50
            case .warning: Theme.Color.warningBg
            case .good: Theme.Color.successBg
            }
        }
        let edge: Color = if isChosen {
            Theme.Color.primary600
        } else {
            switch tone {
            case .plain: Theme.Color.appBorder
            case .info: Theme.Color.primary200
            case .warning: Theme.Color.warningLight
            case .good: Theme.Color.successLight
            }
        }
        return padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(fill, in: shape)
            .overlay(shape.strokeBorder(edge, lineWidth: isChosen ? 2 : 1))
    }
}

/// One of the two buttons at the bottom of a deal's screen.
struct DealAct {
    let title: String
    var isEnabled = true
    /// It is on its way; nothing else can be tapped.
    var isBusy = false
    /// It ends something: its words are red.
    var isDestructive = false
    let identifier: String
    /// More than one place it can lead: a menu on the button.
    var choices: [Choice] = []
    let run: @MainActor () -> Void

    struct Choice: Identifiable {
        let id: String
        let title: String
        let run: @MainActor () -> Void
    }
}

/// The quiet button under the filled one, or at the end of a list: a link in blue, or a menu of a few places.
struct DealQuietButton: View {
    let act: DealAct
    var rests = false
    /// As wide as its words, on one line: beside another one.
    var isTight = false

    var body: some View {
        Group {
            if act.choices.isEmpty {
                Button { act.run() } label: { label }
            } else {
                Menu {
                    ForEach(act.choices) { choice in
                        Button(choice.title) { choice.run() }
                    }
                } label: { label }
            }
        }
        .buttonStyle(.plain)
        .disabled(rests)
        .accessibilityIdentifier(act.identifier)
    }

    private var label: some View {
        HStack(spacing: Spacing.s2) {
            if act.isBusy { ProgressView().controlSize(.small) }
            Text(act.title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(rests ? Theme.Color.appTextMuted : act.isDestructive ? Theme.Color.error : Theme.Color.primaryInk)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: isTight, vertical: true)
        }
        .padding(.horizontal, Spacing.s3)
        .frame(maxWidth: isTight ? nil : .infinity, minHeight: 44)
        .contentShape(Rectangle())
        .pointerHighlight(cornerRadius: Radii.md)
    }
}

/// The filled button and the quiet one under it, on the bar a screen keeps at its bottom.
struct DealBottomBar: View {
    var primary: DealAct?
    var quiet: DealAct?
    /// Beside the quiet one, where both fit: a third answer.
    var last: DealAct?
    /// Why the filled one is gray.
    var why: String?
    /// The reason is only the next step, nothing that went wrong.
    var isNextStep = false
    /// At the end of what has to be read first, not pinned over it.
    var isInline = false

    var body: some View {
        if isInline {
            buttons.padding(.top, Spacing.s2)
        } else {
            buttons
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s2)
                .padBottomActionWidth()
                // At the largest sizes the buttons would take half the page they belong to.
                .dynamicTypeSize(...DynamicTypeSize.accessibility2)
                .frame(maxWidth: .infinity)
                .background(alignment: .top) {
                    Theme.Color.appSurface
                        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1) }
                        // Under the closed Duo's strip too: the bar is one with the sheet's edge.
                        .ignoresSafeArea(edges: [.bottom, .horizontal])
                }
        }
    }

    private var buttons: some View {
        VStack(spacing: Spacing.s1) {
            if let primary { button(primary, rests: isOff(primary, beside: quiet)) }
            if let why {
                Text(why)
                    .scaledFont(14, weight: .medium)
                    .foregroundStyle(isNextStep ? Theme.Color.appTextSecondary : Theme.Color.warning)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity)
                    .padding(.top, Spacing.s1)
                    .padding(.bottom, quiet == nil ? Spacing.s2 : 0)
                    .accessibilityIdentifier("deal.why")
            }
            if let quiet, let last {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: Spacing.s5) { answers(quiet, last, isTight: true) }
                    VStack(spacing: Spacing.s1) { answers(quiet, last, isTight: false) }
                }
            } else if let quiet {
                DealQuietButton(act: quiet, rests: isOff(quiet, beside: primary))
            }
        }
    }

    @ViewBuilder
    private func answers(_ quiet: DealAct, _ last: DealAct, isTight: Bool) -> some View {
        DealQuietButton(act: quiet, rests: isOff(quiet, beside: primary) || last.isBusy, isTight: isTight)
        DealQuietButton(act: last, rests: isOff(last, beside: primary) || quiet.isBusy, isTight: isTight)
    }

    /// Off by itself, on its way, or while the other one is.
    private func isOff(_ act: DealAct, beside other: DealAct?) -> Bool {
        !act.isEnabled || act.isBusy || other?.isBusy == true
    }

    private func button(_ act: DealAct, rests: Bool) -> some View {
        DecisionButton(
            act: Decision.Act(
                id: act.identifier,
                title: act.title,
                style: .filled,
                isBusy: act.isBusy,
                isEnabled: !rests || act.isBusy
            )
        ) {
            guard !rests else { return }
            act.run()
        }
        .disabled(rests)
        .accessibilityIdentifier(act.identifier)
    }
}

/// Before a page's first answer, and when there was none.
struct DealUnread: View {
    var words = DealWords.unread
    /// Something has to be stopped first (`DealWords.isFull`).
    var isFull = false
    let retry: () async -> Void
    @State private var seesRunning = false

    var body: some View {
        EmptyState(
            icon: words == DealWords.gone || isFull ? .sparkles : .cloudOff,
            headline: words,
            subcopy: "",
            cta: button
        )
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("deal.unread")
        .showsWhatRuns($seesRunning, onClosed: retry)
    }

    /// What is gone doesn't come back with another try, and as much as may run at a time doesn't get less by one.
    private var button: EmptyState.CTA? {
        if words == DealWords.gone { return nil }
        if isFull { return EmptyState.CTA(title: DealWords.seeRunning) { seesRunning = true } }
        return EmptyState.CTA(title: DealWords.tryAgain) { await retry() }
    }
}

extension View {
    /// "Taken care of" over this screen, to stop something there. What is being written under it stays.
    func showsWhatRuns(_ isShown: Binding<Bool>, onClosed: @escaping () async -> Void) -> some View {
        sheet(isPresented: isShown, onDismiss: { Task { await onClosed() } }, content: {
            NavigationStack {
                AssistantRulesScreen { isShown.wrappedValue = false }
                    .readableColumn()
            }
            .presentationSizingPageOnIPad()
        })
    }
}

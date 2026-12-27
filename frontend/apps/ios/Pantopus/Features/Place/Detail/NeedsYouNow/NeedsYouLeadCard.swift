//
//  NeedsYouLeadCard.swift
//  Pantopus
//
//  The one thing that needs the person, large, with its buttons (`docs/product/autopilot-v2/07-ui-design-spec.md`,
//  section 4), and the rows the others are. On Today the card holds the rest too: one line ("2 more, next by 7:40") on a
//  phone, a few rows of them where Today has two columns. The page of all of them shows an opened one with the same
//  card. At the accessibility text sizes the words take the picture's room and the buttons go one under the other.
//

import SwiftUI

/// A thing's picture, words and buttons, without a surface of its own.
struct NeedsYouLead: View {
    let thing: NeedsYouThing
    /// Its name is the title of the page it stands on.
    var isNamedAbove = false
    /// An act of this thing on its way to the server.
    var busyAct: String?
    /// Offline: the words stay, the buttons that send something rest.
    var canSend = true
    let onOpen: () -> Void
    let onAct: (NeedsYouAct) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button(action: onOpen) {
                HStack(alignment: .top, spacing: 14) {
                    if !typeSize.isAccessibilitySize {
                        NeedsYouPicture(look: thing.picture, size: 46)
                    }
                    NeedsYouWords(thing: thing, large: true, isNamedAbove: isNamedAbove)
                        // One line of words stands level with the middle of the picture.
                        .frame(minHeight: typeSize.isAccessibilitySize ? nil : 46, alignment: .center)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("needsYou.lead")
            if !thing.acts.isEmpty { NeedsYouThingActs(thing: thing, busyAct: busyAct, canSend: canSend, onAct: onAct) }
        }
        .padding(.vertical, Spacing.s4)
    }
}

/// A thing's own buttons: on its card, or under its row.
private struct NeedsYouThingActs: View {
    let thing: NeedsYouThing
    let busyAct: String?
    let canSend: Bool
    let onAct: (NeedsYouAct) -> Void

    var body: some View {
        NeedsYouActs(acts: thing.acts.map { act in
            let busy = busyAct == act.id
            return NeedsYouActLabel(
                title: act.label,
                isMain: act.isMain,
                isBusy: busy,
                rests: !busy && (busyAct != nil || (act.sends && !canSend)),
                identifier: "needsYou.act.\(act.identifier)"
            ) { onAct(act) }
        })
    }
}

/// A button on a card.
struct NeedsYouActLabel: Identifiable {
    let title: String
    let isMain: Bool
    /// It is on its way.
    var isBusy = false
    /// It can't be tapped now.
    var rests = false
    var identifier = "card.act"
    /// Where it leads outside Pantopus: the button asks which maps app.
    var maps: MapsPlace?
    let action: () -> Void

    var id: String {
        title
    }
}

/// A card's buttons: side by side where both fit on their line, else one under the other.
struct NeedsYouActs: View {
    let acts: [NeedsYouActLabel]
    /// The filled button's color: a business's own Home has its violet.
    var fill = Theme.Color.primarySolid
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            stacked
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) { ForEach(acts) { button($0, oneLine: true) } }
                stacked
            }
        }
    }

    private var stacked: some View {
        VStack(spacing: 10) { ForEach(acts) { button($0, oneLine: false) } }
    }

    @ViewBuilder
    private func button(_ act: NeedsYouActLabel, oneLine: Bool) -> some View {
        if let maps = act.maps {
            MapsAsk { ask in
                face(act, oneLine: oneLine) {
                    act.action()
                    ask(maps)
                }
            }
        } else {
            face(act, oneLine: oneLine, action: act.action)
        }
    }

    private func face(_ act: NeedsYouActLabel, oneLine: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(act.title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(act.isMain ? Theme.Color.appTextInverse : Theme.Color.appText)
                .multilineTextAlignment(.center)
                .lineLimit(oneLine ? 1 : nil)
                .fixedSize(horizontal: oneLine, vertical: true)
                .opacity(act.isBusy ? 0 : 1)
                .overlay { if act.isBusy { ProgressView().controlSize(.small) } }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s3)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(
                    act.isMain ? fill : Theme.Color.appHover,
                    in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                )
                .pointerLift(cornerRadius: Radii.lg)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(act.rests ? 0.45 : 1)
        .disabled(act.rests || act.isBusy)
        .accessibilityIdentifier(act.identifier)
    }
}

/// One of the others: a row that opens it. One that can be answered here shows its buttons under it, and the arrow folds
/// them away again.
struct NeedsYouRow: View {
    /// What a row with buttons needs; nil where the opened one stands beside the list with them.
    struct Unfolding {
        let isOpen: Bool
        var busyAct: String?
        var canSend = true
        let onToggle: () -> Void
        let onAct: (NeedsYouAct) -> Void
    }

    let thing: NeedsYouThing
    var isOpen = false
    var unfolding: Unfolding?
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Its buttons are under it now, or a tap shows them.
    private var buttons: Unfolding? {
        thing.hasButtons ? unfolding : nil
    }

    /// Open, with no button that opens what it is about ("Still coming?"): then its words do.
    private var wordsOpenIt: Bool {
        buttons?.isOpen == true && !thing.hasOpener && (thing.link != nil || thing.task != nil)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s0) {
                Button(action: wordsOpenIt ? onOpen : buttons?.onToggle ?? onOpen) {
                    row
                        .openedBesideMark(isOpen)
                        .contentShape(Rectangle())
                        .pointerTextRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
                .accessibilityHint(hint)
                .accessibilityIdentifier("needsYou.row.\(thing.kind)")
                if wordsOpenIt, let buttons {
                    Button(action: buttons.onToggle) {
                        arrow(.chevronUp)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                            .pointerHighlight(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .padding(.trailing, -14)
                    .accessibilityLabel("Hide its buttons")
                    .accessibilityIdentifier("needsYou.row.fold")
                }
            }
            if let buttons, buttons.isOpen {
                NeedsYouThingActs(thing: thing, busyAct: buttons.busyAct, canSend: buttons.canSend, onAct: buttons.onAct)
                    .padding(.top, 2)
                    .padding(.bottom, Spacing.s4)
            }
        }
    }

    private var hint: String {
        guard let buttons, !wordsOpenIt else { return "" }
        return buttons.isOpen ? "Hides its buttons." : "Shows its buttons."
    }

    private var row: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            if !typeSize.isAccessibilitySize {
                NeedsYouPicture(look: thing.picture, size: 38)
            }
            NeedsYouWords(thing: thing, large: false)
            if !wordsOpenIt { arrow(buttons.map { $0.isOpen ? .chevronUp : .chevronDown } ?? .chevronRight) }
        }
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 48)
    }

    private func arrow(_ icon: PantopusIcon) -> some View {
        Icon(icon, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
            .accessibilityHidden(true)
    }
}

/// Its words: its title, what it is about and until when.
struct NeedsYouWords: View {
    let thing: NeedsYouThing
    let large: Bool
    var isNamedAbove = false

    /// Nothing but its name to say: then it is said here too.
    private var hasMore: Bool {
        thing.subtitle?.isEmpty == false || thing.line?.isEmpty == false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: large ? 4 : 2) {
            if !isNamedAbove || !hasMore {
                Text(thing.title)
                    .scaledFont(large ? 19 : 16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            if let subtitle = large ? thing.subtitle : thing.rowWords, !subtitle.isEmpty {
                Text(subtitle)
                    .scaledFont(large ? 15 : 14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if large, let line = thing.line, !line.isEmpty {
                Text(line)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.warning)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct NeedsYouPicture: View {
    let look: NeedsYouLook
    let size: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: size > 40 ? 13 : 11, style: .continuous)
            .fill(look.background)
            .frame(width: size, height: size)
            .overlay(Icon(look.icon, size: size * 0.48, strokeWidth: 2.1, color: look.tint))
            .accessibilityHidden(true)
    }
}

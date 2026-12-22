//
//  CardTableBesideActions.swift
//  Pantopus
//
//  The card table on an iPhone held sideways (cards on big screens, founder
//  2026-11-29, option B): with the card laid open across the screen's height,
//  its buttons stand in a column at the right: one cream button, "Write back
//  to {first name}" where there is one, and the rest as links under it.
//

import SwiftUI

extension CardTableModel {
    /// The column's buttons: the cream one, and the links under it (Pass it on, Read it in print or the verse, See its
    /// journey, the next card, Send a card, Share), each in the order the bar under a card has them.
    var besideActions: (primary: CardTableMenuItem?, links: [CardTableMenuItem]) {
        var items: [CardTableMenuItem] = []
        if let passOn = passOnButton { items.append(passOn) }
        items += secondaries
        let primary = items.first { $0.identifier == writeBack?.identifier } ?? items.first
        var links = items.filter { $0.identifier != primary?.identifier }
        let bookmarks = [hintLink, besideLink].compactMap(\.self).map { link in
            CardTableMenuItem(title: link.title, identifier: link.identifier) { [weak self] in self?.bookmark = link }
        }
        links.insert(contentsOf: bookmarks, at: 0)
        return (primary, links)
    }
}

extension CardTableControls {
    /// The card laid open across an iPhone held sideways: its buttons stand in a column at the right.
    var besideMode: Bool {
        model.fold.actionsBeside && model.step == .out && model.sending == nil
    }

    var besideColumn: some View {
        CardTableBesideActions(model: model)
            .padding(.trailing, max(12, safeArea.trailing))
            .padding(.top, safeArea.top + 58)
            .padding(.bottom, max(12, safeArea.bottom))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
            .opacity(model.controlsHidden ? 0 : 1)
            .allowsHitTesting(!model.controlsHidden)
            .animation(.easeInOut(duration: 0.35), value: model.controlsHidden)
    }
}

struct CardTableBesideActions: View {
    let model: CardTableModel
    @ScaledMetric(relativeTo: .subheadline) private var size: CGFloat = 15

    var body: some View {
        let actions = model.besideActions
        VStack(spacing: Spacing.s1) {
            // A long note's "Read on", or a letter's own button.
            if let title = model.primaryTitle {
                button(title, identifier: "cardTablePrimary", filled: false) { model.primary() }
                    .accessibilityLabel(model.primarySpoken ?? title)
            }
            if let primary = actions.primary {
                button(primary.title, identifier: primary.identifier, filled: true, action: primary.action)
                    .accessibilityLabel(primary.spoken ?? primary.title)
                    .padding(.bottom, Spacing.s1)
            }
            ForEach(actions.links) { item in
                Button(action: item.action) {
                    Text(item.title)
                        .font(.system(size: size, weight: .medium))
                        .multilineTextAlignment(.center)
                        .foregroundStyle(MailPaper.tableCream)
                        .underline(color: MailPaper.tableCream.opacity(0.4))
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.spoken ?? item.title)
                .accessibilityIdentifier(item.identifier)
            }
        }
        .frame(width: CardTableFold.besideColumn)
    }

    /// A cream button, or the table's dark glass.
    private func button(_ title: String, identifier: String, filled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: size, weight: .semibold))
                .multilineTextAlignment(.center)
                .foregroundStyle(filled ? MailPaper.tableSlipInk : MailPaper.tableCream)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background {
                    if filled {
                        Capsule().fill(MailPaper.tableCream)
                    } else {
                        CardTableGlass(shape: Capsule())
                    }
                }
                .contentShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

/// A round glass button at the top.
struct CardTableRoundButton: View {
    let icon: PantopusIcon
    let label: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Icon(icon, size: 18, strokeWidth: 1.8, color: MailPaper.tableCream)
                .frame(width: 40, height: 40)
                .background { CardTableGlass(shape: Circle()) }
                .contentShape(Circle())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

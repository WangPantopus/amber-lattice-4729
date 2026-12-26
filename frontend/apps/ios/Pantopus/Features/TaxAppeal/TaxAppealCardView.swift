//
//  TaxAppealCardView.swift
//  Pantopus
//
//  One card of Tax appeal, in the server's words and order.
//

import SwiftUI

struct TaxAppealCardView: View {
    let card: TaxAppealCardDTO
    let viewModel: TaxAppealViewModel
    let onAction: (TaxAppealActionDTO) -> Void
    let onOwnDate: (TaxAppealActionDTO) -> Void

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(card.title)
                        .font(.system(size: 16.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    if let chip = card.chip { PlaceChip(model: PlaceChipModel(tone: tone(chip.tone), text: chip.text)) }
                }
                if let lead = card.lead { words(lead, size: 14.5, color: Theme.Color.appTextStrong) }
                if !card.points.isEmpty { list(card.points) { _ in "•" } }
                if !card.rows.isEmpty { rows }
                if !card.steps.isEmpty { list(card.steps) { "\($0 + 1)." } }
                ForEach(card.notes, id: \.self) { words($0, size: 13, color: Theme.Color.appTextSecondary) }
                if let source = card.source { PlaceSourceNote(name: source) }
                actions
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("taxAppeal.card.\(card.id)")
    }

    private func words(_ text: String, size: CGFloat, color: Color) -> some View {
        Text(text)
            .font(.system(size: size))
            .lineSpacing(2)
            .foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func list(_ items: [String], mark: @escaping (Int) -> String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(Array(items.enumerated()), id: \.element) { index, item in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text(mark(index))
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(minWidth: 18, alignment: .leading)
                    words(item, size: 14, color: Theme.Color.appText)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private var rows: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(card.rows) { row in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    words(row.label, size: 13.5, color: Theme.Color.appTextSecondary)
                    Spacer(minLength: 0)
                    Text(row.value)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.trailing)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md))
    }

    // MARK: Buttons

    /// What this build can do, and this device's store allows.
    private var shown: [TaxAppealActionDTO] {
        card.actions.filter { $0.kind != nil && ($0.kind != .buy || viewModel.mayBuy) }
    }

    @ViewBuilder private var actions: some View {
        if card.actions.contains(where: { $0.kind == .buy }), !viewModel.mayBuy {
            words("The packet can't be bought in this app outside the United States.", size: 13, color: Theme.Color.appTextSecondary)
        }
        if !shown.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                ForEach(shown) { action in
                    if action.isPrimary {
                        main(action)
                    } else {
                        plain(action)
                    }
                }
            }
        }
    }

    private func main(_ action: TaxAppealActionDTO) -> some View {
        let isBusy = viewModel.busy == action.id
        return PrimaryButton(title: action.label, isLoading: isBusy, isEnabled: viewModel.busy == nil) { onAction(action) }
            .accessibilityIdentifier("taxAppeal.\(action.actionId)")
            .sharesPacket(of: action, from: viewModel)
            .padding(.top, Spacing.s1)
    }

    private func plain(_ action: TaxAppealActionDTO) -> some View {
        Button { action.kind == .ownDate ? onOwnDate(action) : onAction(action) } label: {
            HStack(spacing: 6) {
                if action.kind == .remind { Icon(.calendarPlus, size: 16, strokeWidth: 2, color: Theme.Color.primaryInk) }
                Text(action.label)
                    .font(.system(size: 14.5, weight: .semibold))
                    .multilineTextAlignment(.leading)
                Icon(action.kind == .link ? .externalLink : .chevronRight, size: 14, strokeWidth: 2, color: Theme.Color.primaryInk)
            }
            .foregroundStyle(Theme.Color.primaryInk)
            .pointerHighlight(outset: Spacing.s2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("taxAppeal.\(action.actionId)")
    }

    private func tone(_ name: String) -> PlaceChipModel.Tone {
        switch name {
        case "warning": .warning
        case "success": .success
        default: .neutral
        }
    }
}

private extension View {
    /// The downloaded packet's share sheet, on the button that downloaded it (Print, Files, Mail).
    func sharesPacket(of action: TaxAppealActionDTO, from viewModel: TaxAppealViewModel) -> some View {
        let shown = Binding<TaxAppealViewModel.SharedPacket?>(
            get: { viewModel.sharedPacket?.id == action.id ? viewModel.sharedPacket : nil },
            set: { if $0 == nil { viewModel.sharedPacket = nil } }
        )
        return systemShareSheet(item: shown) { [$0.url] }
    }
}

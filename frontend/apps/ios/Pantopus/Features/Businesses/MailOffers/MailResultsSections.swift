//
//  MailResultsSections.swift
//  Pantopus
//
//  The detail of a campaign's results: a row for each section that opens in place, its lines and bars, the comparison
//  with earlier campaigns, and the sheet that chooses them.
//

import SwiftUI

/// One section: a closed row with one line that stands for it, or open with all of it.
@MainActor
struct MailResultsSectionCard: View {
    let section: CampaignResultsPageDTO.Section
    let onChooseCampaigns: @MainActor () -> Void
    /// The question it asks, for someone who may answer it.
    let ask: MailMarginAsk?
    /// What its button does; nil draws none.
    let onAction: (@MainActor () -> Void)?
    @State private var isOpen: Bool

    init(
        section: CampaignResultsPageDTO.Section,
        onChooseCampaigns: @escaping @MainActor () -> Void,
        ask: MailMarginAsk? = nil,
        onAction: (@MainActor () -> Void)? = nil
    ) {
        self.section = section
        self.onChooseCampaigns = onChooseCampaigns
        self.ask = ask
        self.onAction = onAction
        _isOpen = State(initialValue: section.startsOpen)
    }

    var body: some View {
        if section.key == "expect" {
            // Before the mail arrives there is nothing else to read: a plain card.
            MailOffersCard(title: section.title, identifier: "mailResults.expect") { content }
        } else {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                header
                if isOpen {
                    VStack(alignment: .leading, spacing: Spacing.s3) { content }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.bottom, Spacing.s4)
                        .padding(.top, Spacing.s1)
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("mailResults.section.\(section.key)")
        }
    }

    private var header: some View {
        Button {
            withAnimation(.easeInOut(duration: 0.18)) { isOpen.toggle() }
        } label: {
            HStack(spacing: Spacing.s3) {
                if let icon = MailResultsStyle.icon(section.icon) {
                    Icon(icon, size: 18, color: Theme.Color.business)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(section.title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(section.summary)
                        .scaledFont(13)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Icon(isOpen ? .chevronUp : .chevronDown, size: 16, color: Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 66, alignment: .leading)
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(section.title), \(section.summary)")
        .accessibilityValue(isOpen ? "Open" : "Closed")
        .accessibilityHint(isOpen ? "Closes it" : "Opens it")
        .accessibilityAddTraits([.isButton, .isHeader])
        .accessibilityIdentifier("mailResults.fold.\(section.key)")
    }

    @ViewBuilder private var content: some View {
        if let intro = section.intro { quiet(intro) }
        if let ask {
            ask
            if !section.rows.isEmpty { Rectangle().fill(Theme.Color.appBorder).frame(height: 1).accessibilityHidden(true) }
        }
        ForEach(Array(section.rows.enumerated()), id: \.offset) { _, row in
            MailResultsRow(row: row)
        }
        if let table = section.table { MailResultsTable(table: table) }
        if let callout = section.callout {
            VStack(alignment: .leading, spacing: 3) {
                Text(callout.title)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.success)
                Text(callout.body)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appText)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.successBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.successLight, lineWidth: 1)
            )
            .accessibilityElement(children: .combine)
        }
        if let note = section.note {
            if section.table != nil {
                quiet(note.text)
            } else {
                MailOffersNoteLine(icon: MailResultsStyle.icon(note.icon) ?? .info, text: note.text)
            }
        }
        if !section.choices.isEmpty {
            GhostButton(title: "Choose campaigns") { onChooseCampaigns() }
                .accessibilityIdentifier("mailResults.chooseCampaigns")
        }
        if let action = section.action, let onAction {
            GhostButton(title: action.label) { onAction() }
                .accessibilityIdentifier("mailResults.sectionAction.\(section.key)")
        }
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// One line of a section: a label and its value, with a bar under it where the server gives one.
@MainActor
struct MailResultsRow: View {
    let row: CampaignResultsPageDTO.Row
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        switch row.kind {
        case "rule":
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).accessibilityHidden(true)
        case "heading":
            Text(row.label)
                .scaledFont(13, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
        case "line", "bar":
            VStack(alignment: .leading, spacing: 6) {
                words
                if row.kind == "bar", !row.isPrivate {
                    MailResultsBar(
                        fraction: row.fraction,
                        tint: row.tone == "accent" ? Theme.Color.business : Theme.Color.primary600
                    )
                }
            }
            .accessibilityElement(children: .combine)
        default:
            // A kind this app doesn't know yet.
            EmptyView()
        }
    }

    private var words: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s3))
        return layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.label)
                    .scaledFont(14, weight: row.isStrong ? .semibold : .regular)
                    .foregroundStyle(Theme.Color.appText)
                if let sub = row.sub {
                    Text(sub)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(row.value)
                .scaledFont(15, weight: row.isPrivate ? .medium : row.isStrong ? .bold : .semibold)
                .monospacedDigit()
                .foregroundStyle(row.isPrivate ? Theme.Color.appTextMuted : MailResultsStyle.ink(row.kind == "line" ? row.tone : nil))
                .fixedSize()
        }
    }
}

/// This campaign beside the chosen ones: a column each, or one under the other at the largest text sizes.
@MainActor
private struct MailResultsTable: View {
    let table: CampaignResultsPageDTO.Table
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach(Array(table.columns.enumerated()), id: \.offset) { column, name in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name)
                            .scaledFont(14, weight: .bold)
                            .foregroundStyle(Theme.Color.appText)
                        ForEach(table.rows, id: \.label) { line in
                            Text("\(line.label): \(value(line, column).value)")
                                .scaledFont(14)
                                .foregroundStyle(Theme.Color.appText)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        } else {
            Grid(alignment: .topTrailing, horizontalSpacing: Spacing.s2, verticalSpacing: 10) {
                GridRow(alignment: .bottom) {
                    Text(table.heading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ForEach(Array(table.columns.enumerated()), id: \.offset) { _, name in
                        Text(name)
                            .lineLimit(3)
                            .multilineTextAlignment(.trailing)
                            .frame(width: columnWidth, alignment: .bottomTrailing)
                    }
                }
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
                ForEach(table.rows, id: \.label) { line in
                    GridRow {
                        Text(line.label)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityLabel(spoken(line))
                        ForEach(Array(table.columns.enumerated()), id: \.offset) { column, _ in
                            cell(value(line, column))
                                .accessibilityHidden(true)
                        }
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("mailResults.compare")
        }
    }

    /// Three campaigns share the row with their labels; two have more room each.
    private var columnWidth: CGFloat {
        table.columns.count > 2 ? 66 : 92
    }

    private func value(_ line: CampaignResultsPageDTO.Table.Line, _ column: Int) -> CampaignResultsPageDTO.Table.Value {
        line.values.indices.contains(column) ? line.values[column] : .init(value: "\u{2013}", isPrivate: false)
    }

    private func cell(_ value: CampaignResultsPageDTO.Table.Value) -> some View {
        Text(value.value)
            .scaledFont(value.isPrivate ? 12 : 14, weight: value.isPrivate ? .medium : .semibold)
            .monospacedDigit()
            .foregroundStyle(value.isPrivate ? Theme.Color.appTextMuted : Theme.Color.appText)
            .multilineTextAlignment(.trailing)
            .frame(width: columnWidth, alignment: .topTrailing)
    }

    /// "Opened: This one 62, Free cookie Friday 51".
    private func spoken(_ line: CampaignResultsPageDTO.Table.Line) -> String {
        let parts = table.columns.enumerated().map { column, name in "\(name) \(value(line, column).value)" }
        return "\(line.label): \(parts.joined(separator: ", "))"
    }
}

// MARK: - Choosing what to compare with

/// "Choose campaigns to compare": the earlier coupons this one can stand beside, up to `most` of them (or none).
@MainActor
struct MailResultsComparePicker: View {
    let title: String
    let choices: [CampaignResultsPageDTO.Choice]
    let most: Int
    /// Puts them beside this one; false when that couldn't be read.
    let onChoose: @MainActor ([String]) async -> Bool

    @State private var picked: [String]
    @State private var isComparing = false
    @State private var failed = false
    @Environment(\.dismiss) private var dismiss

    init(title: String, choices: [CampaignResultsPageDTO.Choice], most: Int, onChoose: @escaping @MainActor ([String]) async -> Bool) {
        self.title = title
        self.choices = choices
        self.most = most
        self.onChoose = onChoose
        _picked = State(initialValue: choices.filter(\.chosen).map(\.id))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Compare", onBack: { dismiss() }, backCloses: true, action: nil)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    MailOffersCard(identifier: "mailResults.picker.list") {
                        Text("\(most == 1 ? "Choose a campaign" : "Choose up to \(most)") to put beside \u{201C}\(title)\u{201D}.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        VStack(spacing: Spacing.s0) {
                            ForEach(choices) { row($0) }
                        }
                    }
                    PrimaryButton(title: picked.isEmpty ? "Compare with none" : "Compare these", isLoading: isComparing) {
                        await compare()
                    }
                    .accessibilityIdentifier("mailResults.picker.compare")
                    if failed {
                        MailOffersNoteLine(
                            icon: .alertCircle, text: "Couldn\u{2019}t compare those just now. Try again.", color: Theme.Color.error
                        )
                    }
                    MailOffersNoteLine(icon: .info, text: "Coupons compare with coupons. Postcards and notes have nothing to redeem.")
                }
                .padding(Spacing.s4)
            }
        }
        .background(Theme.Color.appBg)
        .keepsTypedWords(false, isBusy: isComparing)
        .closesOnEscape(enabled: !isComparing) { dismiss() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailResults.picker")
    }

    private func row(_ choice: CampaignResultsPageDTO.Choice) -> some View {
        let isOn = picked.contains(choice.id)
        let isFull = !isOn && picked.count >= most
        return Button {
            if isOn { picked.removeAll { $0 == choice.id } } else if !isFull { picked.append(choice.id) }
        } label: {
            VStack(spacing: Spacing.s0) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                HStack(spacing: Spacing.s3) {
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(isOn ? Theme.Color.businessSolid : Theme.Color.appSurface)
                        .frame(width: 22, height: 22)
                        .overlay {
                            if isOn {
                                Icon(.check, size: 15, strokeWidth: 3, color: Theme.Color.appTextInverse)
                            } else {
                                RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                                    .stroke(Theme.Color.appBorderStrong, lineWidth: 1.5)
                            }
                        }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(choice.name)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text(choice.line)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s0)
                }
                .padding(.vertical, 10)
                .frame(minHeight: 56)
            }
            .opacity(isFull ? 0.5 : 1)
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.sm)
        }
        .buttonStyle(.plain)
        .disabled(isFull || isComparing)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(choice.name), \(choice.line)")
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("mailResults.pick.\(choice.id)")
    }

    private func compare() async {
        guard !isComparing else { return }
        isComparing = true
        failed = false
        let worked = await onChoose(picked)
        isComparing = false
        if worked { dismiss() } else { failed = true }
    }
}

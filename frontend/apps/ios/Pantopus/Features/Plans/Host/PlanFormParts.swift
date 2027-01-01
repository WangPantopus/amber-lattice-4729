//
//  PlanFormParts.swift
//  Pantopus
//
//  The composer's form parts (plans.css "forms"): a labelled field, the
//  48 pt input, the bordered form card, date rows, the segmented control
//  and a switch row.
//

import SwiftUI

/// An upper-case label over its content; `locked` adds the lock (private fields).
struct PlanFormField<Content: View>: View {
    let label: String
    var locked = false
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: 6) {
                if locked { Icon(.lock, size: 14, color: Theme.Color.appTextSecondary) }
                Text.planOverline(label)
            }
            content()
        }
    }
}

/// The board's text input: 48 pt, strong border, 8 pt corners.
struct PlanTextInput: View {
    let placeholder: String
    @Binding var text: String
    var multiline = false
    var limit = 120
    var identifier: String?
    /// What VoiceOver calls the field once it has text (the placeholder goes then).
    var label: String?

    @FocusState private var isFocused: Bool

    var body: some View {
        Group {
            if multiline {
                TextField(placeholder, text: $text, axis: .vertical)
                    .lineLimit(3...8)
                    .frame(minHeight: 54, alignment: .topLeading)
            } else {
                TextField(placeholder, text: $text)
            }
        }
        .focused($isFocused)
        .planFont(.body)
        .foregroundStyle(Theme.Color.appText)
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 48)
        // A tap anywhere in the box types in the field, not only on its line of text.
        .typesInFieldOnTap($isFocused)
        .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
        .onChange(of: text) { _, new in
            if new.count > limit { text = String(new.prefix(limit)) }
        }
        .accessibilityLabel(label ?? placeholder)
        .accessibilityIdentifier(identifier ?? placeholder)
    }
}

/// A bordered white card holding rows.
struct PlanFormCard<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 0, content: content)
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s1)
            .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.appSurface))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

extension View {
    /// A row's words in a card with a margin of its own: what marks it, while the pointer is over it and while it is
    /// open beside the list, reaches a little past the words. The words stay where they are.
    func planRowInCard(isOpen: Bool = false) -> some View {
        padding(.horizontal, Spacing.s2)
            .background {
                if isOpen { RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.primary100) }
            }
            .pointerRowHover(cornerRadius: Radii.md)
            .padding(.horizontal, -Spacing.s2)
    }
}

/// "Starts  Sun, Oct 18 · 1:25 PM" with the system picker.
struct PlanDateRow: View {
    let label: String
    @Binding var date: Date
    let components: DatePickerComponents
    let range: ClosedRange<Date>
    /// The month with the day is open (`PlanMonthBesideTimes`): the row says the day and asks for the time.
    var hasMonth = false

    var body: some View {
        DatePicker(selection: $date, in: range, displayedComponents: hasMonth ? .hourAndMinute : components) {
            PlanDateLabel(text: label, day: hasMonth ? date : nil).foregroundStyle(Theme.Color.appText)
        }
        .id(hasMonth)
        .tint(Theme.Color.primary700)
        .padding(.vertical, Spacing.s2)
        .frame(minHeight: 52)
    }
}

/// The board's segmented control: a sunken track, the chosen segment raised.
struct PlanSegmented<Value: Hashable>: View {
    let options: [(Value, String)]
    @Binding var selection: Value
    let label: String
    /// Test ids, one per option in order (Plans with businesses' filter and "Who gets in").
    var identifiers: [String]?
    /// A glyph before an option's words, one per option in order (Where's "Online", board Details).
    var icons: [PantopusIcon?]?

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(spacing: 3) { segments }
            } else {
                HStack(spacing: 3) { segments }
            }
        }
        .padding(3)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.Color.appSurfaceSunken))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    private var segments: some View {
        ForEach(Array(options.enumerated()), id: \.offset) { index, option in
            let isOn = option.0 == selection
            Button { selection = option.0 } label: {
                HStack(spacing: 6) {
                    if let icon = icons.flatMap({ $0.indices.contains(index) ? $0[index] : nil }) {
                        Icon(icon, size: 14, color: isOn ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    }
                    Text(option.1)
                }
                .planFont(.smallStrong)
                .foregroundStyle(isOn ? Theme.Color.appText : Theme.Color.appTextSecondary)
                .lineLimit(2)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 38)
                .background(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(isOn ? Theme.Color.appSurface : Color.clear)
                        .shadow(color: .black.opacity(isOn ? 0.06 : 0), radius: 3, x: 0, y: 2)
                )
                .contentShape(Rectangle())
                .pointerRowHover(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(option.1)
            .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
            .planIdentifier(identifiers.flatMap { $0.indices.contains(index) ? $0[index] : nil })
        }
    }
}

extension View {
    /// A test id when there is one; nothing otherwise.
    @ViewBuilder
    func planIdentifier(_ id: String?) -> some View {
        if let id { accessibilityIdentifier(id) } else { self }
    }
}

/// A title, a line under it, and a switch.
struct PlanSwitchRow: View {
    let title: String
    let subtitle: String
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            VStack(alignment: .leading, spacing: 0) {
                Text(title).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                Text(subtitle).planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .tint(Theme.Color.successSolid)
    }
}

/// "How people get in": the options for this kind and place, plus "Also let
/// in people I've hosted" where it applies.
struct PlanApprovalOptions: View {
    @Bindable var model: PlanComposerModel

    var body: some View {
        PlanFormCard {
            if model.kind == .playdate {
                optionRow(title: "You approve each family", subtitle: "Always on for playdates", selected: true, locked: true) {}
            } else {
                ForEach(Array(model.approvalOptions.enumerated()), id: \.element) { index, option in
                    if index > 0 { Divider().overlay(Theme.Color.appBorder) }
                    optionRow(
                        title: title(option),
                        subtitle: subtitle(option),
                        selected: model.approval == option,
                        locked: false
                    ) { model.approval = option }
                }
                if model.kind != .pickupGame {
                    Divider().overlay(Theme.Color.appBorder)
                    Button { model.alsoHostedBefore.toggle() } label: {
                        HStack(spacing: Spacing.s3) {
                            PlanCheckbox(isOn: model.alsoHostedBefore)
                            VStack(alignment: .leading, spacing: 0) {
                                Text("Also let in people I've hosted").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                                Text("They get in right away, until the spots fill").planFont(.small)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                        .planRowInCard()
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(model.alsoHostedBefore ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("planAlsoHosted")
                }
            }
        }
    }

    private func title(_ option: PlanApproval) -> String {
        switch option {
        case .approveEach: "I approve each person"
        case .verifiedAuto: "People with a verified address get in right away"
        case .anyoneNearby: "Anyone nearby gets in right away"
        }
    }

    private func subtitle(_ option: PlanApproval) -> String? {
        switch option {
        case .approveEach: model.whereKind == .home ? "Always on for plans at your place" : nil
        case .verifiedAuto: "Others ask, and you approve"
        case .anyoneNearby: "Until the spots fill"
        }
    }

    private func optionRow(title: String, subtitle: String?, selected: Bool, locked: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                    if let subtitle { Text(subtitle).planFont(.small).foregroundStyle(Theme.Color.appTextSecondary) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if locked {
                    Icon(.lock, size: 18, color: Theme.Color.appTextSecondary)
                } else if selected {
                    Icon(.check, size: 22, strokeWidth: 2.6, color: Theme.Color.primary600)
                }
            }
            .padding(.vertical, 10)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
            .planRowInCard()
        }
        .buttonStyle(.plain)
        .disabled(locked)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

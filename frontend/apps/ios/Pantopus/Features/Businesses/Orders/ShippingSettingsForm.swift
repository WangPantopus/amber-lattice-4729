//
//  ShippingSettingsForm.swift
//  Pantopus
//
//  The shop's own answers on the shipping page: on or off with the reason, what it costs, how soon it leaves, the items it
//  ships and when shipping is free.
//

import SwiftUI

@MainActor
struct ShippingSettingsForm: View {
    let model: ShippingSettingsModel
    var focus: FocusState<ShippingSettingsField?>.Binding
    let onChooseItems: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            switchRow
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            notes
            Group {
                pair
                items
                small("""
                Business days are Monday to Friday, counted from when you accept the order. A big item can cost more to ship: \
                add that where you choose your items. Buyers always see it, also when shipping is free.
                """)
                .padding(.top, -Spacing.s2)
                freeFrom
            }
            .disabled(model.isSaving)
        }
        .deliverySettingsCard()
    }

    // MARK: - On or off

    private var switchRow: some View {
        Toggle(isOn: Binding(
            get: { model.draft.amounts.isOn },
            set: { on in model.change(.enabled) { $0.amounts.isOn = on } }
        )) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Shipping")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                small("You send it by a carrier, within \(model.saved?.state ?? "your state")")
            }
        }
        .tint(Theme.Color.successSolid)
        .disabled(!model.canSwitch || model.isSaving)
        .accessibilityHint(model.switchNote ?? "")
        .accessibilityIdentifier("shippingSettings.on")
        .id(ShippingSettingsField.enabled)
    }

    @ViewBuilder private var notes: some View {
        if let note = model.switchNote {
            Text(note)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .accessibilityIdentifier("shippingSettings.whyNot")
        }
        if model.canEdit, !model.canEditMoney {
            small("""
            You can change when it leaves and what you ship. Only someone who manages the money can change prices or turn this \
            on.
            """)
            .accessibilityIdentifier("shippingSettings.noMoney")
        }
    }

    // MARK: - The boxes

    /// Two beside each other, as delivery's are; under each other at the accessibility text sizes.
    private var pair: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s4))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
        return layout {
            charge.frame(maxWidth: .infinity, alignment: .leading)
            leaves.frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var charge: some View {
        labelled(.fee, "You charge") {
            box(.fee, "You charge", placeholder: "$0.00", text: \.fee)
        }
    }

    private var leaves: some View {
        let words = Self.days(model.draft.days)
        return labelled(.days, "Leaves within") {
            Menu {
                Picker("Leaves within", selection: Binding(
                    get: { model.draft.days },
                    set: { days in model.change(.days) { $0.days = days } }
                )) {
                    ForEach(1...10, id: \.self) { days in Text(Self.days(days)).tag(days) }
                }
            } label: {
                DeliverySettingsChoice(words: words, icon: .chevronDown)
            }
            .disabled(!model.canEdit)
            .accessibilityLabel("Leaves within: \(words)")
            .accessibilityIdentifier("shippingSettings.days")
        }
    }

    private static func days(_ count: Int) -> String {
        "\(count) business \(count == 1 ? "day" : "days")"
    }

    private var items: some View {
        let words = shippedWords
        let none = model.saved?.items == nil ? "Choose items" : "None yet"
        return VStack(alignment: .leading, spacing: 6) {
            label("Items you ship")
            Button { onChooseItems() } label: {
                DeliverySettingsChoice(words: words, nothing: none, icon: .chevronRight)
            }
            .buttonStyle(.plain)
            .disabled(model.saved?.canChooseItems != true)
            .accessibilityLabel("Items you ship: \(words ?? none)")
            .accessibilityIdentifier("shippingSettings.items")
        }
    }

    private var shippedWords: String? {
        guard let items = model.saved?.items, items.brought > 0 else { return nil }
        return items.brought == items.orderable ? "All \(items.orderable)" : "\(items.brought) of \(items.orderable)"
    }

    private func label(_ words: String) -> some View {
        Text(words)
            .scaledFont(13, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityHidden(true)
    }

    private func labelled(
        _ field: ShippingSettingsField,
        _ words: String,
        @ViewBuilder content: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            label(words)
            content()
            problem(field)
        }
        .id(field)
    }

    private func box(
        _ field: ShippingSettingsField,
        _ name: String,
        placeholder: String,
        text: WritableKeyPath<DeliverySettingsDraft, String>
    ) -> some View {
        TextField(placeholder, text: Binding(
            get: { model.draft.amounts[keyPath: text] },
            set: { new in model.change(field) { $0.amounts[keyPath: text] = new } }
        ))
        .keyboardType(.decimalPad)
        .focused(focus, equals: field)
        .accessibilityLabel([name, model.said(field).map { "error: \($0)" }].compactMap { $0 }.joined(separator: ", "))
        .accessibilityIdentifier("shippingSettings.\(field.rawValue)")
        .scaledFont(16)
        .foregroundStyle(model.mayChange(field) ? Theme.Color.appText : Theme.Color.appTextSecondary)
        .deliverySettingsBox(isWrong: model.said(field) != nil, isFocused: focus.wrappedValue == field)
        .typesInFieldOnTap()
        .disabled(!model.mayChange(field))
    }

    @ViewBuilder private func problem(_ field: ShippingSettingsField) -> some View {
        if let words = model.said(field) {
            Text(words)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("shippingSettings.\(field.rawValue).problem")
        }
    }

    private func small(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: - When it is free

    private var freeFrom: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Free shipping from")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            EditBusinessFlowLayout(spacing: Spacing.s2) {
                ForEach(DeliverySettingsDraft.lines, id: \.self) { cents in chip(.from(cents), "$\(cents / 100)") }
                chip(.never, "Never")
                chip(.other, "Other")
            }
            if model.draft.amounts.line == .other {
                box(.line, "Free shipping from, another amount", placeholder: "$60.00", text: \.other)
                    .frame(maxWidth: 200)
            }
            problem(.line)
            small("We count your prices after specials, before coupons and rewards.")
        }
        .id(ShippingSettingsField.line)
    }

    private func chip(_ line: DeliverySettingsDraft.Line, _ label: String) -> some View {
        FreeLineChip(label: label, isChosen: model.draft.amounts.line == line, isEnabled: model.canEditMoney) {
            model.change(.line) { $0.amounts.line = line }
        }
        .accessibilityLabel("Free shipping from: \(label)")
        .accessibilityIdentifier("shippingSettings.line.\(label)")
    }
}

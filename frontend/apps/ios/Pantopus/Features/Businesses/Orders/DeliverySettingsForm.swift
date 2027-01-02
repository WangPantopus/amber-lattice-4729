//
//  DeliverySettingsForm.swift
//  Pantopus
//
//  The shop's own answers on the delivery page: on or off with the reason, what it costs, how far, when, the notice, the
//  items it brings, when it is free, and whether every order is sealed.
//

import SwiftUI

@MainActor
struct DeliverySettingsForm: View {
    let model: DeliverySettingsModel
    var focus: FocusState<DeliverySettingsField?>.Binding
    let onChooseItems: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// How long before its time an order has to be in, in minutes: an hour to a week.
    private static let notices = [60, 120, 240, 720, 1440, 2880, 4320, 5760, 7200, 10080]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            switchRow
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            notes
            Group {
                pair { charge } and: { distance }
                pair { smallest } and: { days }
                if model.showsDays { DeliveryDaysEditor(model: model) }
                pair { notice } and: { items }
                small("""
                Miles are counted in a straight line from your shop. Least notice is how long before its time an order has \
                to be in.
                """)
                .padding(.top, -Spacing.s2)
                freeFrom
            }
            .disabled(model.isSaving)
            if model.saved?.knowsSeal == true { seal }
        }
        .deliverySettingsCard()
    }

    // MARK: - On or off

    private var switchRow: some View {
        Toggle(isOn: Binding(get: { model.draft.isOn }, set: { on in model.change(.enabled) { $0.isOn = on } })) {
            VStack(alignment: .leading, spacing: 1) {
                Text("Local delivery")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                small("You or your staff bring it")
            }
        }
        .tint(Theme.Color.successSolid)
        .disabled(!model.canSwitch || model.isSaving)
        .accessibilityHint(model.switchNote ?? "")
        .accessibilityIdentifier("deliverySettings.on")
        .id(DeliverySettingsField.enabled)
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
                .accessibilityIdentifier("deliverySettings.whyNot")
        }
        if model.canEdit, !model.canEditMoney {
            small("You can change how far and when. Only someone who manages the money can change prices or turn this on.")
                .accessibilityIdentifier("deliverySettings.noMoney")
        }
    }

    // MARK: - The boxes

    /// Two beside each other, as drawn; under each other at the accessibility text sizes.
    private func pair(@ViewBuilder _ first: () -> some View, @ViewBuilder and second: () -> some View) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s4))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
        return layout {
            first().frame(maxWidth: .infinity, alignment: .leading)
            second().frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var charge: some View {
        typed(.fee, "You charge", placeholder: "$0.00", text: \.fee)
    }

    private var distance: some View {
        typed(.miles, "As far as", placeholder: "", text: \.miles, keyboard: .numberPad, unit: "miles")
    }

    private var smallest: some View {
        typed(.least, "Smallest order", placeholder: "None", text: \.least)
    }

    private var days: some View {
        labelled(.times, "Days") {
            let words = DeliverySettingsWords.days(model.draft.times)
            Button { model.showsDays.toggle() } label: {
                DeliverySettingsChoice(words: words, nothing: "Choose days", icon: model.showsDays ? .chevronUp : .chevronDown)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Days: \(words ?? "none chosen")")
            .accessibilityHint(model.showsDays ? "Closes the days" : "Opens the days")
            .accessibilityIdentifier("deliverySettings.days")
        }
    }

    private var notice: some View {
        labelled(.notice, "Least notice") {
            Menu {
                Picker("Least notice", selection: Binding(
                    get: { model.draft.notice },
                    set: { minutes in model.change(.notice) { $0.notice = minutes } }
                )) {
                    // What is set elsewhere stays a choice here.
                    ForEach(Set(Self.notices + [model.draft.notice]).sorted(), id: \.self) { minutes in
                        Text(ScheduledPickupSection.length(minutes)).tag(minutes)
                    }
                }
            } label: {
                DeliverySettingsChoice(words: ScheduledPickupSection.length(model.draft.notice), icon: .chevronDown)
            }
            .disabled(!model.canEdit)
            .accessibilityLabel("Least notice: \(ScheduledPickupSection.length(model.draft.notice))")
            .accessibilityIdentifier("deliverySettings.notice")
        }
    }

    private var items: some View {
        labelled(.items, "Items you bring") {
            Button { onChooseItems() } label: {
                DeliverySettingsChoice(words: broughtWords, nothing: noItems, icon: .chevronRight)
            }
            .buttonStyle(.plain)
            .disabled(model.saved?.canChooseItems != true)
            .accessibilityLabel("Items you bring: \(broughtWords ?? noItems)")
            .accessibilityIdentifier("deliverySettings.items")
        }
    }

    private var broughtWords: String? {
        guard let items = model.saved?.items, items.brought > 0 else { return nil }
        return items.brought == items.orderable ? "All \(items.orderable)" : "\(items.brought) of \(items.orderable)"
    }

    private var noItems: String {
        model.saved?.items == nil ? "Choose items" : "None yet"
    }

    private func labelled(
        _ field: DeliverySettingsField,
        _ label: String,
        @ViewBuilder content: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityHidden(true)
            content()
            problem(field)
        }
        .id(field)
    }

    private func typed(
        _ field: DeliverySettingsField,
        _ label: String,
        placeholder: String,
        text: WritableKeyPath<DeliverySettingsDraft, String>,
        keyboard: UIKeyboardType = .decimalPad,
        unit: String? = nil
    ) -> some View {
        labelled(field, label) {
            box(field, label, placeholder: placeholder, text: text, keyboard: keyboard, unit: unit)
        }
    }

    private func box(
        _ field: DeliverySettingsField,
        _ label: String,
        placeholder: String,
        text: WritableKeyPath<DeliverySettingsDraft, String>,
        keyboard: UIKeyboardType = .decimalPad,
        unit: String? = nil
    ) -> some View {
        let isWrong = model.said(field) != nil
        return HStack(spacing: Spacing.s1) {
            TextField(placeholder, text: Binding(
                get: { model.draft[keyPath: text] },
                set: { new in model.change(field) { $0[keyPath: text] = new } }
            ))
            .keyboardType(keyboard)
            .focused(focus, equals: field)
            .accessibilityLabel([label, unit.map { "in \($0)" }, model.said(field).map { "error: \($0)" }].compactMap { $0 }
                .joined(separator: ", "))
            .accessibilityIdentifier("deliverySettings.\(field.rawValue)")
            if let unit {
                Text(unit)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize()
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        .scaledFont(16)
        .foregroundStyle(model.mayChange(field) ? Theme.Color.appText : Theme.Color.appTextSecondary)
        .deliverySettingsBox(isWrong: isWrong, isFocused: focus.wrappedValue == field)
        .typesInFieldOnTap()
        .disabled(!model.mayChange(field))
    }

    @ViewBuilder private func problem(_ field: DeliverySettingsField) -> some View {
        if let words = model.said(field) {
            Text(words)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("deliverySettings.\(field.rawValue).problem")
        }
    }

    private func small(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - When it is free, and the seal

private extension DeliverySettingsForm {
    var freeFrom: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Free delivery from")
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            EditBusinessFlowLayout(spacing: Spacing.s2) {
                ForEach(DeliverySettingsDraft.lines, id: \.self) { cents in chip(.from(cents), "$\(cents / 100)") }
                chip(.never, "Never")
                chip(.other, "Other")
            }
            if model.draft.line == .other {
                box(.line, "Free delivery from, another amount", placeholder: "$60.00", text: \.other)
                    .frame(maxWidth: 200)
            }
            problem(.line)
            small("We count your prices after specials, before coupons and rewards.")
        }
        .id(DeliverySettingsField.line)
    }

    func chip(_ line: DeliverySettingsDraft.Line, _ label: String) -> some View {
        FreeLineChip(label: label, isChosen: model.draft.line == line, isEnabled: model.canEditMoney) {
            model.change(.line) { $0.line = line }
        }
        .accessibilityLabel("Free delivery from: \(label)")
        .accessibilityIdentifier("deliverySettings.line.\(label)")
    }

    var seal: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Rectangle()
                .fill(Theme.Color.appBorder)
                .frame(height: 1)
                .padding(.bottom, Spacing.s2)
            Toggle(isOn: Binding(get: { model.draft.seals }, set: { on in model.change(.seal) { $0.seals = on } })) {
                Text("Seal every delivery")
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.successSolid)
            .disabled(!model.canEdit || model.isSaving)
            .accessibilityIdentifier("deliverySettings.seal")
            small("""
            An order leaves only with a photo of what\u{2019}s in it and the number of its seal. At the door whoever brings it \
            says whether the seal is unbroken. Your customer sees both. You need numbered seals or bags for it. This counts at \
            once, also for orders that haven\u{2019}t left yet.
            """)
            problem(.seal)
        }
        .id(DeliverySettingsField.seal)
    }
}

/// Which days, and between when. Each day once.
@MainActor
private struct DeliveryDaysEditor: View {
    let model: DeliverySettingsModel
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            ForEach(DeliverySettingsWords.week, id: \.day) { day in
                Toggle(day.name, isOn: Binding(get: { hours(day.day) != nil }, set: { set(day.day, on: $0) }))
                    .scaledFont(15, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
                    .tint(Theme.Color.successSolid)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("deliverySettings.day.\(day.day)")
                if hours(day.day) != nil {
                    // Under each other at the largest text sizes, where the two are wider than a phone.
                    let layout = typeSize.isAccessibilitySize
                        ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
                        : AnyLayout(HStackLayout(spacing: Spacing.s2))
                    layout {
                        picker(day, \.from, "from")
                        Text("to")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityHidden(true)
                        picker(day, \.to, "until")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, Spacing.s2)
                }
            }
        }
        .disabled(!model.canEdit)
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    private func hours(_ day: Int) -> DeliveryHoursDTO? {
        model.draft.times.first { $0.day == day }
    }

    /// A new day starts with the hours of the one before it.
    private func set(_ day: Int, on: Bool) {
        model.change(.times) { draft in
            let last = draft.times.last
            draft.times.removeAll { $0.day == day }
            if on { draft.times.append(DeliveryHoursDTO(day: day, from: last?.from ?? "11:00", to: last?.to ?? "13:00")) }
        }
    }

    private func picker(
        _ day: (day: Int, name: String),
        _ end: WritableKeyPath<DeliveryHoursDTO, String>,
        _ word: String
    ) -> some View {
        DatePicker(
            "\(day.name), \(word)",
            selection: Binding(
                get: { DeliverySettingsWords.date(hours(day.day)?[keyPath: end] ?? "11:00") },
                set: { new in
                    model.change(.times) { draft in
                        guard let at = draft.times.firstIndex(where: { $0.day == day.day }) else { return }
                        draft.times[at][keyPath: end] = DeliverySettingsWords.time(new)
                    }
                }
            ),
            displayedComponents: .hourAndMinute
        )
        .labelsHidden()
        .environment(\.timeZone, .gmt)
        .accessibilityIdentifier("deliverySettings.day.\(day.day).\(word)")
    }
}

/// One of the amounts from which delivery, or shipping, is free.
@MainActor
struct FreeLineChip: View {
    let label: String
    let isChosen: Bool
    let isEnabled: Bool
    let action: @MainActor () -> Void

    var body: some View {
        Button {
            Keyboard.close()
            action()
        } label: {
            Text(label)
                .scaledFont(14, weight: .bold)
                .foregroundStyle(isChosen ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(isChosen ? Theme.Color.businessSolid : Theme.Color.appSurface, in: Capsule())
                .overlay(Capsule().stroke(isChosen ? Theme.Color.businessSolid : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift()
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
        .opacity(isEnabled ? 1 : 0.6)
        .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
    }
}

/// A box that opens something, with what is chosen in it.
@MainActor
struct DeliverySettingsChoice: View {
    let words: String?
    var nothing = ""
    let icon: PantopusIcon

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Text(words ?? nothing)
                .scaledFont(16)
                .foregroundStyle(words == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
            Icon(icon, size: 14, color: Theme.Color.appTextMuted)
                .accessibilityHidden(true)
        }
        .deliverySettingsBox()
        .pointerCardHover()
        .contentShape(Rectangle())
    }
}

extension View {
    /// The box a field, or a button that opens something, is drawn in.
    func deliverySettingsBox(isWrong: Bool = false, isFocused: Bool = false) -> some View {
        padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(
                        isWrong ? Theme.Color.error : isFocused ? Theme.Color.business : Theme.Color.appBorder,
                        lineWidth: isFocused ? 2 : 1
                    )
            )
    }
}

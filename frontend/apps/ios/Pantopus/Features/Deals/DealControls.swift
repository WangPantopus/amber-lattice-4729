//
//  DealControls.swift
//  Pantopus
//
//  What the deal agent's sheets are filled in with: the bar with its close, a row that takes an amount, a row to tick, one
//  of a few beside each other, and a number with a minus and a plus.
//

import SwiftUI

/// A sheet's own bar: its title, and Back to the page before or a close.
struct DealSheetBar: View {
    let title: String
    var isBusy = false
    /// Where the sheet has more than one page: back to the first.
    var onBack: (() -> Void)?
    let onClose: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s1) {
            if let onBack {
                button(.chevronLeft, label: "Back", identifier: "deal.sheet.back", action: onBack)
            }
            Text(title)
                .scaledFont(typeSize.isAccessibilitySize ? 17 : 19, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, onBack == nil ? Spacing.s4 : 0)
            button(.x, label: "Close", identifier: "deal.sheet.close", action: onClose)
        }
        .padding(.horizontal, Spacing.s1)
        .padding(.top, Spacing.s4)
        .padding(.bottom, Spacing.s2)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .background(Theme.Color.appBg)
    }

    private func button(_ icon: PantopusIcon, label: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: icon == .x ? 20 : 24, strokeWidth: 2.2, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(isBusy)
        .opacity(isBusy ? 0.4 : 1)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

/// A label with an amount to type at its end.
struct DealAmountRow: View {
    let label: String
    /// What an empty one reads: "None".
    var placeholder = "0"
    @Binding var text: String
    var wholeOnly = false
    var isStrong = false
    /// What stands after the number: "/ hour".
    var unit: String?
    var prefix = "$"
    var problem: String?
    let identifier: String
    @FocusState private var isTyping: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.s3))
        VStack(alignment: .leading, spacing: 2) {
            layout {
                Text(label)
                    .scaledFont(isStrong ? 17 : 15, weight: isStrong ? .bold : .regular)
                    .foregroundStyle(isStrong ? Theme.Color.primaryInkStrong : Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true)
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    if !text.isEmpty || isTyping, !prefix.isEmpty { words(prefix) }
                    // A placeholder keeps its own width under a shorter number, so it goes once one is there.
                    // While it is typed in, the sign stands before it already.
                    TextField(text.isEmpty ? isTyping ? "0" : placeholder : "", text: $text)
                        .keyboardType(wholeOnly ? .numberPad : .decimalPad)
                        .scaledFont(isStrong ? 17 : 15, weight: isStrong ? .bold : .semibold)
                        .foregroundStyle(isStrong ? Theme.Color.primaryInkStrong : Theme.Color.appText)
                        .monospacedDigit()
                        .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
                        .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: false)
                        .focused($isTyping)
                        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { note in
                            // An amount is typed over, not into: a tap left of its digits would put "80" in front of "70".
                            guard !text.isEmpty, let field = note.object as? UITextField, field.text == text,
                                  [.numberPad, .decimalPad].contains(field.keyboardType) else { return }
                            Task { @MainActor in field.selectAll(nil) }
                        }
                        .onChange(of: text) { _, now in
                            let clean = DealMoney.clean(String(now.prefix(9)), wholeOnly: wholeOnly)
                            if clean != now { text = clean }
                        }
                        .accessibilityLabel(unit.map { label.contains("hour") ? label : "\(label)\($0)" } ?? label)
                        .accessibilityIdentifier(identifier)
                    if !text.isEmpty || isTyping, let unit { words(unit).padding(.leading, 2) }
                    // It can be typed in, as a chevron says that a row opens.
                    Icon(.pencil, size: 13, strokeWidth: 2.2, color: Theme.Color.appTextMuted)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
                        .padding(.leading, Spacing.s2)
                        .opacity(isTyping ? 0 : 1)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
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
        .typesInFieldOnTap($isTyping)
    }

    private func words(_ text: String) -> some View {
        Text(text)
            .scaledFont(isStrong ? 17 : 15, weight: isStrong ? .bold : .semibold)
            .foregroundStyle(isStrong ? Theme.Color.primaryInkStrong : Theme.Color.appText)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// One of several that can be on together.
struct DealTickRow: View {
    let title: String
    let isOn: Bool
    /// Its time hasn't come.
    var rests = false
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(isOn ? Theme.Color.primarySolid : Color.clear)
                    .overlay(
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .strokeBorder(isOn ? Color.clear : Theme.Color.appBorderStrong, lineWidth: 1.5)
                    )
                    .overlay { if isOn { Icon(.check, size: 14, strokeWidth: 3, color: Theme.Color.appTextInverse) } }
                    .frame(width: 22, height: 22)
                    .accessibilityHidden(true)
                Text(title)
                    .scaledFont(15)
                    .foregroundStyle(rests ? Theme.Color.appTextSecondary : Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(DealRestingStyle())
        .disabled(rests)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}

/// A row that has to wait is gray and can be read: the plain style would make it paler still.
struct DealRestingStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.6 : 1)
    }
}

/// One of a few, side by side; one under the other where the words are large.
struct DealSegments<Choice: Hashable>: View {
    let choices: [Choice]
    @Binding var chosen: Choice
    let identifier: String
    /// What it is a choice of, read out with each of them, where more than one row has the same choices.
    var about: String?
    let label: (Choice) -> String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize >= .accessibility1
            ? AnyLayout(VStackLayout(spacing: 3))
            : AnyLayout(HStackLayout(spacing: 3))
        layout {
            ForEach(choices, id: \.self) { choice in
                let isOn = choice == chosen
                Button { chosen = choice } label: {
                    Text(label(choice))
                        .scaledFont(14, weight: isOn ? .semibold : .regular)
                        .foregroundStyle(isOn ? Theme.Color.primaryInkStrong : Theme.Color.appText)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, Spacing.s1)
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .background {
                            if isOn {
                                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                    .fill(Theme.Color.appSurface)
                                    .shadow(color: Theme.Color.appText.opacity(0.12), radius: 2, y: 1)
                            }
                        }
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityLabel([about, label(choice)].compactMap(\.self).joined(separator: ": "))
                .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
            }
        }
        .padding(3)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

/// A number that goes up and down in steps, with its words between the two buttons.
struct DealStepper: View {
    let label: String
    @Binding var value: Int
    let range: ClosedRange<Int>
    var step = 1
    /// A row of its own says its name; one that opened under a row has it above.
    var saysName = false
    let identifier: String
    let text: (Int) -> String

    var body: some View {
        Stepper(value: $value, in: range, step: step) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                if saysName { Text(label).scaledFont(15).frame(maxWidth: .infinity, alignment: .leading) }
                Text(text(value))
                    .scaledFont(15, weight: .semibold)
                    .monospacedDigit()
            }
            .foregroundStyle(Theme.Color.appText)
        }
        .padding(.top, saysName ? Spacing.s3 : 0)
        .padding(.bottom, Spacing.s3)
        .accessibilityLabel(label)
        .accessibilityValue(text(value))
        .accessibilityIdentifier(identifier)
    }
}

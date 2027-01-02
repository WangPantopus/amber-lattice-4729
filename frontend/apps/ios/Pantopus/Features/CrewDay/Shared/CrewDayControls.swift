//
//  CrewDayControls.swift
//  Pantopus
//
//  What a person picks, types and presses on Crew Day's screens.
//

import SwiftUI

/// An action as the server sends it: its words and its weight.
struct CrewDayActionButton: View {
    let action: CrewDayActionDTO
    var busy: String?
    /// False while something else on the page has to be answered first: one main button at a time.
    var mayBeMain = true
    let perform: @MainActor () -> Void

    var body: some View {
        switch !mayBeMain && action.style == "primary" ? "secondary" : action.style {
        case "primary":
            PrimaryButton(title: action.label, isLoading: busy == action.key, isEnabled: busy == nil) { perform() }
                .accessibilityIdentifier("crewDay.action.\(action.key)")
        case "secondary":
            GhostButton(title: action.label, isLoading: busy == action.key, isEnabled: busy == nil) { perform() }
                .accessibilityIdentifier("crewDay.action.\(action.key)")
        default:
            CrewDayQuietButton(title: action.label, isBusy: busy == action.key) { perform() }
                .disabled(busy != nil)
                .accessibilityIdentifier("crewDay.action.\(action.key)")
        }
    }
}

/// Words alone, the width of the row.
struct CrewDayQuietButton: View {
    let title: String
    var icon: PantopusIcon?
    var isBusy = false
    var fills = true
    let perform: @MainActor () -> Void

    var body: some View {
        Button(action: perform) {
            HStack(spacing: 6) {
                if isBusy {
                    ProgressView().controlSize(.small)
                } else if let icon {
                    Icon(icon, size: 16, color: Theme.Color.appTextSecondary)
                }
                Text(title)
                    .scaledFont(14.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, Spacing.s2)
            .frame(maxWidth: fills ? .infinity : nil, minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlight()
        }
        .buttonStyle(.plain)
    }
}

/// An outlined button with an icon.
struct CrewDayIconButton: View {
    let title: String
    let icon: PantopusIcon
    var isBusy = false
    /// Chosen: drawn like a ticked box.
    var isOn = false
    let perform: @MainActor () -> Void

    var body: some View {
        Button(action: perform) { CrewDayIconLabel(title: title, icon: icon, isBusy: isBusy, isOn: isOn) }
            .buttonStyle(.plain)
            .disabled(isBusy)
    }
}

struct CrewDayIconLabel: View {
    let title: String
    let icon: PantopusIcon
    var isBusy = false
    var isOn = false

    var body: some View {
        HStack(spacing: Spacing.s2) {
            if isBusy {
                ProgressView().controlSize(.small)
            } else {
                Icon(icon, size: 17, color: Theme.Color.appText)
            }
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 46)
        .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isOn ? Theme.Color.primarySolid : Theme.Color.appBorderStrong, lineWidth: isOn ? 1.5 : 1)
        )
        .contentShape(Rectangle())
        .pointerLift(cornerRadius: Radii.lg)
    }
}

/// One of several (a circle) or a yes (a box), with a line under it and an amount beside it.
struct CrewDayChoice: View {
    let title: String
    var detail: String?
    var aside: String?
    var isBox = false
    /// Long words read as a sentence, not as a name: the consent.
    var isSentence = false
    /// Asked for and not given yet: its outline says where.
    var isMissing = false
    let isOn: Bool
    let pick: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.mainButtonKind) private var kind
    @Environment(\.isEnabled) private var isEnabled

    private var tint: Color {
        kind == .business ? Theme.Color.businessSolid : Theme.Color.primarySolid
    }

    var body: some View {
        Button(action: pick) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                mark.padding(.top, 1)
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.s2))
                layout {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title)
                            .scaledFont(isSentence ? 14 : 15.5, weight: isSentence ? .regular : .medium)
                            .foregroundStyle(Theme.Color.appText)
                        if let detail {
                            Text(detail).scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if let aside {
                        Text(aside)
                            .scaledFont(15.5, weight: .semibold)
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appText)
                            .wholePrice()
                    }
                }
            }
            .padding(Spacing.s3)
            .frame(minHeight: 48)
            .background(fill, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(
                        isMissing ? Theme.Color.error : isOn ? tint : Theme.Color.appBorderStrong,
                        lineWidth: isOn || isMissing ? 1.5 : 1
                    )
            )
            .opacity(isEnabled ? 1 : 0.55)
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityValue(isBox ? (isOn ? "On" : "Off") : "")
    }

    private var fill: Color {
        guard isOn else { return Theme.Color.appSurface }
        return kind == .business ? Theme.Color.businessBg : Theme.Color.infoBg
    }

    /// Dark enough to be seen outdoors while it is empty.
    private var outline: Color {
        isMissing ? Theme.Color.error : isOn ? tint : Theme.Color.appTextSecondary
    }

    private var mark: some View {
        ZStack {
            if isBox {
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(isOn ? tint : Theme.Color.appSurface)
                    .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(outline, lineWidth: 1.5))
                if isOn { Icon(.check, size: 13, strokeWidth: 3, color: Theme.Color.appTextInverse) }
            } else {
                Circle().stroke(outline, lineWidth: isOn ? 6 : 1.5).padding(isOn ? 3 : 1)
            }
        }
        .frame(width: 22, height: 22)
        .accessibilityHidden(true)
    }
}

/// A label, its field and a line under it.
struct CrewDayField<Content: View>: View {
    let label: String
    var hint: String?
    /// Said in place of the hint, in red: what is missing here.
    var problem: String?
    /// Several choices under one question: VoiceOver reads the question, which a single field says itself.
    var isGroup = false
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(!isGroup)
                .accessibilityAddTraits(.isHeader)
            content()
            if let line = problem ?? hint {
                Text(line)
                    .scaledFont(13)
                    .foregroundStyle(problem == nil ? Theme.Color.appTextSecondary : Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier(problem == nil ? "" : "crewDay.field.problem")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A box to type in: one line, or several that grow.
struct CrewDayTextBox: View {
    let label: String
    @Binding var text: String
    var placeholder = ""
    var hint: String?
    var problem: String?
    var limit = 500
    var lines: ClosedRange<Int> = 1...1
    var keyboard: UIKeyboardType = .default
    var identifier: String
    @FocusState private var isTyping: Bool
    @Environment(CrewDaySheetTyping.self) private var inSheet: CrewDaySheetTyping?

    var body: some View {
        CrewDayField(label: label, hint: hint, problem: problem) {
            TextField(placeholder, text: $text, axis: lines.upperBound > 1 ? .vertical : .horizontal)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(lines)
                .keyboardType(keyboard)
                .focused($isTyping)
                .accessibilityLabel(label)
                .accessibilityIdentifier(identifier)
                .crewDayBox(isTyping: $isTyping, isWrong: problem != nil)
        }
        .id(identifier)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { _ in if isTyping { inSheet?.show(identifier) } }
        .onChange(of: text) { _, now in
            if now.count > limit { text = String(now.prefix(limit)) }
            if isTyping { inSheet?.show(identifier) }
        }
    }
}

/// An amount in dollars, typed; nil while it isn't one.
struct CrewDayDollarBox: View {
    let label: String
    @Binding var cents: Int?
    var placeholder = ""
    var hint: String?
    /// Nothing at all is an answer here: "$0".
    var takesZero = false
    /// Something is typed that is no amount.
    var isUnread: Binding<Bool>?
    var identifier: String
    @State private var typed = ""
    @FocusState private var isTyping: Bool

    var body: some View {
        CrewDayField(label: label, hint: hint) {
            HStack(spacing: Spacing.s1) {
                Text("$").scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary).allowsHitTesting(false).accessibilityHidden(true)
                TextField(placeholder, text: $typed)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appText)
                    .keyboardType(.decimalPad)
                    .focused($isTyping)
                    .accessibilityLabel("\(label), dollars")
                    .accessibilityIdentifier(identifier)
            }
            .crewDayBox(isTyping: $isTyping)
        }
        .onAppear { if let cents, typed.isEmpty { typed = String(CrewDayMoney.text(cents).dropFirst()) } }
        .onChange(of: typed) { _, now in
            let amount = now.filter { $0.isNumber || $0 == "." || $0 == "," }
            if amount != now { typed = amount }
            let isZero = amount.contains("0") && !amount.contains { $0.isNumber && $0 != "0" }
            cents = takesZero && isZero ? 0 : BusinessMoneyFormat.cents(fromDollars: amount)
            isUnread?.wrappedValue = !amount.isEmpty && cents == nil
        }
    }
}

extension View {
    /// The box drawn around a field.
    func crewDayBox(isTyping: FocusState<Bool>.Binding, isWrong: Bool = false) -> some View {
        let line = isWrong ? Theme.Color.error : isTyping.wrappedValue ? Theme.Color.primary600 : Theme.Color.appBorderStrong
        return padding(.horizontal, Spacing.s3)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .typesInFieldOnTap(isTyping)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(line, lineWidth: 1))
    }

    /// What a sheet says once it has worked, at the page's foot.
    func crewDayToast(_ toast: Binding<ToastMessage?>) -> some View {
        dispatchToast(toast)
    }
}

/// A menu of choices, drawn as a field.
struct CrewDayPicker<Value: Hashable>: View {
    let label: String
    var hint: String?
    let choices: [(value: Value, words: String)]
    @Binding var selection: Value
    var identifier: String

    var body: some View {
        CrewDayField(label: label, hint: hint) {
            Menu {
                Picker(label, selection: $selection) {
                    ForEach(choices, id: \.value) { Text($0.words).tag($0.value) }
                }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Text(choices.first { $0.value == selection }?.words ?? "")
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Icon(.chevronDown, size: 16, color: Theme.Color.appTextSecondary)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 11)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerHighlight()
                // On the label: what is said of the menu itself never reaches VoiceOver on iOS 27, and the picker has no name.
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityValue(choices.first { $0.value == selection }?.words ?? "")
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(identifier)
        }
    }
}

extension Binding {
    /// One row of a list a person can take rows out of. It is looked up by its id each time, so a field still on screen as its
    /// row goes reads what the row was, never past the end of the list.
    @MainActor
    func row<Row: Identifiable & Sendable>(_ row: Row) -> Binding<Row> where Value == [Row], Row.ID: Sendable {
        let rows = self
        let id = row.id
        return Binding<Row>(
            get: { rows.wrappedValue.first { $0.id == id } ?? row },
            set: { changed in
                guard let index = rows.wrappedValue.firstIndex(where: { $0.id == id }) else { return }
                rows.wrappedValue[index] = changed
            }
        )
    }

    /// Takes the row out. The id is read first: the list can't be read while it is being changed.
    @MainActor
    func remove<Row: Identifiable>(_ row: Row) where Value == [Row] {
        let id = row.id
        wrappedValue = wrappedValue.filter { $0.id != id }
    }
}

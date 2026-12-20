//
//  ClaimCodeBoxes.swift
//  Pantopus
//
//  The six code boxes of the business claim and of phone verification.
//

import SwiftUI

/// Six digit boxes over one hidden field: the keyboard offers the code from the text, a paste fills all six, and
/// the boxes go red when the code didn't match.
struct ClaimCodeBoxes: View {
    @Binding var code: String
    var isError = false
    var isDisabled = false
    var identifier = "businessClaim.codeField"
    var onComplete: ((String) -> Void)?
    @FocusState private var focused: Bool
    /// The code just refused, while it is in the boxes (the business claim leaves it there, until a new one is sent).
    @State private var refused: String?
    /// What the hidden field holds: always the code in the boxes, so a backspace takes away what is shown and never
    /// uncovers a refused code that was typed over.
    @State private var field = ""

    var body: some View {
        ZStack {
            HStack(spacing: Spacing.s2) {
                ForEach(0..<6, id: \.self) { index in
                    box(index)
                }
            }
            .allowsHitTesting(false)
            TextField("", text: $field)
                .textContentType(.oneTimeCode)
                .keyboardType(.numberPad)
                .focused($focused)
                .opacity(0.02)
                .frame(width: 1, height: 1)
                .disabled(isDisabled)
                .accessibilityIdentifier(identifier)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { if !isDisabled { focused = true } }
        .opacity(isDisabled ? 0.6 : 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Six-digit code")
        .accessibilityValue(code.isEmpty ? "Empty" : code.map(String.init).joined(separator: " "))
        .accessibilityHint(isDisabled ? "" : "Double-tap to type the code")
        .accessibilityAction { if !isDisabled { focused = true } }
        .onChange(of: isError, initial: true) { if isError { refused = code.count == 6 ? code : nil } }
        .onChange(of: field) { apply(field) }
        .onChange(of: code, initial: true) {
            if field != code { field = code }
            if code.isEmpty { refused = nil }
        }
        .task(id: isDisabled) {
            guard !isDisabled, code.isEmpty else { return }
            try? await Task.sleep(nanoseconds: 250_000_000)
            focused = true
        }
    }

    /// Typed, pasted or offered by the keyboard, one digit or all six at once. iOS can hand over the same text twice, so
    /// the same text always gives the same code; six digits that weren't there complete it, unless they are the code
    /// just refused.
    private func apply(_ raw: String) {
        let typed = String(added(in: raw.filter(\.isNumber)).prefix(6))
        let isNew = typed != code
        code = typed
        if field != typed { field = typed }
        if typed.count == 6, isNew, typed != refused { onComplete?(typed) }
    }

    /// What was put after, before or inside the refused code: it starts a new one, instead of six backspaces first.
    private func added(in digits: String) -> String {
        guard let refused, digits.count > refused.count else { return digits }
        if digits.hasPrefix(refused) { return String(digits.dropFirst(refused.count)) }
        if digits.hasSuffix(refused) { return String(digits.dropLast(refused.count)) }
        let front = digits.commonPrefix(with: refused).count
        guard digits.hasSuffix(refused.dropFirst(front)) else { return digits }
        return String(digits.dropFirst(front).dropLast(refused.count - front))
    }

    private func box(_ index: Int) -> some View {
        let chars = Array(code)
        let char = index < chars.count ? String(chars[index]) : ""
        let isCaret = focused && !isDisabled && index == min(code.count, 5) && code.count < 6
        let border: Color = isError ? Theme.Color.error : isCaret ? Theme.Color.business : Theme.Color.appBorder
        return RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(border, lineWidth: isError || isCaret ? 2 : 1)
            )
            .overlay(
                Text(char)
                    .font(.system(size: 26, weight: .bold, design: .rounded))
                    .foregroundStyle(Theme.Color.appText)
            )
            .frame(maxWidth: 56)
            .frame(height: 60)
    }
}

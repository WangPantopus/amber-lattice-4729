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
    /// What the hidden field holds. Nothing but the keyboard writes it: setting it from here while digits are
    /// arriving loses some of them. So it can hold more than the boxes show, and `passed` says how much.
    @State private var field = ""
    /// The digits at the front of the field that are behind the boxes: a refused code that was typed over, or what
    /// was there when the code was emptied from outside.
    @State private var passed = ""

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
            // Changed from outside (a new code was sent, or the step was opened again with an old code): the boxes
            // start empty, and whatever the field holds is behind them.
            let digits = field.filter(\.isNumber)
            guard code != shown(in: digits) else { return }
            passed = digits
            refused = nil
            if !code.isEmpty { code = "" }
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
        let digits = raw.filter(\.isNumber)
        if !digits.hasPrefix(passed) {
            // Backspaced into what is behind the boxes, or the whole text was replaced (the keyboard's offered code).
            passed = passed.hasPrefix(digits) ? digits : ""
        }
        if let refused, digits.count > passed.count + refused.count, digits.dropFirst(passed.count).hasPrefix(refused) {
            // Put after the refused code: it starts a new one, instead of six backspaces first.
            passed += refused
        }
        let typed = shown(in: digits)
        let isNew = typed != code
        code = typed
        if typed.count == 6, isNew, typed != refused { onComplete?(typed) }
    }

    private func shown(in digits: String) -> String {
        digits.hasPrefix(passed) ? String(digits.dropFirst(passed.count).prefix(6)) : ""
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

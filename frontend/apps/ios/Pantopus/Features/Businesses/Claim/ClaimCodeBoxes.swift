//
//  ClaimCodeBoxes.swift
//  Pantopus
//
//  The six code boxes of the business claim and of phone verification.
//

import SwiftUI
import UIKit

/// Six digit boxes over one hidden field: the keyboard offers the code from the text, a paste fills all six, and
/// the boxes go red when the code didn't match.
struct ClaimCodeBoxes: View {
    @Binding var code: String
    var isError = false
    var isDisabled = false
    var identifier = "businessClaim.codeField"
    var onComplete: ((String) -> Void)?
    /// Counts the asks for the keyboard: a tap on the boxes, or the step opening.
    @State private var keyboardAsks = 0
    @State private var isTyping = false
    /// The code just refused, while it is in the boxes (the business claim leaves it there, until a new one is sent).
    @State private var refused: String?

    var body: some View {
        ZStack {
            HStack(spacing: Spacing.s2) {
                ForEach(0..<6, id: \.self) { index in
                    box(index)
                }
            }
            .allowsHitTesting(false)
            ClaimCodeKeys(
                asks: keyboardAsks,
                isTyping: $isTyping,
                isDisabled: isDisabled,
                identifier: identifier,
                onDigits: add,
                onDelete: deleteLast
            )
            .opacity(0.02)
            .frame(width: 1, height: 1)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { if !isDisabled { keyboardAsks += 1 } }
        .opacity(isDisabled ? 0.6 : 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Six-digit code")
        .accessibilityValue(code.isEmpty ? "Empty" : code.map(String.init).joined(separator: " "))
        .accessibilityHint(isDisabled ? "" : "Double-tap to type the code")
        .accessibilityAction { if !isDisabled { keyboardAsks += 1 } }
        .onChange(of: isError, initial: true) { if isError { refused = code.count == 6 ? code : nil } }
        .onChange(of: code) { if code.isEmpty { refused = nil } }
        // The step opened again with a whole code still in the boxes: the next digit starts a new one.
        .onAppear { if code.count == 6, refused == nil { refused = code } }
        .task(id: isDisabled) {
            guard !isDisabled, code.isEmpty else { return }
            try? await Task.sleep(nanoseconds: 250_000_000)
            keyboardAsks += 1
        }
    }

    /// Typed, pasted or offered by the keyboard, one digit or all six at once. iOS can hand over the same code twice,
    /// so the same six digits always give the same code.
    private func add(_ digits: String) {
        guard !isDisabled, !digits.isEmpty else { return }
        if digits.count >= 6 {
            // A whole code takes the place of what is there.
            show(String(digits.prefix(6)))
        } else if code.count < 6 {
            show(String((code + digits).prefix(6)))
        } else if code == refused {
            // Put after the refused code: it starts a new one, instead of six backspaces first.
            show(digits)
        }
        // After a whole code that is being checked, more digits are nothing.
    }

    private func deleteLast() {
        guard !isDisabled, !code.isEmpty else { return }
        show(String(code.dropLast()))
    }

    /// Six digits that weren't there complete it, unless they are the code just refused.
    private func show(_ typed: String) {
        let isNew = typed != code
        code = typed
        if typed.count == 6, isNew, typed != refused { onComplete?(typed) }
    }

    private func box(_ index: Int) -> some View {
        let chars = Array(code)
        let char = index < chars.count ? String(chars[index]) : ""
        let isCaret = isTyping && !isDisabled && index == min(code.count, 5) && code.count < 6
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

/// The hidden field under the boxes. It never holds text, so there is no caret to be in the wrong place: each key is
/// handed over as it is pressed, in order.
private struct ClaimCodeKeys: UIViewRepresentable {
    let asks: Int
    @Binding var isTyping: Bool
    let isDisabled: Bool
    let identifier: String
    let onDigits: (String) -> Void
    let onDelete: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> Field {
        let field = Field()
        field.keyboardType = .numberPad
        field.textContentType = .oneTimeCode
        field.tintColor = .clear
        field.textColor = .clear
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.filled(_:)), for: .editingChanged)
        field.onDelete = { [coordinator = context.coordinator] in coordinator.keys.onDelete() }
        field.accessibilityIdentifier = identifier
        return field
    }

    func updateUIView(_ field: Field, context: Context) {
        let coordinator = context.coordinator
        coordinator.keys = self
        field.isEnabled = !isDisabled
        guard asks != coordinator.answered else { return }
        coordinator.answered = asks
        guard !isDisabled, !field.isFirstResponder else { return }
        DispatchQueue.main.async { field.becomeFirstResponder() }
    }

    final class Field: UITextField {
        var onDelete: (() -> Void)?

        /// An empty field doesn't ask its delegate about a backspace.
        override func deleteBackward() {
            onDelete?()
        }
    }

    final class Coordinator: NSObject, UITextFieldDelegate {
        var keys: ClaimCodeKeys
        var answered = 0

        init(_ keys: ClaimCodeKeys) {
            self.keys = keys
        }

        func textField(_: UITextField, shouldChangeCharactersIn _: NSRange, replacementString string: String) -> Bool {
            keys.onDigits(string.filter(\.isNumber))
            return false
        }

        /// Text that was put in without asking (the keyboard's offered code can be): it is taken out and handed over.
        @objc func filled(_ field: UITextField) {
            let digits = (field.text ?? "").filter(\.isNumber)
            field.text = ""
            keys.onDigits(digits)
        }

        func textFieldDidBeginEditing(_: UITextField) {
            typing(true)
        }

        func textFieldDidEndEditing(_: UITextField) {
            typing(false)
        }

        /// Disabling the field ends the typing in the middle of a view update, so the boxes hear of it just after.
        private func typing(_ isTyping: Bool) {
            DispatchQueue.main.async { [self] in keys.isTyping = isTyping }
        }
    }
}

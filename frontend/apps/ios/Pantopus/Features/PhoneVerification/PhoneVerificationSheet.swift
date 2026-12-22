//
//  PhoneVerificationSheet.swift
//  Pantopus
//
//  "Verify your phone" (Phase C1): a number, a code by text or a call, done. Opened from the bag when paying at pickup
//  needs it, and from Settings.
//

import SwiftUI

@MainActor
struct PhoneVerificationSheet: View {
    @State private var model: PhoneVerificationModel
    /// What it is for, under the title.
    private let reason: String
    @Environment(\.dismiss) private var dismiss
    /// The bar, the words, the code's boxes and their three buttons: an iPad's card can't read it through the stack.
    @ScaledMetric(relativeTo: .body) private var formHeight: CGFloat = 440

    init(model: PhoneVerificationModel, reason: String) {
        _model = State(initialValue: model)
        self.reason = reason
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    switch model.step {
                    case .number: number
                    case .code: code
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .mailClosesOnEscape("Cancel", dropsWords: model.isWorking || !model.phone.isEmpty) { dismiss() }
            .navigationTitle("Verify your phone")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(model.isWorking)
                        .accessibilityIdentifier("phoneVerify.cancel")
                }
            }
        }
        .frame(idealHeight: formHeight)
        .keepsTypedWords(model.holdsWork, isBusy: model.isWorking)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .dismissesKeyboardOnTapOutside()
        .accessibilityIdentifier("phoneVerify")
    }

    // MARK: - The number

    @ViewBuilder private var number: some View {
        words(reason)
        PantopusTextField(
            "Your phone number",
            text: $model.phone,
            placeholder: "(360) 555-0123",
            keyboardType: .phonePad,
            contentType: .telephoneNumber,
            identifier: "phoneVerify.number"
        )
        problem
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let wait = model.wait(now: context.date)
            VStack(spacing: Spacing.s3) {
                PantopusButton(
                    title: wait > 0 ? "Text me a code \(ClaimWait.text(wait))" : "Text me a code",
                    kind: .primary,
                    isLoading: model.isWorking,
                    isEnabled: model.canSend && wait == 0
                ) { await textCode() }
                    .sendsOnCommandReturn("Text me a code", enabled: model.canSend && wait == 0, isSending: model.isWorking) {
                        Task { await textCode() }
                    }
                    .accessibilityIdentifier("phoneVerify.text")
                callButton(wait: wait)
            }
        }
        Text("Your number stays private. Message and data rates may apply.")
            .scaledFont(12)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func textCode() async {
        Keyboard.close()
        await model.send(by: .sms)
    }

    // MARK: - The code

    @ViewBuilder private var code: some View {
        words(whereItWent)
        ClaimCodeBoxes(
            code: $model.code,
            isError: model.codeIsWrong,
            isDisabled: model.isWorking,
            identifier: "phoneVerify.code"
        ) { _ in
            Task { await model.verify() }
        }
        .onChange(of: model.code) { model.codeChanged() }
        problem
        if model.isWorking {
            HStack(spacing: Spacing.s2) {
                ProgressView()
                Text("Checking\u{2026}")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .accessibilityElement(children: .combine)
        }
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let wait = model.wait(now: context.date)
            VStack(spacing: Spacing.s3) {
                PantopusButton(
                    title: wait > 0 ? "Send it again \(ClaimWait.text(wait))" : "Send it again",
                    kind: .ghost,
                    isEnabled: model.canSend && wait == 0
                ) { await model.send(by: model.channel) }
                    .accessibilityIdentifier("phoneVerify.again")
                if model.channel == .sms { callButton(wait: wait) }
                PantopusButton(title: "Use another number", kind: .ghost, isEnabled: !model.isWorking) { model.changeNumber() }
                    .accessibilityIdentifier("phoneVerify.change")
            }
        }
    }

    private var whereItWent: String {
        let number = model.maskedPhone ?? "your phone"
        return model.channel == .call
            ? "We're calling \(number). Type the six digits you hear."
            : "We texted six digits to \(number). They're good for 10 minutes."
    }

    // MARK: - Parts

    private func callButton(wait: Int) -> some View {
        PantopusButton(title: "Call me instead", kind: .ghost, isEnabled: model.canSend && wait == 0) {
            Keyboard.close()
            await model.send(by: .call)
        }
        .accessibilityIdentifier("phoneVerify.call")
    }

    private func words(_ text: String) -> some View {
        Text(text)
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var problem: some View {
        if let text = model.problem {
            StorefrontNotice(icon: .alertCircle, text: text, tone: .error)
                .accessibilityIdentifier("phoneVerify.problem")
        }
    }
}

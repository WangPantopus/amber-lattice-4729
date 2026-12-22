//
//  GiftCardCodeField.swift
//  Pantopus
//
//  "Add a gift card" (Phase C1): the code from the email goes on the person's account, from Rewards or from the bag.
//  The code is sent once and never kept on the phone.
//

import SwiftUI

@MainActor
struct GiftCardCodeField: View {
    let problem: String?
    let isAdding: Bool
    /// True when it was added: the field empties.
    let onAdd: @MainActor (String) async -> Bool
    @State private var code = ""

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .bottom, spacing: Spacing.s2) {
                PantopusTextField("Gift card code", text: $code, placeholder: "PNT-XXXX-XXXX-XXXX", identifier: "giftCard.code")
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                Button {
                    Keyboard.close()
                    Task { if await onAdd(code) { code = "" } }
                } label: {
                    ZStack {
                        Text("Add")
                            .scaledFont(14, weight: .semibold)
                            .opacity(isAdding ? 0 : 1)
                        if isAdding { ProgressView().tint(Theme.Color.appTextInverse) }
                    }
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(Theme.Color.businessSolid, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift()
                }
                .buttonStyle(.plain)
                .disabled(isAdding || code.trimmingCharacters(in: .whitespaces).isEmpty)
                .accessibilityIdentifier("giftCard.code.add")
            }
            if let problem {
                Text(problem)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("giftCard.code.problem")
            }
        }
    }
}

/// Puts a card on the person's account.
enum GiftCardClaim {
    enum Outcome {
        case added(GiftCardDTO)
        case refused(String)
    }

    @MainActor
    static func add(_ code: String, api: APIClient) async -> Outcome {
        do {
            let answer: GiftCardResponse = try await StorefrontAPI.send(
                GiftCardEndpoints.claim(code: code.trimmingCharacters(in: .whitespacesAndNewlines)), api: api
            )
            // Added in the bag beside Rewards, its cards read themselves again.
            NotificationCenter.default.post(name: .storefrontOrdersChanged, object: nil)
            return .added(answer.giftCard)
        } catch let failure as StorefrontFailure {
            return .refused(failure.message(or: "We couldn't find a gift card with that code."))
        } catch {
            return .refused("Couldn't add this gift card. Please try again.")
        }
    }
}

//
//  BookingMoneyCard.swift
//  Pantopus
//
//  The money on a booking (business Wave C), in the server's one line: what
//  was paid and what is left. The customer pays a bill from here; the business
//  marks the visit done and collects what's left.
//

import SwiftUI

struct BookingMoneyCard: View {
    let money: BookingMoneyDTO
    /// The customer's bill to pay, opened in the invoice screen.
    var onPay: (@MainActor (String) -> Void)?

    var body: some View {
        if let text = money.text {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Icon(.creditCard, size: 15, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(text)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let bill = money.billToPay, let onPay {
                    PrimaryButton(title: money.balanceText.map { "Pay \($0)" } ?? "Pay") { onPay(bill) }
                        .accessibilityIdentifier("bookingMoney.pay")
                }
            }
            .quotePanel()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("bookingMoney")
        }
    }
}

/// The business's side of the same booking.
struct BookingHostMoney: View {
    let bookingId: String
    let money: BookingMoneyDTO?
    let actions: BookingHostActionsDTO?
    /// Something changed: the booking is read again.
    let onChanged: @MainActor () async -> Void

    @State private var isWorking = false
    @State private var error: String?
    /// One id for this booking's bill, so a second tap or a lost answer is the same bill.
    @State private var requestId = UUID().uuidString.lowercased()

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let money { BookingMoneyCard(money: money) }
            if actions?.complete == true {
                GhostButton(title: "Mark as done", isEnabled: !isWorking) {
                    await run {
                        _ = try await APIClient.shared.request(
                            ServiceBookingEndpoints.complete(bookingId: bookingId),
                            as: JSONValue.self
                        )
                    }
                }
                .accessibilityIdentifier("bookingMoney.complete")
            }
            if actions?.collectBalance == true {
                PrimaryButton(title: collectTitle, isLoading: isWorking) {
                    await run {
                        _ = try await APIClient.shared.request(
                            ServiceBookingEndpoints.collectBalance(bookingId: bookingId, clientRequestId: requestId),
                            as: CollectBalanceResponse.self
                        )
                    }
                }
                .accessibilityIdentifier("bookingMoney.collect")
            }
            if let error {
                Text(error)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("bookingMoney.error")
            }
        }
    }

    private var collectTitle: String {
        money?.balanceText.map { "Collect \($0)" } ?? "Collect what's left"
    }

    private func run(_ work: () async throws -> Void) async {
        guard !isWorking else { return }
        isWorking = true
        error = nil
        defer { isWorking = false }
        do {
            try await work()
            await onChanged()
        } catch {
            self.error = SchedulingErrorWords.message(for: error)
        }
    }
}

/// `/api/scheduling` refusals say `{ error: CODE, message }`; the sentence is `message`.
enum SchedulingErrorWords {
    static func message(for error: any Error) -> String {
        guard let apiError = error as? APIError else { return "Something went wrong. Try again." }
        return SchedulingError.from(apiError).userMessage ?? "Something went wrong. Try again."
    }
}

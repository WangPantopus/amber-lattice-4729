//
//  PaidInvoiceReviewCard.swift
//  Pantopus
//
//  "How was Marlow & Co.?" on a paid invoice (Growth G2.3): five stars, a few
//  words if they like, and Post, without leaving the payment. Once posted it
//  becomes one line saying so.
//

import SwiftUI

/// The review part of a paid invoice; draws nothing when there is nothing to say.
struct PaidInvoiceReviewSection: View {
    let offer: PaidInvoiceReviewOffer
    let onPost: @MainActor () async -> Void

    var body: some View {
        Group {
            switch offer {
            case .none:
                EmptyView()
            case let .ask(model):
                PaidInvoiceReviewCard(model: model, onPost: onPost)
            case let .posted(businessName):
                line("Your verified paying-customer review is live on \(businessName)’s page.", posted: true)
            case let .closed(message):
                line(message, posted: false)
            }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
    }

    private func line(_ text: String, posted: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            if posted {
                Icon(.check, size: 13, strokeWidth: 2.6, color: Theme.Color.success)
                    .accessibilityHidden(true)
            }
            Text(text)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(posted ? Theme.Color.success : Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .background(
            posted ? Theme.Color.successBg : Theme.Color.appSurfaceSunken,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(posted ? "invoiceReview.posted" : "invoiceReview.closed")
    }
}

struct PaidInvoiceReviewCard: View {
    @Bindable var model: BusinessReviewModel
    let onPost: @MainActor () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            heading
            ReviewStarPicker(rating: $model.rating, size: 30)
                .padding(.leading, -8)
                .disabled(model.isPosting)
            if model.rating > 0 {
                PantopusTextField(
                    "Anything to add? (optional)",
                    text: $model.comment,
                    placeholder: "On time, quality, price…",
                    identifier: "invoiceReview.comment"
                )
                .disabled(model.isPosting)
                if let error = model.error {
                    Text(error)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("invoiceReview.error")
                }
                PrimaryButton(title: "Post verified review", isLoading: model.isPosting) {
                    Keyboard.close()
                    await onPost()
                }
                .accessibilityIdentifier("invoiceReview.post")
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("invoiceReview")
    }

    /// The question and the pill on one line, or on two where they don't fit.
    private var heading: some View {
        let title = Text(model.title)
            .scaledFont(15, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
        return ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                title.fixedSize()
                Spacer(minLength: Spacing.s2)
                pill
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                title.fixedSize(horizontal: false, vertical: true)
                pill
            }
        }
    }

    @ViewBuilder private var pill: some View {
        if model.ask.paidCustomer {
            PaidCustomerPill(text: "Verified paying customer")
        }
    }
}

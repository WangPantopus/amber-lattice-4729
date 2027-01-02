//
//  FeeQuestionCard.swift
//  Pantopus
//
//  "This was already my customer", under a payment's figures: the business
//  picks how it knew them and says why, a person at Pantopus answers by a
//  day, and the answer stands here. Whether it can be asked, the day and
//  every word of its state are the server's.
//

import SwiftUI

@MainActor
struct FeeQuestionCard: View {
    let fee: BusinessFeeQuestionDTO
    @Bindable var viewModel: BusinessPaymentDetailViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let question = fee.question { asked(question) }
            if fee.canAsk {
                if viewModel.isWritingFeeQuestion {
                    form
                } else {
                    GhostButton(title: fee.again ? "Ask once more" : "This was already my customer") {
                        viewModel.isWritingFeeQuestion = true
                    }
                    .accessibilityIdentifier("feeQuestion.open")
                    if !fee.again, let back = fee.centsText {
                        secondary("If it was, the fee is lower: about \(back) comes back to you.")
                    }
                }
            }
            if let error = viewModel.feeError {
                Text(error)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("feeQuestion.error")
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("feeQuestion.card")
    }

    private func asked(_ question: BusinessFeeQuestionDTO.Question) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("\(Self.title(question.state)) · \(question.number)")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            if question.state != "no" { primary(question.text) }
            if let answer = question.answer { primary("Pantopus support says: “\(answer.note)”") }
            secondary("You wrote: “\(question.reason)”")
            if let before = question.before { secondary("The answer before was no: “\(before.note)”") }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("feeQuestion.state")
    }

    private static func title(_ state: String) -> String {
        switch state {
        case "yes": "Fee corrected"
        case "no": "The fee stays as it is"
        default: "You asked about this fee"
        }
    }

    @ViewBuilder private var form: some View {
        Text("How did you know them?")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(fee.ways) { way in wayRow(way) }
        }
        PantopusTextField(
            fee.again ? "What is new?" : "Tell us more",
            text: $viewModel.feeReason,
            placeholder: "For example, when they first bought from you",
            identifier: "feeQuestion.reason",
            axis: .vertical
        )
        secondary("Pantopus support reads this. Your customer isn’t told.")
        PrimaryButton(title: "Send", isLoading: viewModel.isAskingFee, isEnabled: viewModel.canAskFee) {
            await viewModel.askAboutFee()
        }
        .accessibilityIdentifier("feeQuestion.send")
        GhostButton(title: "Not now", isEnabled: !viewModel.isAskingFee) {
            viewModel.isWritingFeeQuestion = false
        }
        .accessibilityIdentifier("feeQuestion.cancel")
    }

    private func wayRow(_ way: BusinessFeeQuestionDTO.Way) -> some View {
        let picked = viewModel.feeWay == way.key
        return Button { viewModel.feeWay = way.key } label: {
            HStack(spacing: Spacing.s3) {
                Icon(picked ? .circleDot : .circle, size: 20, color: picked ? Theme.Color.business : Theme.Color.appTextSecondary)
                Text(way.text)
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlight(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityIdentifier("feeQuestion.way.\(way.key)")
    }

    private func primary(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 14))
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func secondary(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

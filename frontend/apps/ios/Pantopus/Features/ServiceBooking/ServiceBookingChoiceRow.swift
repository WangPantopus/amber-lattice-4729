//
//  ServiceBookingChoiceRow.swift
//  Pantopus
//
//  One choice in "Online booking": how customers pay, where it is done or what a customer who cancels gets back.
//

import SwiftUI

struct ServiceBookingChoiceRow: View {
    let choice: ServiceBookingDTO.PayChoice
    let isPicked: Bool
    let group: String
    let pick: @MainActor () -> Void

    var body: some View {
        Button { pick() } label: {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                Icon(
                    isPicked ? .checkCircle : .circle,
                    size: 18,
                    color: isPicked ? Theme.Color.business : Theme.Color.appTextMuted
                )
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(choice.label)
                        .scaledFont(15)
                        .foregroundStyle(choice.available ? Theme.Color.appText : Theme.Color.appTextMuted)
                    if let words = choice.available ? choice.detail : choice.whyNot {
                        Text(words)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerRowHover(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .disabled(!choice.available)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
        .accessibilityIdentifier("serviceBookingSheet.\(group).\(choice.key)")
    }
}

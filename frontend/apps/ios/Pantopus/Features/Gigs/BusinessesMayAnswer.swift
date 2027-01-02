//
//  BusinessesMayAnswer.swift
//  Pantopus
//
//  Said before a person posts a task and on their own open one, while businesses can be shown tasks (`LocalRequestFlags`).
//

import SwiftUI

struct BusinessesMayAnswer: View {
    /// The margins where a page has none of its own; nothing is there while the switch is off.
    var margins = EdgeInsets()

    var body: some View {
        // Something has to be there for the switch to be read.
        VStack(spacing: Spacing.s0) {
            if LocalRequestFlags.shared.isOn {
                DispatchNote(
                    text: "A few local businesses that do this work may see your task and send you a quote. "
                        + "They see your area, never your address."
                )
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(margins)
                .accessibilityIdentifier("businessesMayAnswer")
            }
        }
        .task { await LocalRequestFlags.shared.refresh() }
    }
}

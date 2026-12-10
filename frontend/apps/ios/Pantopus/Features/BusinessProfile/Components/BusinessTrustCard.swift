//
//  BusinessTrustCard.swift
//  Pantopus
//
//  P1 (fast business onboarding): the public page's licence, bond and
//  insurance lines, from the official record the business proved it owns,
//  each with the state's word and the date it was checked. A line ending
//  within 30 days is amber; a suspended or lapsed one is red, and only ever
//  from that official record itself. Nothing is drawn without lines.
//

import SwiftUI

struct BusinessTrustCard: View {
    let lines: [BusinessTrustLine]
    let source: String?
    let checkedOn: String?

    var body: some View {
        BusinessTrustLinesList(lines: lines, source: source, checkedOn: checkedOn)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("businessProfile.trustCard")
    }
}

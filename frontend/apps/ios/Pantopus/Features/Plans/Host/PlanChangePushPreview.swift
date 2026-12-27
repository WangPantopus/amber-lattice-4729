//
//  PlanChangePushPreview.swift
//  Pantopus
//
//  Board H11, "What they'll get": the "Still coming?" push a change sends, with its two answers.
//

import SwiftUI

struct PlanChangePushPreview: View {
    let push: (title: String, body: String)

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("What they'll get")
            VStack(alignment: .leading, spacing: 3) {
                Text("Pantopus · now").planFont(.footnote).foregroundStyle(Theme.Color.appTextSecondary)
                Text(push.title).planFont(.smallStrong).foregroundStyle(Theme.Color.appText)
                Text(push.body)
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appText)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.Color.appSurfaceRaised))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            VStack(spacing: 0) {
                Text("Still coming").frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 13)
                Divider().overlay(Theme.Color.appBorder)
                Text("Can't make it").frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 13)
            }
            .planFont(.body)
            .foregroundStyle(Theme.Color.appText)
            .padding(.horizontal, Spacing.s4)
            .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(Theme.Color.appSurfaceRaised))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        }
        .accessibilityElement(children: .combine)
    }
}

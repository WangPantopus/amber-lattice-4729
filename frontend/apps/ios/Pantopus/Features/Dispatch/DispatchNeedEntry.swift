//
//  DispatchNeedEntry.swift
//  Pantopus
//
//  "What do you need?" on Today (Track A Sub-Wave 2A, spec §4 2A step 1): one box, in the Ask Pantopus box's style,
//  that opens the ask. Drawn only while `real_world_dispatch` is on for the person (`DispatchFlags`); with it off,
//  Today is exactly as it was.
//

import SwiftUI

struct DispatchNeedEntry: View {
    /// The home the ask is about (the server takes the person's verified home when nil).
    let homeId: String?
    @State private var asking = false

    var body: some View {
        Button {
            asking = true
        } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.wrench, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(Theme.Color.primary50))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text("What do you need?")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("A local pro for a job at home, asked privately")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            .pointerCardHover(cornerRadius: 16)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("What do you need? A local pro for a job at home, asked privately")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("today.dispatchNeed")
        .sheet(isPresented: $asking) {
            DispatchNeedSheet(homeId: homeId) { asking = false }
        }
    }
}

//
//  AddHomeFindStepButtons.swift
//  Pantopus
//
//  The two other ways to give the address, under Add a home's search: where the person is, and typing it by hand.
//

import SwiftUI

struct UseCurrentLocationPill: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(.mapPin, size: 16, color: Theme.Color.primaryInkStrong)
                Text("Use current location")
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.primary50)
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                    .stroke(Theme.Color.primary100, lineWidth: 1)
            )
            .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Use current location")
        .accessibilityIdentifier("addHome_useCurrentLocation")
    }
}

struct ManualAddressButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(.plus, size: 14, color: Theme.Color.primaryInk)
                Text("Add address manually")
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
            }
            .padding(.vertical, Spacing.s1)
            .pointerHighlight(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("addHome_addAddressManually")
    }
}

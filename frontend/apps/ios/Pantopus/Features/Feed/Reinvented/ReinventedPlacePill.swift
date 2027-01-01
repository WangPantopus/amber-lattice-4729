//
//  ReinventedPlacePill.swift
//  Pantopus
//
//  The pill that names the place searched in the lens (`ReinventedPlaceSearch`).
//

import SwiftUI

/// The place searched, as a pill with ✕ (the top line, and the top of the list).
struct ReinventedPlacePill: View {
    let place: ReinventedSearchedPlace.Place
    let onClear: () -> Void
    /// On a phone's top line this pill is the scope pill too (2026-12-22): its pin and name open the reach dial, and a
    /// name longer than the room left is cut at its end.
    var onOpenDial: (() -> Void)?

    var body: some View {
        HStack(spacing: 2) {
            if let onOpenDial {
                Button(action: onOpenDial) {
                    pinAndName.frame(height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .frame(height: 32)
                .accessibilityLabel("Showing \(place.label). Change what Pulse shows")
                .accessibilityIdentifier("reinventedPulse.scope")
            } else {
                pinAndName
            }
            Button(action: onClear) {
                // 30 drawn, 44 to the finger, over the end of the name: on its other side Map begins.
                Icon(.x, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryTint)
                    .frame(width: 30, height: 44)
                    .frame(width: 44, alignment: .trailing)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .frame(width: 30, height: 32, alignment: .trailing)
            .accessibilityLabel("Stop showing \(place.label)")
            .accessibilityIdentifier("reinventedPulse.place.clear")
        }
        .frame(height: 32)
        .background(Capsule().fill(.regularMaterial))
        .overlay(Capsule().fill(Theme.Color.primaryTint.opacity(0.12)).allowsHitTesting(false))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.place")
    }

    private var pinAndName: some View {
        HStack(spacing: 2) {
            Icon(.mapPin, size: 13, strokeWidth: 2.2, color: Theme.Color.primaryTint)
            Text(place.name)
                .pulseFont(sized: 13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .lineLimit(1)
                .minimumScaleFactor(0.85) // as the town's in the scope pill
        }
        .padding(.leading, 10)
    }
}

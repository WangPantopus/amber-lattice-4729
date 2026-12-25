//
//  HoursFields.swift
//  Pantopus
//
//  Days to tap and the hours on them, by the clock where they count: a helper's own (`AvailabilitySheet`), and when an item can be
//  picked up or brought (`ListingHandoffFields`).
//

import SwiftUI

/// Some days and the hours on them.
struct HoursFields: View {
    @Binding var window: HelperTerms.Window
    let onRemove: (() -> Void)?
    let identifier: String
    @Environment(\.dynamicTypeSize) private var typeSize
    private static let names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 64 : 40), spacing: 6)], spacing: 6) {
                ForEach(1...7, id: \.self) { day in
                    let isOn = window.days.contains(day)
                    Button {
                        window.days = isOn ? window.days.filter { $0 != day } : (window.days + [day]).sorted()
                    } label: {
                        Text(Self.names[day - 1].prefix(1))
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .frame(maxWidth: .infinity, minHeight: 40)
                            .background(isOn ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken, in: Capsule())
                            .contentShape(Capsule())
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Self.names[day - 1])
                    .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("\(identifier).day.\(day)")
                }
            }
            DatePicker("From", selection: time(\.from), displayedComponents: .hourAndMinute)
                .accessibilityIdentifier("\(identifier).from")
            DatePicker("To", selection: time(\.to), displayedComponents: .hourAndMinute)
                .accessibilityIdentifier("\(identifier).to")
            if window.from >= window.to {
                Text("A day has to end after it starts. For a night, add two times.")
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let onRemove {
                Button(action: onRemove) {
                    Text("Remove this time")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("\(identifier).remove")
            }
        }
        .scaledFont(15)
        .tint(Theme.Color.primary600)
    }

    private func time(_ key: WritableKeyPath<HelperTerms.Window, String>) -> Binding<Date> {
        Binding(
            get: { FindWorkModel.clock(window[keyPath: key]) ?? Date() },
            set: { window[keyPath: key] = FindWorkModel.text(clock: $0) }
        )
    }
}

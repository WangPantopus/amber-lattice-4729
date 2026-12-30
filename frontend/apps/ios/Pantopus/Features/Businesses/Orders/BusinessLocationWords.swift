//
//  BusinessLocationWords.swift
//  Pantopus
//
//  Under a shop's text for where to come or where to park, in its storefront settings: what one of its locations says in its place. Only
//  for a shop with several, and out of the way until one has something to say.
//

import SwiftUI

@MainActor
struct BusinessLocationWords: View {
    let field: WritableKeyPath<LocationWordsDTO, String?>
    /// "Where to park", for whoever hears the fields read out.
    let about: String
    /// "pickup" or "parkAt".
    let tag: String
    /// The shop's text, which counts where a location has none.
    let shop: String
    @Binding var places: [LocationWordsDTO]
    let canEdit: Bool
    @State private var isOpen = false

    private var isShown: Bool {
        isOpen || places.contains { $0[keyPath: field]?.isEmpty == false }
    }

    var body: some View {
        if isShown {
            ForEach($places) { $place in
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(verbatim: place.name ?? "A location")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    TextField(
                        shop.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Nothing yet" : "Same as above",
                        text: Binding(get: { place[keyPath: field] ?? "" }, set: { place[keyPath: field] = $0 }),
                        axis: .vertical
                    )
                    .lineLimit(1...4)
                    .onChange(of: place[keyPath: field]) { _, new in
                        if let new, new.count > 300 { place[keyPath: field] = String(new.prefix(300)) }
                    }
                    .accessibilityLabel("\(about) at \(place.name ?? "a location")")
                    .accessibilityIdentifier("storefrontSettings.words.\(tag).\(place.id)")
                }
            }
            Text("Anybody filling a bag can read these.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                // Emptied, they stay until the sheet closes.
                .onAppear { isOpen = true }
        } else if !places.isEmpty, canEdit {
            Button("Say something else at one location") { isOpen = true }
                .accessibilityHint(about)
                .accessibilityIdentifier("storefrontSettings.words.\(tag).open")
        }
    }
}

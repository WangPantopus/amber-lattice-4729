//
//  AppPhotoDrop.swift
//  Pantopus
//
//  Photos dragged onto a composer or a chat from another app beside it on an
//  iPad (Photos, Files, Safari, Messages) or from another Pantopus window:
//  the same photos the composer's photo button would add. While a drag is
//  over the composer it shows a dashed outline that says "Drop photos to
//  add". Phones can drag between apps only in rare cases; where nothing is
//  dragged nothing changes.
//

import SwiftUI
import UniformTypeIdentifiers

extension View {
    /// Photos dropped here arrive as their image data (JPEG, PNG or HEIC: the bytes `PhotosPicker`'s
    /// `loadTransferable(type: Data.self)` gives), at most `limit` per drop, in the order they were dragged. Pass
    /// what the composer already does with a picked photo. `enabled: false` (a full composer, a closed chat) refuses
    /// drops.
    func acceptsDroppedPhotos(
        limit: Int = 10,
        enabled: Bool = true,
        perform: @escaping @MainActor ([Data]) -> Void
    ) -> some View {
        modifier(AcceptsDroppedPhotos(limit: limit, enabled: enabled, perform: perform))
    }
}

private struct AcceptsDroppedPhotos: ViewModifier {
    let limit: Int
    let enabled: Bool
    let perform: @MainActor ([Data]) -> Void
    @State private var targeted = false

    func body(content: Content) -> some View {
        content
            .overlay {
                if targeted, enabled {
                    PhotoDropOutline()
                        .allowsHitTesting(false)
                        .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.15), value: targeted)
            .onDrop(of: [.image], isTargeted: $targeted) { providers in
                guard enabled, limit > 0 else { return false }
                let images = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }.prefix(limit)
                guard !images.isEmpty else { return false }
                Task { @MainActor in
                    var photos: [Data] = []
                    for provider in images {
                        if let data = await Self.imageData(from: provider) { photos.append(data) }
                    }
                    if !photos.isEmpty { perform(photos) }
                }
                return true
            }
    }

    /// The image's own bytes, in the best image type the provider has (HEIC, JPEG, PNG, …).
    private static func imageData(from provider: NSItemProvider) async -> Data? {
        let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true } ?? UTType.image.identifier
        return await withCheckedContinuation { continuation in
            _ = provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
                continuation.resume(returning: data)
            }
        }
    }
}

/// A dashed outline over the composer while photos are dragged over it.
private struct PhotoDropOutline: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.primary600.opacity(0.08))
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.primary600, style: StrokeStyle(lineWidth: 2, dash: [7, 5]))
            Text("Drop photos to add")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.primary600)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .background(Theme.Color.appBg, in: Capsule())
        }
        .accessibilityHidden(true)
    }
}

//
//  DroppedPhotos.swift
//  Pantopus
//
//  Photos dropped from another app or window of an iPad on a chat, a broadcast or a form with a photo (Edit profile, a
//  Beacon, a portfolio piece, the shelf). Each is read exactly as one picked from the album is, so a HEIC becomes a JPEG
//  everyone can open and the size limit is the same; then the screen's own photo button's function takes it.
//

import SwiftUI

extension View {
    /// `add` gets the photos dropped here, in the order they were dragged, and whether some couldn't be read. `isAdding`
    /// is true from the drop until then: Send and Save wait for them.
    func addsDroppedPhotos(
        limit: Int,
        enabled: Bool = true,
        cornerRadius: CGFloat = Radii.lg,
        isAdding: Binding<Bool>? = nil,
        add: @escaping @MainActor (_ photos: [PulseComposePhoto], _ someFailed: Bool) -> Void
    ) -> some View {
        modifier(AddsDroppedPhotos(limit: limit, enabled: enabled, cornerRadius: cornerRadius, isAdding: isAdding, add: add))
    }
}

private struct AddsDroppedPhotos: ViewModifier {
    let limit: Int
    let enabled: Bool
    let cornerRadius: CGFloat
    let isAdding: Binding<Bool>?
    let add: @MainActor ([PulseComposePhoto], Bool) -> Void
    @State private var isLoading = false
    @State private var isReading = false
    @State private var reading: Task<Void, Never>?

    func body(content: Content) -> some View {
        content
            .acceptsDroppedPhotos(
                limit: limit,
                enabled: enabled && limit > 0 && !isReading,
                cornerRadius: cornerRadius,
                isLoading: $isLoading,
                perform: read
            )
            .onChange(of: isLoading || isReading) { _, busy in isAdding?.wrappedValue = busy }
            .onDisappear {
                reading?.cancel()
                isAdding?.wrappedValue = false
            }
    }

    private func read(_ dropped: [DroppedPhoto]) {
        isReading = true
        let account = AuthManager.shared.requestSessionGeneration
        reading = Task {
            defer { isReading = false }
            var photos: [PulseComposePhoto] = []
            for photo in dropped {
                if let read = try? await PulseComposePhoto.dropped(photo) { photos.append(read) }
            }
            // Neither a closed screen nor another account's gets them.
            guard !Task.isCancelled, AuthManager.shared.requestSessionGeneration == account else { return }
            add(photos, photos.count < dropped.count)
        }
    }
}

private extension PulseComposePhoto {
    static func dropped(_ photo: DroppedPhoto) async throws -> PulseComposePhoto {
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString).appendingPathExtension(photo.fileExtension)
        defer { try? FileManager.default.removeItem(at: file) }
        try photo.data.write(to: file)
        return try await shared(file: file, isVideo: false)
    }
}

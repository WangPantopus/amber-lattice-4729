//
//  MediaShareButton.swift
//  Pantopus
//
//  The full-screen viewer's save and share button.
//

import SwiftUI

/// Save or share the photo or video on screen: the file is read with the person's sign-in, then handed to the system.
struct MediaShareButton: View {
    struct Shared: Identifiable {
        let id = UUID()
        let file: URL
    }

    let item: PostMediaItem
    @State private var shared: Shared?
    @State private var isReading = false
    @State private var failed = false

    var body: some View {
        Button {
            Task { await read() }
        } label: {
            ZStack {
                if isReading { ProgressView().tint(Color.white) } else { Icon(.share2, size: 17, strokeWidth: 2.2, color: Color.white) }
            }
            .frame(width: 36, height: 36)
            .background(Color.black.opacity(0.45))
            .clipShape(Circle())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(isReading)
        .accessibilityLabel("Save or share")
        .accessibilityIdentifier("mediaViewerShare")
        .systemShareSheet(item: $shared) { [$0.file] }
        .alert("Couldn\u{2019}t read this", isPresented: $failed) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Check your connection and try again.")
        }
    }

    private func read() async {
        isReading = true
        defer { isReading = false }
        let isVideo = item.kind == .video
        do {
            shared = try await Shared(file: ChatMediaURL.download(
                raw: item.url.absoluteString,
                filename: isVideo ? "video.mp4" : "photo.jpg",
                mimeType: isVideo ? "video/mp4" : nil
            ))
        } catch {
            failed = true
        }
    }
}

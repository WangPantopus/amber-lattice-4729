//
//  PulseComposePhotoDrop.swift
//  Pantopus
//
//  Photos dragged onto the Pulse composer from another app or window beside it (Photos, Files, Safari). They join the
//  attachments as picked ones do: where each was taken is read off it, for the place check and "Photo taken here", and
//  Post waits until the last one is in.
//

import SwiftUI

struct PulseComposePhotoDrop: ViewModifier {
    let viewModel: PulseComposeViewModel
    /// True from the drop until its photos are attached.
    @Binding var isAdding: Bool
    /// The drop is still arriving from the other app.
    @State private var isArriving = false
    /// What arrived is being read and made ready to upload.
    @State private var isReading = false

    func body(content: Content) -> some View {
        content
            .acceptsDroppedPhotos(limit: room, enabled: room > 0, isLoading: $isArriving, perform: add)
            .onChange(of: isArriving || isReading) { _, isAdding in self.isAdding = isAdding }
    }

    /// How many more the post takes: none under a made-up name (words only), while a saved post is being read, or once
    /// the post is on its way.
    private var room: Int {
        guard viewModel.prefillState == .ready, viewModel.penNameChosen == nil, viewModel.editedPenName == nil,
              !viewModel.isSubmitting, !viewModel.isSent, !isReading else { return 0 }
        return max(0, pulseComposeMaxPhotos - viewModel.photos.count)
    }

    private func add(_ photos: [DroppedPhoto]) {
        isReading = true
        Task {
            var failed = 0
            for photo in photos {
                if let attachment = try? await PulseComposePhoto.dropped(photo) {
                    viewModel.append(photo: attachment)
                } else {
                    failed += 1
                }
            }
            isReading = false
            guard failed > 0 else { return }
            viewModel.toast = ToastMessage(
                text: failed == 1
                    ? "Couldn't add 1 photo. Choose photos under 10 MB."
                    : "Couldn't add \(failed) photos. Choose photos under 10 MB.",
                kind: .error
            )
        }
    }
}

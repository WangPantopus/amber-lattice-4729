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
    /// The draft keeps whether a drop is on its way: a fold or a turn makes this screen anew in the middle of one.
    @Bindable var viewModel: PulseComposeViewModel
    /// Photos picked in the app are still being read.
    let isPicking: Bool

    func body(content: Content) -> some View {
        content
            .acceptsDroppedPhotos(limit: room, enabled: room > 0, isLoading: $viewModel.isReceivingDrop, perform: add)
    }

    /// How many more the post takes: none under a made-up name (words only), while a saved post or other photos are being
    /// read (they take their places first), or once the post is on its way.
    private var room: Int {
        guard viewModel.prefillState == .ready, viewModel.penNameChosen == nil, viewModel.editedPenName == nil,
              !viewModel.isSubmitting, !viewModel.isSent,
              !isPicking, !viewModel.isAddingDropped else { return 0 }
        return max(0, pulseComposeMaxPhotos - viewModel.photos.count)
    }

    private func add(_ photos: [DroppedPhoto]) {
        viewModel.isReadingDrop = true
        Task {
            var failed = 0
            for photo in photos {
                if let attachment = try? await PulseComposePhoto.dropped(photo) {
                    viewModel.append(photo: attachment)
                } else {
                    failed += 1
                }
            }
            viewModel.isReadingDrop = false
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

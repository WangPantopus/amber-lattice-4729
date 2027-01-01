//
//  PulseComposeViewModel+ContentState.swift
//  Pantopus
//
//  What the composer's fields and its preview draw, read from the view-model.
//

import UIKit

/// View-model → content-state projection. Lives on the view-model so
/// fixture tests can produce the same shape without `@Observable`
/// plumbing.
public extension PulseComposeViewModel {
    var contentState: PulseComposeContentState {
        var state = formState
        state.shortPost = shortPostState
        return state
    }

    private var formState: PulseComposeContentState {
        PulseComposeContentState(
            activeIntent: activeIntent,
            identity: identity,
            visibility: visibility,
            lostFoundKind: lostFoundKind,
            lostFoundContactPref: lostFoundContactPref,
            announceAudience: announceAudience,
            safetyAlertKind: safetyAlertKind,
            askCategory: askCategory,
            recommendRating: recommendRating,
            dealExpiresAt: dealExpiresAt,
            eligibilityWarning: eligibilityWarning,
            isPhotoPlaced: eligibilityBasis == "photo",
            skyArea: skyArea,
            skyPinnedAt: skyPinnedAt,
            precheckNudge: precheckNudge,
            precheckCooldown: precheckCooldown,
            isVisitorPost: isVisitorPost,
            fields: fields,
            photos: photos,
            selectedPlaceTag: selectedPlaceTag,
            isIntentLocked: isIntentLocked,
            isFlowMode: isFlowMode,
            composePurpose: composePurpose,
            // Edits open on a Connections target; the header names the post's own (fixed) audience.
            postingTargetLabel: isEditing ? visibility.label : postingTarget?.displayLabel,
            isNetworkTarget: !isEditing && postingTarget?.isNetworkTarget == true,
            earlierAnswers: earlierAnswers,
            // A quote is a few words about the post under them; the assist writes whole posts from photos.
            assist: isEditing || quote != nil ? nil : assist,
            assistHasMaterial: assistHasMaterial,
            assistPhotoCount: assistPhotoCount,
            assistCanUndo: canUndoSuggestion,
            canTakePhoto: UIImagePickerController.isSourceTypeAvailable(.camera),
            quoted: isEditing ? nil : quote.map { quotedPostIsGone ? .unavailable : .available($0.card) },
            postAs: offersPostAs
                ? PulseComposePostAs(voice: voice, me: PenNameStore.shared.me, chosen: penNameChosen)
                // Editing a made-up-name post: "Posting as …" and words only, with no choice.
                : editedPenName.map { PulseComposePostAs(voice: .penName, me: nil, chosen: $0, showsChoice: false) },
            layersBar: postLayersBar
        )
    }
}

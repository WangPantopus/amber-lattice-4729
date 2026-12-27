//
//  PulseComposeViewModel+Short.swift
//  Pantopus
//
//  "Pulse, made simple", step 2 (docs/product/pulse-made-simple-2026-12-21): the new Pulse's Post opens on the words, as
//  an Update. The website (`PostComposer`, `short`) and Android follow the same rules:
//  - the device's place is used only where the phone already allows it; nothing asks for it by itself;
//  - Post without a place asks "Where is this?";
//  - "More options", or a kind with fields of its own, opens the whole form in its place with everything kept.
//

import Foundation

/// What the short Post shows beside its words.
struct PulseShortPostState: Equatable {
    /// Who sees it, as one choice of the menu.
    enum Audience: Equatable {
        case here
        case home(String)
        case connections
    }

    var isShort: Bool
    /// Nil while no place is known.
    var audience: Audience?
    /// "People near Camas, WA", "My connections".
    var audienceLabel: String
    var homes: [PulseHomeTargetOption]
    /// Nil for connections, which have no kinds.
    var kind: PulseComposePurpose?
    var asksWhere: Bool
    var isLocating: Bool
    var placeError: String?
}

/// A tap on one of its choices.
enum PulseShortPostChange {
    case here
    case home(PulseHomeTargetOption)
    case connections
    case kind(PulseComposePurpose)
    case moreOptions
    /// An answer to "Where is this?": the Post that was pressed goes out with it.
    indirect case posting(PulseShortPostChange)

    /// The words are next: the menu took the keyboard away before any were written. (The device's place may ask first.)
    var keepsWriting: Bool {
        switch self {
        case .home, .connections: true
        case let .kind(purpose): !purpose.hasOwnFields
        case .here, .moreOptions, .posting: false
        }
    }
}

extension PulseComposeViewModel {
    var shortPostState: PulseShortPostState? {
        guard opensOnWords, !isEditing else { return nil }
        let toConnections = effectiveAudience == "connections"
        return PulseShortPostState(
            isShort: isShort,
            audience: toConnections ? .connections : shortAudience,
            audienceLabel: toConnections ? "My connections" : nearbyLabel,
            homes: places.homes,
            kind: composePurpose,
            asksWhere: asksWhere && needsPlace,
            isLocating: places.isLocating,
            placeError: placeError
        )
    }

    private var shortAudience: PulseShortPostState.Audience? {
        switch postingTarget {
        case .currentLocation: .here
        case let .home(id, _, _, _): .home(id)
        case .connections: .connections
        case .business, nil: nil
        }
    }

    private var nearbyLabel: String {
        // A place picked for the post is where it goes, wherever it was written.
        if let picked = selectedPlaceTag?.name, !picked.isEmpty { return "People near \(picked)" }
        guard let target = postingTarget, let first = target.displayLabel.first else { return "People nearby" }
        if let homeId = target.homeId { return "People near \(places.homes.called(homeId))" }
        // A place whose name couldn't be read is a pair of numbers: nobody's name for it.
        return first.isNumber || first == "-" ? "People nearby" : "People near \(target.displayLabel)"
    }

    /// People nearby see posts by place, and this one has none. A place picked for it counts once the server says that this
    /// person may post there.
    var needsPlace: Bool {
        guard opensOnWords, !isEditing, postingTarget == nil, effectiveAudience == "nearby" else { return false }
        return selectedPlaceTag == nil || eligibilityBasis == nil
    }

    /// The composer opened: the person's homes are read for its choices, and the device's place where the phone allows it.
    func findPlace() async {
        guard opensOnWords, !lookedForPlace else { return }
        lookedForPlace = true
        async let homes: Void = places.load()
        if postingTarget == nil, places.canLocateWithoutAsking {
            let here = await places.selectCurrentLocation()
            // Chosen by hand meanwhile: that stays.
            if let here, postingTarget == nil, effectiveAudience == "nearby" {
                // Post was pressed before the place was known: it goes out now.
                let isPosting = asksWhere
                asksWhere = false
                retarget(here, purpose: composePurpose)
                if isPosting { await submit() }
            }
        }
        await homes
    }

    func change(_ change: PulseShortPostChange) async {
        switch change {
        case .here:
            placeError = nil
            guard let here = await places.selectCurrentLocation() else {
                let message = "Couldn't get your location. Check it in Settings, or choose another way."
                if needsPlace {
                    placeError = message
                    asksWhere = true
                } else {
                    // It already goes somewhere, and stays there.
                    toast = ToastMessage(text: message, kind: .error)
                }
                return
            }
            send(to: here)
        case let .home(home):
            send(to: .home(homeId: home.id, latitude: home.latitude, longitude: home.longitude, label: home.label))
        case .connections:
            send(to: .connections)
        case let .kind(purpose):
            nearbyPurpose = purpose
            retarget(postingTarget, purpose: purpose)
            if purpose.hasOwnFields {
                if isShort { (isShort, openedByKind) = (false, true) }
            } else if openedByKind, !hasMoreThanWords {
                // Only a look at another kind had opened the whole form.
                (isShort, openedByKind) = (true, false)
            }
        case .moreOptions:
            (isShort, openedByKind) = (false, false)
        case let .posting(answer):
            await self.change(answer)
            if !needsPlace { await submit() }
        }
    }

    /// The whole form holds something that the short screen doesn't show.
    private var hasMoreThanWords: Bool {
        let title = fields[.title]?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return !title.isEmpty || voice != .own || visibility == .publicFeed
    }

    private func send(to target: PulsePostingTarget) {
        asksWhere = false
        placeError = nil
        retarget(target, purpose: target.isNetworkTarget ? nil : nearbyPurpose)
        // Picked again after the whole form's "Who can see this" had it go to connections.
        if target.isPlaceTarget, visibility == .connections { visibility = .neighbors }
    }
}

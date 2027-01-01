//
//  ReinventedPulseOver.swift
//  Pantopus
//
//  What the new Pulse shows over itself, that a person may be in the middle of: the search and its words, the reach dial
//  and the circle being made in it, a post being passed on or reposted in one's own words, an opened relic, and My Atlas's
//  field guide and year poster. The top line, the list, My Atlas and a post's window ask for it here, and Pulse's page
//  shows it. A fold, a turn or a resized window draws those parts again: what hung on them closed, with what was typed.
//

import SwiftUI

@Observable
@MainActor
final class ReinventedPulseOver {
    enum Shown: Identifiable {
        case dial
        case passOn(postId: String, kind: String?)
        case fieldGuide
        case yearPoster

        var id: String {
            switch self {
            case .dial: "dial"
            case let .passOn(postId, _): "passOn-\(postId)"
            case .fieldGuide: "fieldGuide"
            case .yearPoster: "yearPoster"
            }
        }
    }

    var shown: Shown?
    /// A relic that opened. It comes after a wait, so it has its own place: it follows what was opened meanwhile, and never
    /// closes it.
    var relic: MomentDTO?
    /// The search over the map while it is open: its words, and what was found for them.
    var search: ReinventedPulseSuggestModel?
    /// The posts passed on from here since Pulse opened.
    var passedOn: Set<String> = []

    func opensSearch() {
        search = search ?? ReinventedPulseSuggestModel()
    }
}

struct ReinventedPulseOverHost: ViewModifier {
    let pulse: ReinventedPulseModel

    func body(content: Content) -> some View {
        @Bindable var over = pulse.over
        content
            .environment(over)
            // A photo or a link opened from a card stays when the list is laid out anew: an iPad turned, the Duo folded.
            .modifier(PulsePostPagePresentations(outer: nil))
            .modifier(ProfilePostQuoteComposer(model: pulse.cards))
            .sheet(item: $over.shown) { sheet($0, over: over) }
            .sheet(item: $over.relic) { moment in
                MomentRelicOpened(moment: moment)
                    // Page-wide on an iPad, where its picture and details sit side by side (`MomentSheetSides`), and as
                    // tall as they are.
                    .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
            }
    }

    @ViewBuilder
    private func sheet(_ shown: ReinventedPulseOver.Shown, over: ReinventedPulseOver) -> some View {
        switch shown {
        case .dial:
            ReinventedReachDial(reach: pulse.reach, miles: pulse.miles, circle: pulse.circle) { reach, miles, circle in
                Task { await pulse.pick(reach: reach, miles: miles, circle: circle) }
            }
        case let .passOn(postId, kind):
            ReinventedPassOnSheet(postId: postId, kind: kind) {
                over.passedOn.insert(postId)
                // Swiped away while it was sent, something else may be open by now.
                if over.shown?.id == shown.id { over.shown = nil }
            }
            .presentationDetentsFittingContentOnIPad([.medium])
        case .fieldGuide:
            MomentsFieldGuide { over.shown = nil }
                .presentationSizingPageOnIPad()
        case .yearPoster:
            ReinventedPosterView(year: ReinventedCabinet.year)
                .presentationSizingPageOnIPad()
        }
    }
}

extension ReinventedPulseView {
    /// The search over the map is open.
    var lensOpen: Bool {
        get { model.over.search != nil }
        nonmutating set { if newValue { model.over.opensSearch() } else { model.over.search = nil } }
    }
}

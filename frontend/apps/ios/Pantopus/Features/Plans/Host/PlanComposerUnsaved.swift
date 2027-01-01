//
//  PlanComposerUnsaved.swift
//  Pantopus
//
//  What the host has filled in on a plan that isn't posted yet: closing the form asks before it is lost.
//

import SwiftUI

/// The host's own words and choices in the draft. What the app fills in by itself (an automatic title, an occasion's
/// time and room) isn't among them, so a form nobody touched closes at once.
struct PlanComposerInput: Equatable {
    var words: [String] = []
    var place: String?
    var people: [String] = []
    var bringing: [String] = []
    var chipIn: PlanChipInDraft?
    var dates: [PlanDateOptionDraft]?
    var gift: PlanGiftDraft?
}

extension PlanComposerModel {
    var ownInput: PlanComposerInput {
        PlanComposerInput(
            words: [title == autoTitle ? "" : title, about, guestNote, subject, more.onlineLink]
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) },
            place: place.map { "\($0.name) \($0.latitude) \($0.longitude)" },
            people: privacy.chosen,
            bringing: privacy.bring?.items.map { "\($0.label) \($0.note)" } ?? [],
            chipIn: privacy.chipIn,
            dates: privacy.dateOptions,
            gift: privacy.gift
        )
    }

    /// Something of the host's own is in the draft since it was started (or copied, with "Host again").
    var hasOwnInput: Bool {
        ownInput != startingInput
    }

    /// The bring list was written, or changed, by the host: an occasion's own list doesn't replace it.
    var hasOwnBringList: Bool {
        let list = ownInput.bringing
        return !list.isEmpty && list != startingInput.bringing
    }

    /// A kind or an occasion fills the form in: that is where the draft starts, unless the host had already written in it.
    func startingAfresh(_ fill: () -> Void) {
        let untouched = !hasOwnInput
        fill()
        if untouched { startingInput = ownInput }
    }
}

extension View {
    /// Asks before a plan that isn't posted yet is dropped: "Discard" leaves, "Keep editing" stays.
    func asksBeforeDiscardingPlan(isPresented: Binding<Bool>, discard: @escaping () -> Void) -> some View {
        // An alert keeps "Keep editing"; iOS 27 shows a confirmation dialog as a popover with only the destructive choice.
        alert("Discard this plan?", isPresented: isPresented) {
            Button("Discard", role: .destructive) { discard() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("What you filled in here won’t be kept.")
        }
    }
}

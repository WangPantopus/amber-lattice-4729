//
//  CrewDayDamageSheet.swift
//  Pantopus
//
//  Damage that was there before the crew touched anything, as the crew writes it down.
//

import SwiftUI

/// Noted for both sides before the crew goes on: the work isn't stopped by it.
struct CrewDayDamageSheet: View {
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var note = ""
    @State private var pressed = false
    @State private var tray: CrewDayPhotoTray

    init(page: CrewDayHomePageDTO, model: CrewDayHomeModel) {
        self.page = page
        self.model = model
        _tray = State(initialValue: CrewDayPhotoTray(place: .answer(homeId: page.id), most: 8) { await model.heardNo($0) })
    }

    var body: some View {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        CrewDaySheet(
            title: "Damage already here",
            line: "Note it before you go on. The household can read it.",
            holdsWork: !words.isEmpty || !tray.isEmpty,
            isBusy: model.busy != nil || tray.isMoving,
            detents: [.large],
            onClose: model.close
        ) {
            CrewDayTextBox(
                label: "What do you see?",
                text: $note,
                placeholder: "Dent on the back gutter.",
                problem: pressed && words.isEmpty ? "Say what you see." : nil,
                lines: 2...8,
                identifier: "crewDay.damage.note"
            )
            CrewDayField(label: "Photos (optional)", isGroup: true) { CrewDayPhotoPicker(tray: tray) }
        } dock: {
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(title: "Save it", isLoading: model.busy == "damage", isEnabled: !tray.isBusy) {
                pressed = true
                guard !words.isEmpty else { return }
                await model.run(
                    "damage",
                    CrewDayStopEndpoints.existingDamage(home: page.id, note: words, photoPaths: tray.paths),
                    done: "Noted. Go on if it's safe."
                )
            }
            .accessibilityIdentifier("crewDay.damage.send")
        }
        .environment(\.mainButtonKind, .business)
    }
}

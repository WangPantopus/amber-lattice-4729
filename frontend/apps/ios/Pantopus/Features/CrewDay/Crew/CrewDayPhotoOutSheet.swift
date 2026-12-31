//
//  CrewDayPhotoOutSheet.swift
//  Pantopus
//
//  A face noticed after the report went: one photo is taken out of it, and the question comes first. A report keeps one
//  photo, so its only one goes together with another in its place. Android does the same.
//

import SwiftUI

struct CrewDayPhotoOutSheet: View {
    let photo: CrewDayPhotoDTO
    /// A photo of the return visit: the one in its place goes up as one of that.
    let ofReturn: Bool
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var tray: CrewDayPhotoTray
    @State private var pressed = false

    init(photo: CrewDayPhotoDTO, ofReturn: Bool, page: CrewDayHomePageDTO, model: CrewDayHomeModel) {
        self.photo = photo
        self.ofReturn = ofReturn
        self.page = page
        self.model = model
        _tray = State(initialValue: CrewDayPhotoTray(place: ofReturn ? .answer(homeId: page.id) : .work(homeId: page.id), most: 1))
    }

    private var isOnly: Bool {
        page.photoOut?.only.contains(photo.path) == true
    }

    private var missing: String? {
        isOnly && tray.paths.isEmpty ? "Add the photo that takes its place." : nil
    }

    var body: some View {
        CrewDaySheet(
            title: "Take this photo out?",
            line: page.home.shownName,
            holdsWork: !tray.isEmpty,
            isBusy: model.busy != nil || tray.isMoving,
            detents: isOnly ? [.large] : [.medium, .large],
            onClose: model.close
        ) {
            CrewDayWords(text: "The home can't see it any more. This can't be undone.")
            CrewDayPhotoGrid(photos: [photo], label: "Photo to take out")
            if isOnly {
                CrewDayField(label: "It's the report's only photo. Add one that takes its place.", isGroup: true) {
                    CrewDayPhotoPicker(tray: tray, label: "Add a photo")
                        .accessibilityElement(children: .contain)
                        .accessibilityIdentifier("crewDay.photoOut.photos")
                }
            }
            CrewDayQuietLine(icon: .info, text: "Pantopus keeps it. You and the home can read that a photo was taken out.")
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed ? missing : nil))
            PrimaryButton(title: "Take it out", isLoading: model.busy == "photo_out", isEnabled: !tray.isBusy) { await takeOut() }
                .accessibilityIdentifier("crewDay.photoOut.take")
        }
        .environment(\.mainButtonKind, .business)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.photoOut")
    }

    private func takeOut() async {
        pressed = true
        guard missing == nil else { return }
        let endpoint = CrewDayCrewEndpoints.takeOutPhoto(home: page.id, path: photo.path, instead: tray.paths.first)
        await model.run("photo_out", endpoint, done: "Photo taken out.")
    }
}

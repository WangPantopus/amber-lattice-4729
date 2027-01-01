//
//  CrewDayPhotoOutSheet.swift
//  Pantopus
//
//  A face noticed after the report went: one photo is taken out of it, and the question comes first. A report keeps one
//  photo, so its only one goes together with another in its place. Android does the same.
//

import SwiftUI

/// A review belongs to one open sheet. Signed links can rotate, but the photo's report and the complete rules must match.
struct CrewDayPhotoReview: Hashable {
    let id = UUID()
    let homeId: String
    let dayId: String
    let photo: CrewDayPhotoDTO
    let ofReturn: Bool
    let rules: CrewDayPhotoOutDTO
    let needsPhoto: Bool

    static func photos(on page: CrewDayHomePageDTO, ofReturn: Bool) -> [CrewDayPhotoDTO] {
        guard ofReturn else { return page.photos }
        guard let problem = page.home.problem, let offer = problem.offer, offer.status != "replaced",
              let returning = problem.returning, returning.status == "reported" else { return [] }
        return returning.photos
    }

    func matches(_ page: CrewDayHomePageDTO) -> Bool {
        guard page.id == homeId, page.day.id == dayId, page.photoOut == rules, rules.paths.contains(photo.path) else {
            return false
        }
        let report = Self.photos(on: page, ofReturn: ofReturn)
        return report.contains { $0.path == photo.path } && (report.count > 1 || rules.only.contains(photo.path))
    }

    @MainActor
    func accepts(_ tray: CrewDayPhotoTray) -> Bool {
        guard !tray.isBusy else { return false }
        guard needsPhoto else { return tray.isEmpty }
        guard tray.paths.count == 1, let path = tray.paths.first else { return false }
        return !path.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !rules.paths.contains(path)
    }
}

struct CrewDayPhotoOutSheet: View {
    let review: CrewDayPhotoReview
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var tray: CrewDayPhotoTray
    @State private var checking = false

    init(review: CrewDayPhotoReview, page: CrewDayHomePageDTO, model: CrewDayHomeModel) {
        self.review = review
        self.page = page
        self.model = model
        _tray = State(initialValue: CrewDayPhotoTray(place: review.ofReturn ? .answer(homeId: page.id) : .work(homeId: page.id), most: 1))
    }

    var body: some View {
        CrewDaySheet(
            title: "Take this photo out?",
            line: page.home.shownName,
            holdsWork: !tray.isEmpty,
            isBusy: model.busy != nil || tray.isMoving,
            detents: review.needsPhoto ? [.large] : [.medium, .large],
            onClose: model.close
        ) {
            CrewDayWords(text: "The crew and the home won't see this photo again. It can't be put back.")
            CrewDayPhotoGrid(photos: [review.photo], label: "Photo to take out")
            if review.needsPhoto {
                CrewDayField(label: "The report needs a photo. Add one that takes its place.", isGroup: true) {
                    CrewDayPhotoPicker(tray: tray, label: "Add a photo")
                        .disabled(checking || model.busy != nil)
                        .accessibilityElement(children: .contain)
                        .accessibilityIdentifier("crewDay.photoOut.photos")
                }
            }
            CrewDayQuietLine(icon: .info, text: "Pantopus keeps it. You and the home can read that a photo was taken out.")
        } dock: {
            PrimaryButton(title: "Take it out", isLoading: checking, isEnabled: !checking && review.accepts(tray)) {
                guard !checking else { return }
                checking = true
                defer { checking = false }
                await model.takeOut(review, tray: tray)
            }
            .accessibilityIdentifier("crewDay.photoOut.take")
        }
        .environment(\.mainButtonKind, .business)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.photoOut")
    }
}

//
//  CrewDayPhotoOutSheet.swift
//  Pantopus
//
//  A face noticed after the report went: one photo is taken out of it, and the question comes first. A report keeps one
//  photo, so its only one goes together with another in its place. Android does the same.
//

import SwiftUI

/// A file without a signed link can still be in the report. Only the server knows if another file is readable.
struct CrewDayPhotoReport: Hashable {
    let reader: CrewDayAsked
    let homeId: String
    let dayId: String
    let ofReturn: Bool
    let rules: CrewDayPhotoOutDTO
    let shown: [String]

    init?(_ page: CrewDayHomePageDTO, ofReturn: Bool, reader: CrewDayAsked) {
        guard reader.account?.isEmpty == false, !page.id.isEmpty, !page.day.id.isEmpty, let rules = page.photoOut else { return nil }
        let shown = Self.photos(on: page, ofReturn: ofReturn).map(\.path)
        guard !shown.isEmpty, Set(shown).count == shown.count, Set(shown).isSubset(of: rules.paths) else { return nil }
        self.reader = reader
        homeId = page.id
        dayId = page.day.id
        self.ofReturn = ofReturn
        self.rules = rules
        self.shown = shown
    }

    private static func photos(on page: CrewDayHomePageDTO, ofReturn: Bool) -> [CrewDayPhotoDTO] {
        guard ofReturn else { return page.photos }
        guard let problem = page.home.problem, let offer = problem.offer, offer.status != "replaced",
              let returning = problem.returning, returning.status == "reported" else { return [] }
        return returning.photos
    }

    func matches(_ page: CrewDayHomePageDTO) -> Bool {
        self == Self(page, ofReturn: ofReturn, reader: reader)
    }
}

/// A review belongs to one open sheet. Signed links can rotate, but the report and complete rules must match.
struct CrewDayPhotoReview: Hashable {
    let id = UUID()
    let report: CrewDayPhotoReport
    let photo: CrewDayPhotoDTO
    let needsPhoto: Bool

    func matches(_ page: CrewDayHomePageDTO) -> Bool {
        report.shown.contains(photo.path) && report.matches(page)
    }

    @MainActor
    func accepts(_ tray: CrewDayPhotoTray) -> Bool {
        guard !tray.isBusy else { return false }
        guard needsPhoto else { return tray.isEmpty }
        guard tray.paths.count == 1, let path = tray.paths.first else { return false }
        return CrewDayPhotoOutDTO.validPath(path) && !report.rules.paths.contains(path)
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
        _tray = State(initialValue: CrewDayPhotoTray(
            place: review.report.ofReturn ? .answer(homeId: page.id) : .work(homeId: page.id),
            most: 1
        ) { await model.heardNo($0) })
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

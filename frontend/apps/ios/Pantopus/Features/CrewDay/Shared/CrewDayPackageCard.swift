//
//  CrewDayPackageCard.swift
//  Pantopus
//
//  Both parties see the same answers and reasons. Only the crew checks the work at the door.
//

import SwiftUI

struct CrewDayPackageCard: View {
    let package: CrewDayPackageDTO?
    var check: (@MainActor () -> Void)?

    var body: some View {
        if let package {
            CrewDayPanel(title: package.label, identifier: "crewDay.package") {
                CrewDayRows(rows: package.answers.map { .init(label: $0.ask, value: $0.label ?? "Not sure") })
                ForEach(package.reasons, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
                if let check, !package.questions.isEmpty {
                    GhostButton(title: "Check what's here") { check() }
                        .accessibilityIdentifier("crewDay.scope.open")
                }
            }
        }
    }
}

struct CrewDayBeforePhoto: View {
    let home: CrewDayHomeDTO

    var body: some View {
        if home.offers("start"), let before = home.proofNeeded.first(where: { $0.key == "before" }) {
            CrewDayQuietLine(icon: .camera, text: "Take a photo before starting. \(before.label). Add it to your report later.")
                .accessibilityIdentifier("crewDay.report.before")
        }
    }
}

/// A label only refers to photos still in the report's current, authorized list. Its existing viewer handles removal.
struct CrewDayShownProof: View {
    let photos: [CrewDayPhotoDTO]
    let proof: [CrewDayProofDTO]
    let note: String?

    var body: some View {
        ForEach(proof) { item in
            let indexes = photos.indices.filter { index in item.photos.contains { $0.path == photos[index].path } }
            if !indexes.isEmpty {
                let numbers = indexes.map { String($0 + 1) }.joined(separator: ", ")
                CrewDayLabelled(label: item.label, text: indexes.count == 1 ? "Photo \(numbers)" : "Photos \(numbers)")
            }
        }
        if let note, !note.isEmpty { CrewDayLabelled(label: "Missing photo", text: note) }
    }
}

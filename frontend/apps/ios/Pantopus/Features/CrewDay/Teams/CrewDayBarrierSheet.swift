//
//  CrewDayBarrierSheet.swift
//  Pantopus
//
//  A river or a road where the way around takes longer: its name, the extra minutes, and its line, drawn by tapping along it.
//

import MapKit
import SwiftUI

struct CrewDayBarrierSheet: View {
    let barrier: CrewDayTeamsDTO.Barrier?
    let model: CrewDayTeamsModel
    @State private var name: String
    @State private var minutes: String
    @State private var points: [CLLocationCoordinate2D]
    @State private var camera: MapCameraPosition
    @State private var changed = false
    @State private var pressed = false
    @State private var asksDelete = false
    /// Made here for a new one, so a second tap makes no second one.
    private let id: String

    init(barrier: CrewDayTeamsDTO.Barrier?, page: CrewDayTeamsDTO, model: CrewDayTeamsModel) {
        self.barrier = barrier
        self.model = model
        id = barrier?.id ?? UUID().uuidString.lowercased()
        let line = (barrier?.line ?? []).compactMap { point in
            point.count == 2 ? CLLocationCoordinate2D(latitude: point[0], longitude: point[1]) : nil
        }
        _name = State(initialValue: barrier?.name ?? "")
        _minutes = State(initialValue: barrier.map { String($0.minutes) } ?? "")
        _points = State(initialValue: line)
        _camera = State(initialValue: Self.start(line: line, page: page))
    }

    /// On its line; else where a team works; else wherever the map starts.
    private static func start(line: [CLLocationCoordinate2D], page: CrewDayTeamsDTO) -> MapCameraPosition {
        let area = page.teams.compactMap(\.area).first
        let center = line.first ?? area.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
        guard let center else { return .automatic }
        let spread = line.count > 1 ? MKPolyline(coordinates: line, count: line.count).boundingMapRect : nil
        if let spread { return .rect(spread.insetBy(dx: -spread.size.width * 0.3 - 500, dy: -spread.size.height * 0.3 - 500)) }
        return .region(MKCoordinateRegion(center: center, latitudinalMeters: 4000, longitudinalMeters: 4000))
    }

    private var missing: String? {
        if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Name the barrier." }
        if Int(minutes) == nil { return "Say how many minutes longer the way around takes." }
        if points.count < 2 { return "Draw its line: tap the map at both ends at least." }
        return nil
    }

    var body: some View {
        CrewDaySheet(
            title: barrier == nil ? "Add a barrier" : "Edit barrier",
            holdsWork: changed,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: close
        ) {
            CrewDayTextBox(label: "Name", text: $name, placeholder: "Washougal River", limit: 60, identifier: "crewDay.barrier.name")
            CrewDayTextBox(
                label: "Minutes the way around takes",
                text: $minutes,
                limit: 3,
                keyboard: .numberPad,
                identifier: "crewDay.barrier.minutes"
            )
            map
            if barrier != nil { deleting }
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed ? missing : nil))
            PrimaryButton(title: "Save", isLoading: model.busy == "barrier") { await save() }
                .accessibilityIdentifier("crewDay.barrier.save")
        }
        .environment(\.mainButtonKind, .business)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.barrier.sheet")
        .onChange(of: name) { changed = true }
        .onChange(of: minutes) { changed = true }
    }

    private func close() {
        model.sheet = nil
    }

    private var map: some View {
        CrewDayField(label: "Its line", hint: "Tap the map along it, from one end to the other.", isGroup: true) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                MapReader { proxy in
                    Map(position: $camera) {
                        if points.count > 1 { MapPolyline(coordinates: points).stroke(Theme.Color.error, lineWidth: 4) }
                        ForEach(points.indices, id: \.self) { index in
                            Annotation("Point \(index + 1)", coordinate: points[index]) {
                                Circle().fill(Theme.Color.error).frame(width: 10, height: 10)
                            }
                            .annotationTitles(.hidden)
                        }
                    }
                    .onTapGesture { place in
                        guard points.count < 20, let point = proxy.convert(place, from: .local) else { return }
                        points.append(point)
                        changed = true
                    }
                }
                .frame(height: 300)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .accessibilityIdentifier("crewDay.barrier.map")
                CrewDayBeside {
                    CrewDayQuietButton(title: "Undo last point", fills: false) {
                        guard !points.isEmpty else { return }
                        points.removeLast()
                        changed = true
                    }
                    CrewDayQuietButton(title: "Start over", fills: false) {
                        points = []
                        changed = true
                    }
                }
            }
        }
    }

    private func save() async {
        pressed = true
        guard missing == nil else { return }
        let body = CrewDayBarrierBody(
            id: barrier == nil ? id : nil,
            name: name.trimmingCharacters(in: .whitespacesAndNewlines),
            line: points.map { [$0.latitude, $0.longitude] },
            minutes: Int(minutes) ?? 0
        )
        let endpoint = CrewDayTeamEndpoints.save(barrier: body, id: barrier?.id, businessId: model.businessId)
        await model.write("barrier", endpoint, done: "Saved.")
    }

    @ViewBuilder private var deleting: some View {
        if asksDelete {
            CrewDayWords(text: "Delete this barrier?")
            DestructiveButton(title: "Delete", isLoading: model.busy == "delete") {
                await model.write("delete", CrewDayTeamEndpoints.delete(barrier: id, businessId: model.businessId), done: "Deleted.")
            }
            .accessibilityIdentifier("crewDay.barrier.deleteYes")
        } else {
            CrewDayQuietButton(title: "Delete this barrier", icon: .trash2) { asksDelete = true }
                .accessibilityIdentifier("crewDay.barrier.delete")
        }
    }
}

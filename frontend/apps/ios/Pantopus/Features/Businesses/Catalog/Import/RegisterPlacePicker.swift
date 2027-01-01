//
//  RegisterPlacePicker.swift
//  Pantopus
//
//  "Which of your places is this register's?": for a shop with several places, where the items of its Square register are
//  sold. Every sentence is the server's.
//

import SwiftUI

struct RegisterPlacePicker: View {
    let place: RegisterPlaceDTO
    /// `catalog.manage`; without it the answer is only read.
    let canManage: Bool
    let onChoose: @MainActor (_ placeId: String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(place.question)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if canManage { menu } else if place.problem == nil, let chosen { Text(chosen).scaledFont(14, weight: .semibold) }
            if let words = place.problem ?? place.text {
                Text(words)
                    .scaledFont(12.5)
                    .foregroundStyle(place.problem == nil ? Theme.Color.appTextSecondary : Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("posSync.place.words")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("posSync.place")
    }

    private var menu: some View {
        Menu {
            ForEach(place.places) { one in Button(one.name) { onChoose(one.id) } }
            Button(Self.all) { onChoose(RegisterPlaceDTO.all) }
        } label: {
            HStack(spacing: Spacing.s1) {
                Text(chosen ?? "Choose a place")
                    .scaledFont(14, weight: .semibold)
                    .multilineTextAlignment(.leading)
                Icon(.chevronDown, size: 13, color: Theme.Color.business)
            }
            .foregroundStyle(Theme.Color.business)
            .pointerHighlight(outset: 6)
            .hitArea(horizontal: 6, vertical: 12)
        }
        .accessibilityLabel(place.question)
        .accessibilityValue(chosen ?? "Not chosen yet")
        .accessibilityIdentifier("posSync.place.menu")
    }

    private static let all = "All of my places"

    /// Nil before it was answered, and once the place is closed.
    private var chosen: String? {
        if place.problem != nil { return nil }
        return place.chosen == RegisterPlaceDTO.all ? Self.all : place.places.first { $0.id == place.chosen }?.name
    }
}

/// Asked before items somebody set to other places move to the register's.
struct RegisterPlaceQuestion: ViewModifier {
    @Binding var move: PosConnectionsModel.PlaceMove?
    let onYes: @MainActor (PosConnectionsModel.PlaceMove) -> Void

    func body(content: Content) -> some View {
        content.alert(
            "Sell \(move?.count == 1 ? "it" : "them") at \(move?.place ?? "that place") only?",
            isPresented: Binding(get: { move != nil }, set: { if !$0 { move = nil } }),
            presenting: move
        ) { asked in
            Button("Yes, only there") { onYes(asked) }
            Button("Change nothing", role: .cancel) {}
        } message: { asked in
            Text(asked.words)
        }
    }
}

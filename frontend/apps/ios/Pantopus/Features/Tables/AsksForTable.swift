//
//  AsksForTable.swift
//  Pantopus
//
//  "Ask for a table" on a business's page: there only while this person may ask this café (contract 15, section 6.1). It is
//  theirs alone, so it is never part of the public page, and with the switch off nothing is read.
//

import SwiftUI

@Observable
@MainActor
final class AsksForTableModel {
    private(set) var target: TableAskTarget?
    var isAsking = false

    var canAsk: Bool {
        target != nil
    }

    func read(businessId: String?, name: String?) async {
        target = nil
        guard let businessId, let name, TableRequestsFlags.shared.isOn else { return }
        guard let answer: TablePlacesResponse = try? await StorefrontAPI.send(TableRequestEndpoints.places(businessId: businessId)),
              !Task.isCancelled, !answer.places.isEmpty else { return }
        target = TableAskTarget(businessId: businessId, businessName: name, places: answer.places)
    }
}

struct AsksForTable: ViewModifier {
    @Bindable var model: AsksForTableModel
    /// Nil for the business's own team, and for someone signed out.
    let businessId: String?
    let name: String?
    @State private var asked: TableRequestDTO?
    @Environment(PagesOver.self) private var pages: PagesOver?

    private var key: String {
        "\(businessId ?? "")|\(name ?? "")|\(TableRequestsFlags.shared.isOn)"
    }

    func body(content: Content) -> some View {
        content
            .task(id: key) { await model.read(businessId: businessId, name: name) }
            .sheet(isPresented: $model.isAsking, onDismiss: { open() }, content: {
                if let target = model.target {
                    AskForTableSheet(target: target) { asked = $0 }
                }
            })
    }

    /// The request's own page, once the sheet has gone.
    private func open() {
        guard let asked else { return }
        self.asked = nil
        PagesOver.openTable(asked, over: pages)
    }
}

extension BusinessProfileViewModel {
    var loadedName: String? {
        if case let .loaded(payload) = state { payload.header.displayName } else { nil }
    }
}

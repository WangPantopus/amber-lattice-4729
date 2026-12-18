//
//  BusinessMapReport.swift
//  Pantopus
//
//  Report a listing (build contract §8): closed, wrong place, not a business, a duplicate, the owner's "remove my
//  listing", or something else with a note. `POST /api/businesses/listings/:id/reports` keeps one open report per
//  person, listing and kind (201, or 200 when it already exists); either way the person is thanked, and nothing on the
//  map changes until an admin accepts it.
//

import SwiftUI

struct BusinessMapReportDialog: ViewModifier {
    let listingId: String
    let name: String
    @Binding var isPresented: Bool
    @State private var askingNote = false
    @State private var note = ""
    @State private var said: String?

    /// The kinds, in the contract's order, as the person reads them.
    private static let kinds: [(key: String, title: String)] = [
        ("closed", "It\u{2019}s closed"),
        ("wrong_place", "It\u{2019}s in the wrong place"),
        ("not_a_business", "It isn\u{2019}t a business"),
        ("duplicate", "It\u{2019}s on the map twice"),
        ("remove_my_listing", "It\u{2019}s my business: remove it")
    ]

    func body(content: Content) -> some View {
        content
            .confirmationDialog("What\u{2019}s wrong with \(name)?", isPresented: $isPresented, titleVisibility: .visible) {
                ForEach(Self.kinds, id: \.key) { kind in
                    Button(kind.title) { send(kind.key, note: nil) }
                }
                Button("Something else") { askingNote = true }
                Button("Cancel", role: .cancel) {}
            }
            .alert("What\u{2019}s wrong?", isPresented: $askingNote) {
                TextField("Tell us in a few words", text: $note)
                Button("Send") { send("other", note: note) }
                Button("Cancel", role: .cancel) { note = "" }
            }
            .alert(said ?? "", isPresented: Binding(get: { said != nil }, set: { if !$0 { said = nil } })) {
                Button("OK", role: .cancel) {}
            }
    }

    private func send(_ kind: String, note: String?) {
        let words = note?.trimmingCharacters(in: .whitespacesAndNewlines)
        let endpoint = BusinessMapEndpoints.report(id: listingId, kind: kind, note: words?.isEmpty == false ? words : nil)
        Task { @MainActor in
            do {
                _ = try await APIClient.shared.request(endpoint, as: EmptyResponse.self)
                said = "Thanks. We\u{2019}ll check it."
            } catch {
                said = "Your report didn\u{2019}t send. Try again."
            }
            self.note = ""
        }
    }
}

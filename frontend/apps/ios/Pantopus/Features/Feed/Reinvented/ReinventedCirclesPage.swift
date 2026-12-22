//
//  ReinventedCirclesPage.swift
//  Pantopus
//
//  "Your circles" in the reach dial's sheet. Where the sheet is wide enough for a list and what is open from it (an iPad's
//  page-wide card) the circle tapped, or a new one, opens beside the circles (`ListBesideDetail`), and its magazine still
//  opens over both. Everywhere else, the open Duo's narrower card included, a tap opens it over the list, as ever.
//

import SwiftUI

struct ReinventedCirclesPage: View {
    @Binding var path: [ReinventedCircleRoute]
    /// What is open beside the circles. Another row, New circle and Back ask before they throw away a half-made circle, a new
    /// name or the people picked in it.
    @State private var form = BesideForm<ReinventedCircleRoute>()
    private let model = ReinventedCirclesModel.shared

    var body: some View {
        // Before the first circle there is nothing to open: the invites and "New circle" have the whole card.
        ListBesideDetail(opened: $form.opened, hasRows: !model.circles.isEmpty, isNew: model.circles.isEmpty) { beside in
            ReinventedCirclesView(opened: beside ? form.item : nil) { route in
                if beside { form.show(route) } else { path.append(route) }
            }
        } detail: { route in
            switch route {
            case .new:
                ReinventedNewCircleView { made in
                    // Another circle opened while this one was being made stays open; the new one is in the list.
                    guard form.item == .new else { return }
                    form.close()
                    form.show(.circle(made))
                }
            case let .circle(id):
                ReinventedCircleDetail(circleId: id, path: $path) { if form.item == .circle(id) { form.close() } }
            case .circles, .magazine:
                EmptyView()
            }
        } placeholder: {
            BesideListNote(
                icon: .users,
                line: "Pick a circle to see who's in it and read its magazine.",
                identifier: "reinventedCircles.besidePlaceholder"
            )
        }
        .asksBeforeDiscarding($form) { if !path.isEmpty { path.removeLast() } }
        // Nor does a swipe down throw them away.
        .interactiveDismissDisabled(form.hasChanges)
        .navigationTitle("Your circles")
        .navigationBarTitleDisplayMode(.inline)
    }
}

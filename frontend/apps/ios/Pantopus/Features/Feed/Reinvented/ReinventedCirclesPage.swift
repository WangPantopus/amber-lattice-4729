//
//  ReinventedCirclesPage.swift
//  Pantopus
//
//  "Your circles" in the reach dial's sheet. Where the sheet is wide enough for a list and what is open from it (an iPad's
//  page-wide card, the Duo held sideways) the circle tapped, or a new one, opens beside the circles (`ListBesideDetail`),
//  and its magazine still opens over both. Everywhere else a tap opens it over the list, as ever.
//

import SwiftUI

struct ReinventedCirclesPage: View {
    @Binding var path: [ReinventedCircleRoute]
    @State private var opened: ReinventedCircleRoute?
    private let model = ReinventedCirclesModel.shared

    var body: some View {
        ListBesideDetail(opened: $opened, hasRows: !model.circles.isEmpty) { beside in
            ReinventedCirclesView(opened: beside ? opened : nil) { route in
                if beside { opened = route } else { path.append(route) }
            }
        } detail: { route in
            switch route {
            case .new:
                ReinventedNewCircleView { made in
                    // Another circle opened while this one was being made stays open; the new one is in the list.
                    if opened == .new { opened = .circle(made) }
                }
            case let .circle(id):
                ReinventedCircleDetail(circleId: id, path: $path)
            case .circles, .magazine:
                EmptyView()
            }
        } placeholder: {
            Text("Pick a circle to see who's in it and read its magazine.")
                .pulseFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(Spacing.s6)
                .accessibilityIdentifier("reinventedCircles.besidePlaceholder")
        }
        .navigationTitle("Your circles")
        .navigationBarTitleDisplayMode(.inline)
    }
}

//
//  YourWeekPage.swift
//  Pantopus
//
//  "Your week" as Today opens it: the page with its own week, and "Taken care of" over it. Given only its home, so it is
//  drawn again when the week changes, not each time Today is.
//

import SwiftUI

struct YourWeekPage: View {
    let onBack: () -> Void
    @State private var model: YourWeekModel
    @State private var care: OpenedPage?
    @Environment(RootTabModel.self) private var tabs

    init(homeId: String?, onBack: @escaping () -> Void) {
        self.onBack = onBack
        _model = State(initialValue: YourWeekModel(homeId: homeId))
    }

    var body: some View {
        YourWeekView(model: model, onBack: onBack, onTakenCareOf: { care = OpenedPage() }, onOpen: { tabs.openLink($0) })
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(item: $care) { _ in
                TakenCareOfView { care = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
            }
            // Something may have been taken back there, or everything resumed.
            .onChange(of: care) { _, page in if page == nil { Task { await model.cameBack() } } }
            .onChange(of: YourWeekFlags.shared.isOn) { _, on in if !on { onBack() } }
    }
}

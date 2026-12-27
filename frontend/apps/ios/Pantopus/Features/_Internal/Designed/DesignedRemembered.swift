//
//  DesignedRemembered.swift
//  Pantopus
//
//  Debug builds only: "What Pantopus remembers" with made-up things, where Forget this really takes one off the list.
//

#if DEBUG

import SwiftUI

struct DesignedRemembered: View {
    let onBack: () -> Void
    @State private var things = [
        RememberedThing(
            id: "shellfish",
            title: "No shellfish",
            since: "You told us February 12",
            helps: "Lunch and dinner ideas leave out places that can\u{2019}t avoid it."
        ),
        RememberedThing(
            id: "evenings",
            title: "Keep weeknights free after 6",
            since: "You told us February 20",
            helps: "Nothing is suggested for those evenings."
        ),
        RememberedThing(
            id: "lunch",
            title: "Lunch under $15",
            since: "You told us February 24",
            helps: "Lunch ideas stay under this price, tax included."
        ),
        RememberedThing(
            id: "cortado",
            title: "Oat cortado is your usual",
            since: "You said yes on March 1",
            helps: "It is picked for you when you order coffee."
        )
    ]

    var body: some View {
        RememberedView(things: things, onBack: onBack) { tap in
            switch tap {
            case .change: break
            case let .forget(id): things.removeAll { $0.id == id }
            case .forgetEverything: things = []
            }
        }
    }
}

#endif

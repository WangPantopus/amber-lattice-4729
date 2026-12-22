//
//  PlanListBesideProfile.swift
//  Pantopus
//
//  A plan's requests and "Who's coming" with a person's profile beside them
//  (the big screens build, founder 2026-12-20: "their big screens are there for
//  a reason"): the host reads who is asking with the request still in view.
//  The list has the whole page until a person is tapped, then narrows to a
//  phone-wide column, and has the page back when the profile is closed. Where
//  the two don't fit (a phone, the open iPhone Duo, a narrow iPad window) the
//  profile is pushed over the list as before.
//

import SwiftUI

extension EnvironmentValues {
    /// The person whose profile is open beside this list, so their card or row shows it.
    @Entry var planPersonBeside: String?
}

struct PlanListBesideProfile<People: View>: View {
    @Binding var path: [PlansRoute]
    /// The list. It is told how to open a person's profile.
    @ViewBuilder let people: (_ open: @escaping (String) -> Void) -> People

    @State private var person: String?
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if WideLayout.mayBeBigScreen {
            wide
        } else {
            people { push($0) }
        }
    }

    private var wide: some View {
        let list = ListBesideDetailWidth.list(in: width, hinge: nil)
        return people { id in if hasRoom { person = id } else { push(id) } }
            .environment(\.planPersonBeside, person)
            .frame(width: person == nil ? nil : list)
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .trailing) {
                if let person {
                    PlanPersonProfile(userId: person, path: $path, closes: true) { self.person = nil }
                        .id(person)
                        .frame(width: max(0, width - list))
                        .background(Theme.Color.appBg)
                        .overlay(alignment: .leading) {
                            Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea()
                        }
                        .accessibilityElement(children: .contain)
                        .accessibilityAction(.escape) { self.person = nil }
                        .accessibilityIdentifier("planPersonBeside")
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            // Too narrow for both now: the profile goes on over the list, where its Back is.
            .onChange(of: hasRoom) { _, hasRoom in
                guard !hasRoom, let open = person else { return }
                person = nil
                push(open)
            }
            // The list's cards and the profile take the page's whole width, not the reading column's.
            .readableColumnWidens(from: allowed ? ListBesideDetailWidth.minimumScreenWidth : .infinity)
    }

    private var allowed: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
    }

    private var hasRoom: Bool {
        allowed && width >= ListBesideDetailWidth.minimumScreenWidth
    }

    private func push(_ id: String) {
        path.append(.profile(userId: id))
    }
}

/// A person's profile in Plans: pushed over the page, or beside the list it was opened from (`closes`: an X instead of
/// Back).
struct PlanPersonProfile: View {
    let userId: String
    @Binding var path: [PlansRoute]
    var closes = false
    let onBack: @MainActor () -> Void

    var body: some View {
        PublicProfileView(
            userId: userId,
            onBack: onBack,
            onOpenMessages: { profile in path.append(.chat(.directMessage(with: profile))) },
            onOpenProfile: { otherId in path.append(.profile(userId: otherId)) },
            onOpenPost: { postId in path.append(.post(postId: postId)) },
            onClose: closes ? onBack : nil
        )
        .toolbar(.hidden, for: .navigationBar)
    }
}

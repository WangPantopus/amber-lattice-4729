//
//  ProfileHandshakesList.swift
//  Pantopus
//
//  Your own handshakes (CONTRACT P4.2 `GET /me/handshakes`), opened from "Met in person" on your page: each person
//  you met, by name, the day and the city, with Undo for 24 hours after it was made (gone with no trace for either)
//  and Remove after that (it leaves both pages). An unfinished handshake can be picked up again.
//

import SwiftUI

@Observable
@MainActor
final class ProfileHandshakesListModel {
    enum State: Equatable {
        case loading
        case loaded(ProfileMyHandshakesDTO)
        case failed
    }

    private(set) var state: State = .loading
    private(set) var working: String?
    var problem: String?

    func load() async {
        do {
            let mine: ProfileMyHandshakesDTO = try await APIClient.shared.request(ProfilePageEndpoints.myHandshakes())
            state = .loaded(mine)
        } catch is CancellationError {
            return
        } catch {
            if case .loaded = state { return }
            state = .failed
        }
    }

    func delete(_ met: ProfileMetDTO) async {
        working = met.id
        problem = nil
        defer { working = nil }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.deleteHandshake(id: met.id), as: EmptyResponse.self)
            ProfilePageChange.post()
            await load()
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't change that. Try again.")
        }
    }
}

struct ProfileHandshakesList: View {
    @State var model = ProfileHandshakesListModel()
    let onShakeHands: () -> Void
    let onOpenPerson: (String) -> Void
    let onClose: () -> Void

    @State private var undoing: ProfileMetDTO?
    @State private var removing: ProfileMetDTO?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text(
                        "Each person you met, confirmed on both phones. You can undo one for 24 hours; "
                            + "after that, either of you can remove it."
                    )
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    switch model.state {
                    case .loading:
                        ProfileCardColumns(items: [0, 1], id: \.self) { _ in Shimmer(height: 72, cornerRadius: 20) }
                    case .failed:
                        Text("Couldn't open your handshakes.").scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
                        GhostButton(title: "Try again") { await model.load() }
                    case let .loaded(mine):
                        list(mine)
                    }
                    if let problem = model.problem {
                        Text(problem).scaledFont(14).foregroundStyle(Theme.Color.error).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(Spacing.s4)
            }
            .tellsCardItsHeight()
            .background(Theme.Color.appBg)
            .profileColumn()
            .navigationTitle("Met in person")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onClose)
                }
            }
            .closesOnEscape(enabled: model.working == nil, perform: onClose)
        }
        .task { await model.load() }
        .alert(
            "Undo your handshake with \(name(undoing))?",
            isPresented: Binding(get: { undoing != nil }, set: { if !$0 { undoing = nil } })
        ) {
            Button("Undo", role: .destructive) {
                guard let met = undoing else { return }
                Task { await model.delete(met) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It's gone for both of you, with no trace.")
        }
        .alert(
            "Remove your handshake with \(name(removing))?",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })
        ) {
            Button("Remove", role: .destructive) {
                guard let met = removing else { return }
                Task { await model.delete(met) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It leaves both your pages.")
        }
        .accessibilityIdentifier("profileHandshakesList")
    }

    private func name(_ met: ProfileMetDTO?) -> String {
        met?.them?.name ?? "them"
    }

    @ViewBuilder
    private func list(_ mine: ProfileMyHandshakesDTO) -> some View {
        if let open = mine.open, open.state != .ended, open.state != .made {
            ProfileBlockCard(padded: false) {
                ProfileTileRow(
                    tile: ProfileTile(icon: .users, tint: .me),
                    title: "A handshake isn't finished",
                    detail: "Pick it up again before it runs out.",
                    action: onShakeHands
                )
            }
        }
        if mine.handshakes.isEmpty {
            Text("No handshakes yet.")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        ProfileCardColumns(items: mine.handshakes, id: \.id) { met in
            row(met)
        }
    }

    private func row(_ met: ProfileMetDTO) -> some View {
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Button {
                    if let target = met.them?.userId ?? met.them?.username { onOpenPerson(target) }
                } label: {
                    HStack(spacing: Spacing.s3) {
                        ProfileCreditAvatar(name: met.them?.name, url: met.them?.portraitURL.flatMap(URL.init(string:)))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(met.text)
                                .scaledFont(16, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .fixedSize(horizontal: false, vertical: true)
                            if let detail = met.detail {
                                Text(detail)
                                    .scaledFont(13)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerRowHoverPastEdges(vertical: 6)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
                GhostButton(title: met.canUndo ? "Undo" : "Remove", isLoading: model.working == met.id) {
                    if met.canUndo { undoing = met } else { removing = met }
                }
                .accessibilityIdentifier(met.canUndo ? "profileHandshakeListUndo" : "profileHandshakeListRemove")
            }
        }
        .accessibilityIdentifier("profileHandshakeRow")
    }
}

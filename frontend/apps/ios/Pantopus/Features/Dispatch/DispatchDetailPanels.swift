//
//  DispatchDetailPanels.swift
//  Pantopus
//
//  Parts of a request's page (Track A Sub-Wave 2A): who was asked, the job as it was asked, the proof the one who did
//  it left, the question before it is cancelled and the words of its pill. Photos wrap into rows on a big screen, so all
//  are seen at once.
//

import SwiftUI

/// Asked, with no answer yet: who was asked. On a big screen each business with its picture, next to each other.
struct DispatchWaitingPanel: View {
    let dispatch: DispatchDTO
    @ScaledMetric private var narrowest: CGFloat = 200

    var body: some View {
        DispatchPanel(identifier: "dispatch.detail.waiting") {
            DispatchNote(
                text: dispatch.asksPeople
                    ? "Asked privately. We'll tell you when someone says yes."
                    : "Asked privately. Quotes show here and in Needs you as they arrive.",
                icon: .clock
            )
            if !dispatch.invitedBusinesses.isEmpty {
                if WideLayout.isBigScreen {
                    DispatchHeading(text: "You asked")
                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: narrowest), spacing: Spacing.s4, alignment: .topLeading)],
                        alignment: .leading,
                        spacing: Spacing.s3
                    ) {
                        ForEach(dispatch.invitedBusinesses) { DispatchBusinessLine(business: $0) }
                    }
                } else {
                    Text("You asked: " + dispatch.invitedBusinesses.map(\.shownName).joined(separator: ", "))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}

/// The job: its words, the allowed facts and the photos.
struct DispatchJobPanel: View {
    let scope: DispatchScopeDTO
    let isMine: Bool
    /// Over its words; without it where a heading stands over the card.
    var hasHeading = true
    /// The photos' tiles are at least this wide on a big screen: larger where a business reads the job to price it.
    var photoSize: CGFloat = 92
    /// Its words and one small row of photos, without the facts: over the job's price, which stays near.
    var isBrief = false

    var body: some View {
        DispatchPanel(identifier: "dispatch.detail.job") {
            if hasHeading { DispatchHeading(text: isMine ? "What you asked for" : "What they asked for") }
            if let summary = scope.summary, !summary.isEmpty {
                Text(summary)
                    .scaledFont(14.5)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !isBrief { DispatchScopeRows(scope: scope) }
            if !scope.photos.isEmpty { DispatchPhotoStrip(photos: scope.photos, wideSize: photoSize, isRow: isBrief) }
        }
    }
}

/// The photos and the note of the finished work.
struct DispatchProofPanel: View {
    let proof: DispatchProofDTO
    let isMine: Bool

    var body: some View {
        DispatchPanel(identifier: "dispatch.detail.proof") {
            DispatchHeading(text: isMine ? "What you left" : "What they left")
            if !proof.media.isEmpty { DispatchPhotoStrip(photos: proof.media, size: 96, wideSize: 150) }
            if let notes = proof.notes, !notes.isEmpty {
                Text(notes)
                    .scaledFont(14.5)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// "Cancel this request?", at the button that asks it (`DialogPlace`).
struct DispatchCancelDialog: ViewModifier {
    let place: DialogPlace
    @Binding var isAsked: Bool
    /// What cancelling does, for whoever asks.
    let words: String
    /// The requester may say why with the same tap; whoever does the job isn't asked.
    let asksWhy: Bool
    let onCancel: @MainActor (DispatchCancelReason?) async -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Cancel this request?",
            isPresented: place.isPresented(isAsked ? "cancel" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            if asksWhy {
                ForEach(DispatchCancelReason.allCases, id: \.rawValue) { reason in
                    Button("Cancel: \(reason.label.lowercased())", role: .destructive) { Task { await onCancel(reason) } }
                }
            }
            Button(asksWhy ? "Cancel without a reason" : "Cancel request", role: .destructive) { Task { await onCancel(nil) } }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text(asksWhy ? "\(words) Say why if you\u{2019}d like. Only you see it here." : words)
        }
    }
}

/// The requester's finished job in the record of the home it was done at: while it can go there, and once it is there.
struct DispatchHomeSave: View {
    let dispatch: DispatchDTO
    let onSaved: @MainActor () async -> Void

    var body: some View {
        if dispatch.role == "requester", let home {
            FinishedJobHomeSave(job: .request(id: dispatch.id, home: home), isSaved: dispatch.homeLogId != nil, onSaved: onSaved)
        }
    }

    private var home: FinishedJobHomeDTO? {
        guard dispatch.actions.reviewHomeSave || dispatch.homeLogId != nil, let id = dispatch.homeId else { return nil }
        let place = dispatch.address?.shown?.replacingOccurrences(of: "\n", with: ", ")
        return FinishedJobHomeDTO(id: id, name: dispatch.address?.line1 ?? "your home", address: place)
    }
}

extension DispatchDTO {
    /// The pill: the requester's and the doer's from the dispatch's status; a business's from its own invite.
    var statusWords: String? {
        if let status, !status.isEmpty {
            if goods?.item?.side == "want", status == "routing" { return "Watching" }
            return DispatchStatusLook.words(status, role: role, routeMode: routeMode)
        }
        return switch invite?.status {
        case "sent": "New"
        case "quoted": "Quote sent"
        case "released": "Filled"
        case "expired": "Closed"
        default: nil
        }
    }
}

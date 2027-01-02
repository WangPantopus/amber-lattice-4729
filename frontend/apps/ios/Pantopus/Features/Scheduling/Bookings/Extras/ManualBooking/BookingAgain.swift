//
//  BookingAgain.swift
//  Pantopus
//
//  "Rebook" on a business's booking: the earlier booking the form is filled in from, and whether the new one keeps its
//  customer's Pantopus account. The server decides that from the name, email and phone; "Unlink" books without it.
//

import SwiftUI

@Observable
@MainActor
final class BookingAgain {
    let fromId: String
    private let owner: SchedulingOwner
    private let client: SchedulingClient
    private(set) var earlier: EarlierBooking?
    private(set) var isUnlinked = false
    /// "Linked to Priya's Pantopus account"
    private(set) var linkText: String?

    init?(owner: SchedulingOwner, fromId: String?, client: SchedulingClient) {
        guard case .business = owner, let fromId, !fromId.isEmpty else { return nil }
        self.owner = owner
        self.fromId = fromId
        self.client = client
    }

    /// The booking goes out as one made from the earlier one. Not when that one couldn't be read: the form starts empty.
    var isLinked: Bool {
        earlier != nil && !isUnlinked
    }

    func read() async {
        guard earlier == nil else { return }
        let response: EarlierBookingResponse? = try? await client.request(SchedulingEndpoints.getBooking(owner: owner, id: fromId))
        earlier = response?.booking
    }

    /// Asked again as the form changes; a newer question ends this one.
    func ask(_ person: Person) async {
        guard isLinked else { return }
        do {
            try await Task.sleep(for: .milliseconds(400))
            let answer: RebookAccountResponse = try await client.request(
                SchedulingEndpoints.rebookAccount(
                    owner: owner,
                    RebookAccountRequest(
                        fromBookingId: fromId,
                        inviteeName: person.name,
                        inviteeEmail: person.email ?? "",
                        inviteePhone: person.phone ?? ""
                    )
                )
            )
            guard !Task.isCancelled, isLinked else { return }
            linkText = answer.text
        } catch {
            guard !Task.isCancelled else { return }
            linkText = nil
        }
    }

    func unlink() {
        isUnlinked = true
        linkText = nil
    }

    /// Who the form books in, as it stands.
    struct Person: Equatable {
        let name: String
        let email: String?
        let phone: String?
    }
}

/// "Linked to Priya's Pantopus account · Unlink"; nothing when the booking keeps no account.
struct BookingAgainLine: View {
    let again: BookingAgain?

    var body: some View {
        if let again, let text = again.linkText {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                Text("\(text) ·")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("manualBooking.linked")
                Button { again.unlink() } label: {
                    Text("Unlink")
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .underline()
                        .foregroundStyle(Theme.Color.appText)
                        .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Books this without their Pantopus account.")
                .accessibilityIdentifier("manualBooking.unlink")
                Spacer(minLength: 0)
            }
        }
    }
}

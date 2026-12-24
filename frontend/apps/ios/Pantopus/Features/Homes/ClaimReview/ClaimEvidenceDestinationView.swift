import SwiftUI

/// Reopen only an exact claim found in this account's authenticated claim list.
struct ClaimEvidenceDestinationView: View {
    let claimId: String
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @State private var client = PrivateClaimEvidenceClient()
    @State private var evidence: PrivateClaimEvidenceViewModel?
    @State private var error: String?

    var body: some View {
        Group {
            if let evidence {
                PrivateClaimEvidenceView(model: evidence, showsDismissButton: false)
                    .id(evidence.id)
            } else if let error {
                VStack(spacing: 16) {
                    Text(error)
                    Button("Retry") { Task { await load() } }
                }.padding()
            } else { ProgressView() }
        }
        .navigationTitleUnlessBesideList("Claim documents")
        .task { await load() }
        .onDisappear { client.retire() }
    }

    private func load() async {
        // Back from another tab, the client this page had is retired. Beside the list there's no Back to open the claim
        // again with (its row is the open one), so the same person in the same session goes on with a new client.
        if isOpenedBesideList, let renewed = client.renewedInOpeningSession() {
            client = renewed
            evidence = nil
        }
        do {
            let response = try await client.claims()
            guard let claim = response.claims.first(where: { $0.id == claimId }) else { throw APIError.notFound }
            try client.requireCurrent()
            let type: ClaimVerificationType? = claim.status == "under_review"
                ? (claim.claimType == "resident" ? .residency : .owner) : nil
            evidence = PrivateClaimEvidenceViewModel(
                homeId: claim.homeId,
                claimId: claim.id,
                claimant: true,
                uploadType: type,
                client: client
            )
            error = nil
        } catch { self.error = HomeClaimReviewError.message(for: error) }
    }
}

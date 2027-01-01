// Admin claim detail, private evidence, approval requirements and review actions.

import SwiftUI

public struct ReviewClaimDetailView: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.besideList) private var besideList
    @State private var viewModel: ReviewClaimDetailViewModel
    @State private var showRejectSheet = false
    @State private var rejectNote: String = ""
    @State private var showChallengeSheet = false
    @State private var evidenceTarget: PrivateClaimEvidenceViewModel?
    @State private var verdictBarHeight: CGFloat = 0
    private let onClose: @MainActor () -> Void

    public init(
        viewModel: ReviewClaimDetailViewModel,
        onClose: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onClose = onClose
    }

    public var body: some View {
        Group {
            switch viewModel.state {
            case .loading:
                loadingShell
            case let .loaded(detail):
                loadedShell(detail)
            case let .error(message):
                errorShell(message: message)
            }
        }
        .accessibilityIdentifier("reviewClaimDetail")
        // Beside the queue the bar's Back is the queue's.
        .navigationBarBackButtonHidden(!isOpenedBesideList)
        .task { await viewModel.load() }
        .sheet(item: $evidenceTarget, onDismiss: { Task { await viewModel.load() } }, content: { target in
            PrivateClaimEvidenceView(model: target)
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
                .presentationSizingPageOnIPad()
        })
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s10)
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.clearToast()
                    }
            }
        }
        .sheet(isPresented: $showRejectSheet) {
            ReviewClaimNoteCaptureSheet(
                title: "Reject claim",
                prompt: "Optionally include a reason to save with this review.",
                placeholder: "e.g. The deed doesn't match the address.",
                primaryTitle: "Reject claim",
                primaryRole: .destructive,
                note: $rejectNote,
                isSubmitting: viewModel.reviewingAction == .reject
            ) {
                Task {
                    let ok = await viewModel.review(.reject, note: rejectNote.isEmpty ? nil : rejectNote)
                    if ok {
                        showRejectSheet = false
                        rejectNote = ""
                        besideList?.itemChanged()
                    }
                }
            } onCancel: {
                showRejectSheet = false
                rejectNote = ""
            }
        }
        .sheet(
            isPresented: $showChallengeSheet,
            onDismiss: { viewModel.resetChallengeComposer() },
            content: {
                ChallengeComposerSheet(
                    claimantFirstName: challengeClaimantName,
                    coOwnerCount: 2,
                    question: challengeQuestionBinding,
                    selectedReasons: viewModel.selectedReasons,
                    isSubmitting: viewModel.reviewingAction == .challenge,
                    canSend: viewModel.canSendChallenge,
                    onToggleReason: { viewModel.toggleReason($0) },
                    onSend: {
                        Task {
                            let ok = await viewModel.submitChallenge()
                            if ok {
                                showChallengeSheet = false
                                besideList?.itemChanged()
                            }
                        }
                    },
                    onBack: { showChallengeSheet = false }
                )
            }
        )
    }

    // MARK: - Bindings / derived

    private var challengeQuestionBinding: Binding<String> {
        Binding(
            get: { viewModel.challengeQuestion },
            set: { viewModel.challengeQuestion = $0 }
        )
    }

    private var challengeClaimantName: String {
        guard case let .loaded(detail) = viewModel.state else { return "the claimant" }
        return ReviewClaimMap.firstName(detail.claimant?.name ?? detail.claimant?.username)
    }

    // MARK: - Shells

    private var loadingShell: some View {
        ContentDetailShell(
            title: "Review claim",
            onBack: onClose,
            header: {
                Shimmer(height: 96, cornerRadius: Radii.xl)
                    .padding(.horizontal, Spacing.s4)
            },
            body: {
                VStack(spacing: Spacing.s3) {
                    Shimmer(height: 96, cornerRadius: Radii.xl)
                    Shimmer(height: 160, cornerRadius: Radii.xl)
                    Shimmer(height: 200, cornerRadius: Radii.xl)
                }
                .padding(.horizontal, Spacing.s4)
            }
        )
        .headerBeside()
    }

    private func errorShell(message: String) -> some View {
        ContentDetailShell(
            title: "Review claim",
            onBack: onClose,
            header: { EmptyView() },
            body: {
                EmptyState(
                    icon: .alertCircle,
                    headline: "Couldn't load this claim",
                    subcopy: message,
                    cta: EmptyState.CTA(title: "Try again") {
                        await viewModel.load()
                    }
                )
                .padding(.horizontal, Spacing.s4)
            }
        )
    }

    @ViewBuilder
    private func loadedShell(_ detail: AdminClaimDetailResponse) -> some View {
        let isReviewable = Self.reviewableStates.contains(detail.claim.state) && !detail.claim.requiresDisputeReview
        ContentDetailShell(
            title: "Review claim",
            onBack: onClose,
            header: {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    HomeCard(home: detail.home)
                        .accessibilityIdentifier("reviewClaimDetail_home")
                    if isReviewable {
                        HomeDetailPart(.panel) {
                            approvalSection(detail)
                            approveAsSection(detail)
                                // The panel keeps 96 pt free for its button; the verdict's card is taller.
                                .padding(.bottom, max(0, verdictBarHeight - Spacing.s16))
                        }
                    }
                }
                .padding(.horizontal, Spacing.s4)
            },
            body: {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    OverlineSection(title: "Claimant") {
                        ClaimantCard(model: ReviewClaimMap.claimantModel(detail, reviewable: isReviewable))
                            .accessibilityIdentifier("reviewClaimDetail_claimant")
                    }
                    if isReviewable {
                        HomeDetailPart(.page) { approvalSection(detail) }
                        OverlineSection(title: evidenceOverline(detail.evidence.count)) {
                            evidenceContent(detail.evidence)
                                .accessibilityIdentifier("reviewClaimDetail_evidence")
                            // Nothing to open until the claimant uploads something.
                            if !detail.evidence.isEmpty {
                                Button { evidenceTarget = viewModel.makeEvidenceViewModel() } label: {
                                    Text("Review private documents").pointerHighlight(outset: Spacing.s2)
                                }
                                .disabled(viewModel.reviewingAction != nil || detail.claim.requiresDisputeReview)
                            }
                        }
                    }
                    if let statement = ReviewClaimMap.statement(for: detail.claim) {
                        OverlineSection(title: "Review note") {
                            StatementBlock(
                                statement: statement,
                                attribution: ReviewClaimMap.statementAttribution(detail)
                            )
                            .accessibilityIdentifier("reviewClaimDetail_statement")
                        }
                    }
                    if detail.claim.requiresDisputeReview {
                        Text("This home already has an owner, or the claim is disputed. Decide it at pantopus.com.")
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    } else if !isReviewable {
                        TerminalStateBanner(state: detail.claim.state)
                            .accessibilityIdentifier("reviewClaimDetail_terminal")
                    } else {
                        HomeDetailPart(.page) {
                            approveAsSection(detail)
                                .padding(.bottom, dynamicTypeSize.isAccessibilitySize ? 0 : verdictBarHeight)
                        }
                        if dynamicTypeSize.isAccessibilitySize { verdictBar(detail) }
                    }
                }
                .padding(.horizontal, Spacing.s4)
            },
            cta: {
                if isReviewable, !dynamicTypeSize.isAccessibilitySize {
                    verdictBar(detail)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { verdictBarHeight = $0 }
                } else {
                    EmptyView()
                }
            }
        )
        // On a big screen: the Home, what approving needs and the verdict in a panel, the claimant and the evidence
        // beside it.
        .headerBeside()
    }

    @ViewBuilder
    private func approvalSection(_ detail: AdminClaimDetailResponse) -> some View {
        if let approval = detail.approval {
            OverlineSection(title: "Before you approve") {
                ReviewClaimApprovalSection(approval: approval, detail: detail, viewModel: viewModel)
            }
        }
    }

    private func approveAsSection(_ detail: AdminClaimDetailResponse) -> some View {
        OverlineSection(title: "Approve as") { ApprovalChoiceCard(detail: detail, viewModel: viewModel) }
    }

    private func verdictBar(_ detail: AdminClaimDetailResponse) -> some View {
        VerdictBar(
            reviewingAction: viewModel.reviewingAction,
            acceptBlockedReason: viewModel.acceptBlockedReason(detail),
            acceptLabel: viewModel.acceptLabel(detail),
            onAccept: { Task { if await viewModel.review(.approve) { besideList?.itemChanged() } } },
            onChallenge: {
                viewModel.prepareChallengeComposer()
                showChallengeSheet = true
            },
            onReject: { showRejectSheet = true }
        )
    }

    @ViewBuilder
    private func evidenceContent(_ evidence: [AdminClaimEvidenceDTO]) -> some View {
        if evidence.isEmpty {
            HStack(spacing: Spacing.s2) {
                Icon(.alertCircle, size: 20, color: Theme.Color.warning)
                Text("No documents uploaded yet")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.warning)
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.warningBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl))
        } else {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(ReviewClaimMap.evidenceItems(evidence)) { item in
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(item.title).font(.headline)
                        Text(item.meta).font(.caption).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurfaceMuted)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                }
                Text("Evidence metadata is shown here. Legacy documents require a private re-upload.")
                    .font(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    private func evidenceOverline(_ count: Int) -> String {
        "Evidence · \(count) \(count == 1 ? "item" : "items")"
    }

    private static let reviewableStates: Set<String> = [
        "submitted",
        "pending_review",
        "needs_more_info",
        "pending_challenge_window",
        "disputed"
    ]
}

// MARK: - DTO → presentation mapping

/// Maps the admin claim DTO into the reshaped A13.3 view models. The
/// claim record still lacks dedicated ownership-share, phone-verification,
/// mutual-owner, and claimant-statement fields, so those design-only
/// surfaces use the A13.3 review-copy stub until the backend grows them.
enum ReviewClaimMap {
    static func firstName(_ name: String?) -> String {
        guard let name, let first = name.split(separator: " ").first else { return "the claimant" }
        return String(first)
    }

    static func claimantModel(_ detail: AdminClaimDetailResponse, reviewable: Bool) -> ClaimantCardModel {
        let claimant = detail.claimant
        let name = claimant?.name ?? claimant?.username ?? "Unknown claimant"
        return ClaimantCardModel(
            name: name,
            email: claimant?.email,
            gradient: AdminClaimAvatarGradient.gradient(for: claimant?.id ?? name),
            pendingLabel: reviewable ? pendingLabel(for: detail.claim) : nil,
            shareValue: shareValue(for: detail.claim),
            shareDescriptor: shareDescriptor(for: detail.claim),
            trustChips: trustChips(for: detail.claim, evidenceCount: detail.evidence.count)
        )
    }

    static func pendingLabel(for claim: AdminClaimRecordDTO) -> String? {
        guard let date = parseDate(claim.createdAt) else { return "Pending" }
        let days = max(0, Int(Date().timeIntervalSince(date) / 86400))
        return days == 0 ? "Filed today" : "Pending \(days)d"
    }

    /// A claim records no ownership share, so none is shown.
    static func shareValue(for _: AdminClaimRecordDTO) -> String {
        ""
    }

    static func shareDescriptor(for claim: AdminClaimRecordDTO) -> String {
        switch claim.claimType {
        case "resident": "Residency at this address"
        case "admin": "An admin role at this home"
        default: "Ownership of this home"
        }
    }

    static func trustChips(for claim: AdminClaimRecordDTO, evidenceCount _: Int) -> [TrustChipModel] {
        if claim.identityStatus == "verified" {
            return [TrustChipModel(icon: .badgeCheck, label: "Identity confirmed", tone: .success)]
        }
        return [TrustChipModel(icon: .shieldAlert, label: "Identity not confirmed", tone: .warn)]
    }

    static func evidenceItems(_ evidence: [AdminClaimEvidenceDTO]) -> [EvidenceItemModel] {
        evidence.map { item in
            EvidenceItemModel(
                id: item.id,
                kind: kind(for: item),
                title: AdminClaimEvidenceLabel.display(for: item.evidenceType),
                meta: evidenceMeta(item),
                badge: yearBadge(item.createdAt)
            )
        }
    }

    static func evidenceExtraCount(_ evidence: [AdminClaimEvidenceDTO]) -> Int {
        max(0, evidence.count - 4)
    }

    static func statement(for claim: AdminClaimRecordDTO) -> String? {
        let note = claim.reviewNote?.trimmingCharacters(in: .whitespacesAndNewlines)
        return note?.isEmpty == false ? note : nil
    }

    static func statementAttribution(_: AdminClaimDetailResponse) -> String? {
        nil
    }

    // MARK: Private

    private static func kind(for item: AdminClaimEvidenceDTO) -> EvidenceKind {
        if item.mimeType?.hasPrefix("image/") == true { return .photo }
        let type = item.evidenceType.lowercased()
        if type.contains("deed") || type.contains("title") { return .deed }
        if type.contains("utility") || type.contains("bill") { return .utility }
        if type.contains("statement") || type.contains("signature")
            || type.contains("signed") || type.contains("affidavit") {
            return .signedStatement
        }
        return .deed
    }

    private static func evidenceMeta(_ item: AdminClaimEvidenceDTO) -> String {
        let eligibility: String = if item.eligibleForReview == true {
            "Eligible verified evidence"
        } else if item.availabilityCode == "CLAIM_EVIDENCE_PRIVATE_REUPLOAD_REQUIRED" {
            "Private re-upload required"
        } else {
            "Not verified for approval"
        }
        var parts: [String] = [eligibility]
        if let size = item.fileSize, size > 0 {
            parts.append(sizeLabel(size))
        }
        return parts.joined(separator: " · ")
    }

    private static func fileTypeLabel(_ item: AdminClaimEvidenceDTO) -> String {
        if let mime = item.mimeType {
            if mime.contains("pdf") { return "PDF" }
            if mime.hasPrefix("image/") { return "JPG" }
        }
        if let name = item.fileName, let ext = name.split(separator: ".").last {
            return ext.uppercased()
        }
        return "FILE"
    }

    private static func sizeLabel(_ bytes: Int) -> String {
        if bytes >= 1_048_576 {
            return String(format: "%.1f MB", Double(bytes) / 1_048_576)
        }
        return "\(max(1, bytes / 1024)) KB"
    }

    private static func yearBadge(_ iso: String) -> String? {
        guard let date = parseDate(iso) else { return nil }
        let year = Calendar.current.component(.year, from: date)
        return String(year)
    }

    private static func parseDate(_ iso: String) -> Date? {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }
}

// MARK: - Home card

private struct HomeCard: View {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let home: AdminClaimHomeDTO?

    var body: some View {
        HStack(spacing: Spacing.s3) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.md)
                    .fill(Theme.Color.businessBg)
                    .frame(width: 40, height: 40)
                Icon(.mapPin, size: 20, color: Theme.Color.business)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(home?.name?.isEmpty == false ? (home?.name ?? "") : (home?.address ?? "Unknown home"))
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                let extras = [home?.address, home?.city, home?.state, home?.zipcode]
                    .compactMap { $0?.isEmpty == false ? $0 : nil }
                if !extras.isEmpty {
                    Text(extras.joined(separator: ", "))
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 2)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl)
                .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
        )
    }
}

#Preview {
    NavigationStack {
        ReviewClaimDetailView(
            viewModel: ReviewClaimDetailViewModel(claimId: "preview-claim")
        ) {}
    }
}

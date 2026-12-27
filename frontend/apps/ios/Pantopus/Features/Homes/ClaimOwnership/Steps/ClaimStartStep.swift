//
//  ClaimStartStep.swift
//  Pantopus
//
//  A12.3 FrameStart — home chip, requirements card, and verification explainer.
//

import SwiftUI

struct ClaimStartStep: View {
    let content: ClaimOwnershipStartContent
    /// VERIFY2: "Confirm with your ID" comes before the document.
    let offersID: Bool
    /// Only true when the home has a verified owner AND the viewer is
    /// not already a member — RN's condition at
    /// `src/app/homes/[id]/claim-owner/index.tsx:52`.
    let showsAskVerifiedOwner: Bool
    let selectedMethod: ClaimStartMethod
    let onSelectMethod: @MainActor (ClaimStartMethod) -> Void
    /// Nil until it is tapped: closed on phones, open on a big screen, where it stands beside what is needed.
    @State private var isWhyExpanded: Bool?
    /// The wizard shows this Home beside the step already.
    @Environment(\.livePreviewIsShown) private var showsHomeBeside

    init(
        content: ClaimOwnershipStartContent = ClaimOwnershipSampleData.canonicalStart,
        offersID: Bool = false,
        showsAskVerifiedOwner: Bool = false,
        selectedMethod: ClaimStartMethod = .verifyOwnership,
        onSelectMethod: @escaping @MainActor (ClaimStartMethod) -> Void = { _ in }
    ) {
        self.content = content
        self.offersID = offersID
        self.showsAskVerifiedOwner = showsAskVerifiedOwner
        self.selectedMethod = selectedMethod
        self.onSelectMethod = onSelectMethod
    }

    var body: some View {
        // Where the step holds two columns: this Home and what is needed on the left, the ways to verify and why we ask on
        // the right. One column (phones, narrow windows) keeps this order and spacing.
        WideColumns {
            if !showsHomeBeside {
                ClaimHomeChip(label: content.homeLabel)
                    .placeColumn(.leading, order: 0)
            }
            if let contestedClaim = content.contestedClaim {
                ContestedClaimNotice(claim: contestedClaim)
                    .padding(.top, showsHomeBeside ? 0 : Spacing.s5)
                    .placeColumn(.leading, order: 1)
            }
            HeadlineBlock(
                content.isContested ? "File a competing claim" : "Let's verify you own this home",
                // With two ways to pick from, each says what it is itself.
                subtitle: offersID ? nil : (content.isContested ? contestedSubcopy : canonicalSubcopy)
            )
            .padding(.top, showsHomeBeside && content.contestedClaim == nil ? 0 : Spacing.s5)
            .placeColumn(.leading, order: 2)
            if showsAskVerifiedOwner || offersID {
                ClaimMethodPicker(
                    offersID: offersID,
                    asksOwner: showsAskVerifiedOwner,
                    selected: selectedMethod,
                    onSelect: onSelectMethod
                )
                .padding(.top, Spacing.s5)
                .placeColumn(.trailing, order: 3, trimsTop: Spacing.s5)
            }
            if selectedMethod == .confirmWithID {
                FastCheckNote(icon: .lock, text: HomeVerifyWords.ownerConsent, ink: Theme.Color.primaryInkStrong)
                    .accessibilityIdentifier("claimOwnership_idConsent")
                    .padding(.top, Spacing.s5)
                    .placeColumn(.leading, order: 4)
            }
            if selectedMethod == .verifyOwnership {
                RequirementsCardBlock(rows: requirementsRows)
                    .padding(.top, Spacing.s5)
                    .placeColumn(.leading, order: 4)
                WhyWeAskSection(isExpanded: whyExpanded)
                    .padding(.top, Spacing.s5)
                    .placeColumn(.trailing, order: 5, trimsTop: Spacing.s5)
            }
        }
    }

    private var whyExpanded: Binding<Bool> {
        Binding(get: { isWhyExpanded ?? WideLayout.isBigScreen }, set: { isWhyExpanded = $0 })
    }

    private var canonicalSubcopy: String {
        "Submit a private document for review. Documents and claim decisions are checked separately."
    }

    private var contestedSubcopy: String {
        "Pantopus reviews your claim, and the current owner can’t see your documents."
    }

    private var requirementsRows: [RequirementsRow] {
        [
            RequirementsRow(
                id: "property-record",
                icon: .fileText,
                title: "Ownership document",
                subcopy: "Deed, closing disclosure or property tax statement."
            )
        ]
    }
}

/// A12.3 method picker. Rendered only when the home already has a
/// verified owner and the viewer is not a member, so a non-member can
/// ask the owners to add them instead of filing an ownership claim.
private struct ClaimMethodPicker: View {
    @ScaledMetric(relativeTo: .caption2) private var overlineSize = PantopusTextStyle.overline.size

    /// VERIFY2: the ID first, then the document in the newer words.
    var offersID = false
    var asksOwner = true
    let selected: ClaimStartMethod
    let onSelect: @MainActor (ClaimStartMethod) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Verification method", style: .overline, font: .system(size: overlineSize, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)

            if offersID {
                methodRow(
                    method: .confirmWithID,
                    icon: .idCard,
                    label: HomeVerifyWords.idTitle,
                    subcopy: HomeVerifyWords.ownerIDRow,
                    identifier: "claimOwnershipMethod.confirmWithID"
                )
            }
            methodRow(
                method: .verifyOwnership,
                icon: .fileText,
                label: offersID ? HomeVerifyWords.ownerDocument : "Upload ownership document",
                subcopy: offersID ? HomeVerifyWords.ownerDocumentRow : "Deed, tax bill, or closing disclosure.",
                identifier: "claimOwnershipMethod.verifyOwnership"
            )
            if asksOwner {
                methodRow(
                    method: .askVerifiedOwner,
                    icon: .users,
                    label: "Ask a verified owner to add me",
                    subcopy: "Sends a notification to verified owner(s). "
                        + "They can add you from Members with the role you need.",
                    identifier: "claimOwnershipMethod.askVerifiedOwner"
                )
            }
        }
        .accessibilityIdentifier("claimOwnershipMethodPicker")
    }

    private func methodRow(
        method: ClaimStartMethod,
        icon: PantopusIcon,
        label: String,
        subcopy: String,
        identifier: String
    ) -> some View {
        let isSelected = selected == method
        return Button { onSelect(method) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(isSelected ? Theme.Color.personalBg : Theme.Color.appSurfaceSunken)
                    .frame(width: 42, height: 42)
                    .overlay {
                        Icon(
                            icon,
                            size: 20,
                            strokeWidth: 2,
                            color: isSelected ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                        )
                    }
                VStack(alignment: .leading, spacing: 2) {
                    Text(label)
                        .scaledFont(16, weight: .regular)
                        .foregroundStyle(isSelected ? Theme.Color.primaryInk : Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                    Text(subcopy)
                        .scaledFont(12, weight: .regular)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: Spacing.s0)
                Circle()
                    .stroke(
                        isSelected ? Theme.Color.primary600 : Theme.Color.appBorderStrong,
                        lineWidth: 2
                    )
                    .frame(width: 22, height: 22)
                    .overlay {
                        if isSelected {
                            Circle().fill(Theme.Color.primary600).frame(width: 12, height: 12)
                        }
                    }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isSelected ? Theme.Color.primary50 : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(
                        isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                        lineWidth: 1.5
                    )
            }
            .pointerCardHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : [.isButton])
        .accessibilityLabel("\(label). \(subcopy)")
        .accessibilityIdentifier(identifier)
    }
}

private struct ContestedClaimNotice: View {
    let claim: ClaimOwnershipContestedClaim

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Circle()
                    .fill(Theme.Color.warningSolid)
                    .frame(width: 30, height: 30)
                    .overlay {
                        Icon(.users, size: 15, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                    }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(claim.title)
                        .scaledFont(16, weight: .regular)
                        .foregroundStyle(Theme.Color.warning)
                    Text(claim.body)
                        .scaledFont(12, weight: .regular)
                        .foregroundStyle(Theme.Color.appTextStrong)
                }
            }
            ClaimantChip(claim: claim)
        }
        .padding(Spacing.s4)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.warningLight, lineWidth: 1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("claimOwnershipContestedNotice")
    }
}

private struct ClaimantChip: View {
    let claim: ClaimOwnershipContestedClaim

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Text(claim.claimantInitials)
                .scaledFont(12, weight: .regular)
                .foregroundStyle(Theme.Color.business)
                .frame(width: 28, height: 28)
                .background(Theme.Color.businessBg)
                .clipShape(Circle())
            Text("\(claim.claimantName) · \(claim.filedLabel) · \(claim.statusLabel)")
                .scaledFont(12, weight: .regular)
                .foregroundStyle(Theme.Color.appTextStrong)
                .frame(maxWidth: .infinity, alignment: .leading)
            Icon(.lock, size: 13, color: Theme.Color.appTextMuted)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.warningLight, lineWidth: 1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Existing claimant \(claim.claimantName), \(claim.filedLabel), \(claim.statusLabel)")
        .accessibilityIdentifier("claimOwnershipExistingClaimant")
    }
}

private struct WhyWeAskSection: View {
    @Binding var isExpanded: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Button {
                withPantopusAnimation(.componentState, reduceMotion: reduceMotion) {
                    isExpanded.toggle()
                }
            } label: {
                HStack(spacing: Spacing.s3) {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.appSurface)
                        .frame(width: 28, height: 28)
                        .overlay {
                            Icon(.shieldCheck, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                        }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Why we ask")
                            .scaledFont(16, weight: .regular)
                            .foregroundStyle(Theme.Color.primaryInkStrong)
                        Text("Documents help a reviewer check your connection to this Home.")
                            .scaledFont(12, weight: .regular)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Spacer(minLength: Spacing.s0)
                    Icon(
                        isExpanded ? .chevronUp : .chevronDown,
                        size: 16,
                        color: Theme.Color.primaryInk
                    )
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isExpanded ? "Hide why we ask" : "Show why we ask")
            .accessibilityIdentifier("claimOwnershipWhyWeAsk")

            if isExpanded {
                Text(
                    "A reviewer checks the ownership document for this Home. Uploading does not verify your identity " +
                        "or residency. Evidence access is limited to the claimant and authorized reviewers."
                )
                .scaledFont(12, weight: .regular)
                .foregroundStyle(Theme.Color.appTextStrong)
                .padding(.leading, Spacing.s10)
                .accessibilityIdentifier("claimOwnershipWhyWeAskDetail")
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.primary100, lineWidth: 1)
        }
    }
}

#Preview {
    VStack(alignment: .leading, spacing: Spacing.s5) {
        ClaimStartStep(content: ClaimOwnershipSampleData.canonicalStart)
        ClaimStartStep(content: ClaimOwnershipSampleData.contestedStart)
    }
    .padding()
    .background(Theme.Color.appBg)
}

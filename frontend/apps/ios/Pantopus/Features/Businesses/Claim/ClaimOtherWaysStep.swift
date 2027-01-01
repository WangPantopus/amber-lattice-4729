//
//  ClaimOtherWaysStep.swift
//  Pantopus
//
//  K6 Other ways to prove: the ways this business's record or listing
//  offers (email at its domain, a line on its website, a code in the mail,
//  a call or text to the listed phone, a document), and "Skip for now",
//  which keeps the page a draft.
//

import SwiftUI

struct ClaimOtherWaysStep: View {
    @Bindable var model: BusinessClaimModel

    var body: some View {
        if let candidate = model.candidate {
            ClaimIdentityChip(mode: model.mode)
            HeadlineBlock("Prove it another way", subtitle: "Pick the one that's easiest for \(candidate.name).")
            VStack(spacing: Spacing.s3) {
                ForEach(model.otherWays(for: candidate)) { proof in
                    ClaimWayCard(
                        proof: proof,
                        title: title(proof),
                        detail: detail(proof, candidate: candidate),
                        isSelected: model.otherWayChoice == proof
                    ) { model.otherWayChoice = proof }
                }
            }
            .accessibilityElement(children: .contain)
            if let refusal = model.refusal {
                ClaimRefusalNotice(refusal: refusal, model: model)
            }
            ClaimNotice(
                tone: .info,
                text: "An email or mailed code verifies you when a public record or listing names the same domain or "
                    + "address. If none does, your page isn't marked verified."
            )
            Button {
                Task { await model.skipForNow() }
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Skip for now")
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.primary600)
                    Text("Your page stays a draft. You can prove it's yours from your dashboard.")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .disabled(model.isWorking || model.businessId == nil)
            .accessibilityIdentifier("businessClaim.skip")
        }
    }

    private func title(_ proof: ClaimProof) -> String {
        switch proof {
        case .domainEmail: "Email at your domain"
        case .dnsTxt: "A line on your website"
        case .registryPhone: "A text to the phone on record"
        case .catalogPhone: "A text to your listed phone"
        case .mailCode: "A code in the mail"
        case .document: "A document"
        }
    }

    private func detail(_ proof: ClaimProof, candidate: BusinessFindCandidate) -> String {
        let domain = candidate.websiteDomain ?? "your website's domain"
        let phone = candidate.phoneDisplay?.claimTrimmed
        switch proof {
        case .domainEmail:
            return "We send a code to an address at \(domain). Free mail like Gmail doesn't count."
        case .dnsTxt:
            return "Add a short line to \(domain)'s DNS or home page. We check it in seconds."
        case .registryPhone:
            return phone.map { "We text a code to \($0), the phone \(candidate.sourceLabel) has on record." }
                ?? "We text a code to the phone \(candidate.sourceLabel) has on record."
        case .catalogPhone:
            // A record's own number is masked and isn't the listing's: name a number only when it is the listing's.
            guard !candidate.phoneMasked, let phone else { return "We text a code to the number on your business listing." }
            return "We text a code to \(phone), the number on your business listing."
        case .mailCode:
            return "A postcard with a code goes to your business address. About a week."
        case .document:
            return "Upload your license or registration. A person at Pantopus checks it."
        }
    }
}

/// One way to prove, as a radio card.
private struct ClaimWayCard: View {
    let proof: ClaimProof
    let title: String
    let detail: String
    let isSelected: Bool
    let onSelect: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Button(action: onSelect) {
            HStack(spacing: Spacing.s3) {
                if !dynamicTypeSize.isAccessibilitySize {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.businessBg)
                        .frame(width: 44, height: 44)
                        .overlay { Icon(proof.icon, size: 20, color: Theme.Color.business) }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                    Text(detail)
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s1)
                ZStack {
                    Circle()
                        .strokeBorder(isSelected ? Theme.Color.business : Theme.Color.appBorderStrong, lineWidth: 2)
                        .frame(width: 24, height: 24)
                    if isSelected {
                        Circle().fill(Theme.Color.business).frame(width: 12, height: 12)
                    }
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(isSelected ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isSelected ? 2 : 1)
            )
            .pointerCardHover(cornerRadius: Radii.xl)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(title). \(detail)")
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("businessClaim.way.\(proof.rawValue)")
    }
}

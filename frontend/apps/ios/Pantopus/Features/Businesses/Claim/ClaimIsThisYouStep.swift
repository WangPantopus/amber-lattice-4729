//
//  ClaimIsThisYouStep.swift
//  Pantopus
//
//  K2 Is this you?: one record in full, with its source and date and the
//  phone masked; "This is my business" or "None of these". Already claimed
//  and no phone on record are said here (K5).
//

import SwiftUI

struct ClaimIsThisYouStep: View {
    @Bindable var model: BusinessClaimModel

    var body: some View {
        if let candidate = model.candidate {
            ClaimIdentityChip(mode: model.mode)
            HeadlineBlock("Is this you?", subtitle: subtitle(candidate))
            ClaimRecordCard(candidate: candidate)
            notice(candidate)
        }
    }

    private func subtitle(_ candidate: BusinessFindCandidate) -> String {
        switch candidate.source {
        case _ where candidate.isFromWebsite: "We read this on your website. You can change any of it later."
        case "public_record": "We found this in \(candidate.sourceLabel)'s records."
        case "map_place": "We found this place on the map."
        default: "We found this business listing."
        }
    }

    @ViewBuilder
    private func notice(_ candidate: BusinessFindCandidate) -> some View {
        if candidate.alreadyClaimed, !candidate.claimedByThisBusiness {
            ClaimNotice(
                tone: .error,
                text: "Someone has already proved this business is theirs. If it's yours, write to us and a person "
                    + "will look into it."
            )
        } else if model.asksIfSameBusiness {
            ClaimNotice(
                tone: .warning,
                icon: .info,
                text: "The \(candidate.isPublicRecord ? "record" : "listing") says \(candidate.name). Is that this business?"
            )
        } else if let refusal = model.refusal {
            ClaimRefusalNotice(refusal: refusal, model: model)
        } else if candidate.hasNoPhoneOnRecord, ClaimProof.offered(by: candidate).first?.isPhone != true {
            ClaimNotice(
                tone: .warning,
                text: "\(candidate.sourceLabel) has no phone on this record, so we can't text you a code. "
                    + "You can still prove it another way."
            )
        } else {
            ClaimNotice(tone: .info, icon: howIcon(candidate), text: howItWorks(candidate))
        }
    }

    private func howIcon(_ candidate: BusinessFindCandidate) -> PantopusIcon {
        ClaimProof.offered(by: candidate).first?.icon ?? .info
    }

    /// The fastest proof, said before anything is sent.
    private func howItWorks(_ candidate: BusinessFindCandidate) -> String {
        let domain = candidate.websiteDomain ?? "your website"
        switch ClaimProof.offered(by: candidate).first ?? .document {
        case .registryPhone:
            return "To prove it's yours, we'll text a code to the phone \(candidate.sourceLabel) has on record. "
                + "It takes about a minute."
        case .catalogPhone:
            return "To prove it's yours, we'll text a code to the phone on this listing. It takes about a minute."
        case .domainEmail:
            return "To prove it's yours, we'll send a code to an email address at \(domain)."
        case .dnsTxt:
            return "To prove it's yours, you'll add a short line to \(domain). We check it in seconds."
        case .mailCode:
            return "To prove it's yours, we'll mail a code to this address. It takes about a week."
        case .document:
            return candidate.isFromWebsite
                ? "Next, look over the page we filled in. It gets the Verified mark later, once you upload your license "
                + "or registration."
                : "To prove it's yours, you'll upload your license or registration. A person at Pantopus checks it."
        }
    }
}

/// The record in full: name, place, licence, what they do, status, phone and website, and its source and date.
struct ClaimRecordCard: View {
    let candidate: BusinessFindCandidate
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            let header = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
                : AnyLayout(HStackLayout(spacing: Spacing.s3))
            header {
                if !dynamicTypeSize.isAccessibilitySize { ClaimBusinessGlyph() }
                VStack(alignment: .leading, spacing: 2) {
                    Text(candidate.name)
                        .scaledFont(18, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if !candidate.locality.isEmpty {
                        Text(candidate.locality)
                            .scaledFont(16)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                if !dynamicTypeSize.isAccessibilitySize { Spacer(minLength: Spacing.s1) }
                if candidate.alreadyClaimed, !candidate.claimedByThisBusiness {
                    ClaimStatusPill(label: "Claimed")
                }
            }
            .padding(.bottom, Spacing.s3)
            .accessibilityElement(children: .combine)
            ForEach(rows, id: \.label) { row in
                Divider()
                ClaimFactRow(label: row.label, value: row.value, dot: row.dot)
            }
            Divider()
            ClaimSourceFooter(icon: candidate.isPublicRecord ? .shield : candidate.badgeIcon, text: footer)
                .padding(.top, Spacing.s3)
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessClaim.record")
    }

    private struct Row {
        let label: String
        let value: String
        var dot = false
    }

    private var rows: [Row] {
        var rows: [Row] = []
        if let licence = candidate.licence, !licence.isEmpty { rows.append(Row(label: "License", value: licence)) }
        if let what = candidate.whatTheyDo { rows.append(Row(label: "Type", value: what)) }
        if let status = candidate.statusLine { rows.append(Row(label: "Status", value: status, dot: isActive)) }
        if let street = candidate.street, !street.isEmpty { rows.append(Row(label: "Address", value: street)) }
        // "Phone on record" is a record's own (masked) number; a tied listing's public number is just "Phone".
        if let phone = candidate.phoneDisplay?.claimTrimmed {
            rows.append(Row(label: candidate.phoneMasked ? "Phone on record" : "Phone", value: phone))
        } else if candidate.isPublicRecord {
            rows.append(Row(label: "Phone on record", value: "None"))
        }
        if let domain = candidate.websiteDomain?.claimTrimmed { rows.append(Row(label: "Website", value: domain)) }
        return rows
    }

    private var isActive: Bool {
        (candidate.status ?? "").lowercased().hasPrefix("activ")
    }

    private var footer: String {
        guard let checked = ClaimDates.checkedPhrase(candidate.checkedOn) else { return candidate.sourceLabel }
        return "\(candidate.sourceLabel) · \(checked)"
    }
}

/// "Licence    EXAMPGC123AB": a label and its value on one line, wrapping at large text.
struct ClaimFactRow: View {
    let label: String
    let value: String
    var dot = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.s3))
        layout {
            Text(label)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if !dynamicTypeSize.isAccessibilitySize { Spacer(minLength: Spacing.s2) }
            HStack(spacing: Spacing.s1) {
                if dot {
                    Circle().fill(Theme.Color.success).frame(width: 8, height: 8).accessibilityHidden(true)
                }
                Text(value)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(dynamicTypeSize.isAccessibilitySize ? .leading : .trailing)
            }
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .combine)
    }
}

/// "Washington L&I · checked today, Dec 2" under a card.
struct ClaimSourceFooter: View {
    let icon: PantopusIcon
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
            Icon(icon, size: 12, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Source: \(text)")
    }
}

enum ClaimNoticeTone {
    case info, warning, error, success
}

/// A sentence in a tinted box: how it works (info), what can't be done (warning), what was refused (error).
struct ClaimNotice<Actions: View>: View {
    let tone: ClaimNoticeTone
    var icon: PantopusIcon?
    let text: String
    @ViewBuilder let actions: () -> Actions

    init(tone: ClaimNoticeTone, icon: PantopusIcon? = nil, text: String, @ViewBuilder actions: @escaping () -> Actions) {
        self.tone = tone
        self.icon = icon
        self.text = text
        self.actions = actions
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(icon ?? defaultIcon, size: 18, color: foreground)
                    .accessibilityHidden(true)
                Text(text)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            actions()
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(background)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessClaim.notice")
    }

    private var defaultIcon: PantopusIcon {
        switch tone {
        case .info: .info
        case .warning: .alertCircle
        case .error: .alertCircle
        case .success: .shieldCheck
        }
    }

    private var foreground: Color {
        switch tone {
        case .info: Theme.Color.primary600
        case .warning: Theme.Color.warning
        case .error: Theme.Color.error
        case .success: Theme.Color.success
        }
    }

    private var background: Color {
        switch tone {
        case .info: Theme.Color.primary50
        case .warning: Theme.Color.warningBg
        case .error: Theme.Color.errorBg
        case .success: Theme.Color.successBg
        }
    }
}

extension ClaimNotice where Actions == EmptyView {
    init(tone: ClaimNoticeTone, icon: PantopusIcon? = nil, text: String) {
        self.init(tone: tone, icon: icon, text: text) { EmptyView() }
    }
}

extension String {
    var claimTrimmed: String? {
        trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : self
    }
}

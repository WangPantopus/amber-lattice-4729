//
//  ClaimFindStep.swift
//  Pantopus
//
//  K1 Find your business: one box (name, phone or licence number), results
//  from state records, business listings and the map in one list, each row
//  saying where it came from. Picking a row claims nothing.
//

import SwiftUI

struct ClaimFindStep: View {
    @Bindable var model: BusinessClaimModel
    @FocusState private var focused: Bool

    var body: some View {
        ClaimIdentityChip(mode: model.mode)
        HeadlineBlock(
            "Find your business",
            subtitle: "Type its name, phone or licence number. If it's in public records, we fill in the rest for you."
        )
        if let postcard = model.pendingPostcard {
            ClaimNotice(
                tone: .info,
                icon: .idCard,
                text: "A postcard with your code is on its way"
                    + (postcard.targetHint.map { " to \($0)" } ?? "") + ". Enter the code when it arrives."
            ) {
                ClaimOutlineButton(title: "Enter the code from your postcard") { model.enterPostcardCode() }
                    .accessibilityIdentifier("businessClaim.postcardCode")
            }
        }
        searchField
        resultsSection
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.info, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text("Picking one claims nothing. You prove it's yours on the next step.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private var searchField: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Business name, phone or licence")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            HStack(spacing: Spacing.s2) {
                Icon(.search, size: 16, color: Theme.Color.appTextSecondary)
                    .allowsHitTesting(false)
                TextField("e.g. Lacamas Gutter Co", text: $model.query)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appText)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .focused($focused)
                    .accessibilityLabel("Business name, phone or licence")
                    .accessibilityIdentifier("businessClaim.find.field")
                if !model.query.isEmpty {
                    Button {
                        model.query = ""
                    } label: {
                        Icon(.x, size: 14, color: Theme.Color.appTextSecondary)
                            .frame(width: 32, height: 32)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 48)
            .typesInFieldOnTap($focused)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(focused ? Theme.Color.business : Theme.Color.appBorder, lineWidth: focused ? 2 : 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .task {
            guard model.query.isEmpty else { return }
            // Focus set in the same pass as the field appears is dropped.
            try? await Task.sleep(nanoseconds: 150_000_000)
            focused = true
        }
    }

    @ViewBuilder private var resultsSection: some View {
        if model.isSearching, model.results.isEmpty {
            VStack(spacing: Spacing.s2) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 76, cornerRadius: Radii.lg) }
            }
            .accessibilityLabel("Searching")
        } else if let failure = model.searchFailure {
            ClaimNotice(tone: .warning, text: failure) {
                Button { model.retrySearch() } label: {
                    Text("Try again").frame(minHeight: 44).contentShape(Rectangle()).pointerHighlightsWords()
                }
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
            }
        } else if let searched = model.searchedQuery, model.results.isEmpty {
            ClaimNotice(
                tone: .info,
                text: "Nothing found for \u{201C}\(searched)\u{201D}. Try its name another way, its phone or its licence "
                    + "number, or enter it yourself below."
            )
        } else if !model.results.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(resultsHeader, style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                VStack(spacing: Spacing.s0) {
                    ForEach(Array(model.results.enumerated()), id: \.element.id) { index, candidate in
                        if index > 0 { Divider().padding(.leading, 76) }
                        ClaimResultRow(candidate: candidate) { model.pick(candidate) }
                    }
                }
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
            }
            .closesKeyboardFirst()
        }
    }

    private var resultsHeader: String {
        let count = model.results.count
        let found = count == 1 ? "1 found" : "\(count) found"
        return model.searchedNearby ? "\(found) near you" : found
    }
}

/// One result: the name, where and what, and the badge saying where it came from.
private struct ClaimResultRow: View {
    let candidate: BusinessFindCandidate
    let onPick: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Button(action: onPick) {
            HStack(spacing: Spacing.s3) {
                if !dynamicTypeSize.isAccessibilitySize { ClaimBusinessGlyph() }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(candidate.name)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                    if !subline.isEmpty {
                        Text(subline)
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.leading)
                    }
                    HStack(spacing: Spacing.s1) {
                        ClaimSourceBadge(candidate: candidate)
                        if candidate.alreadyClaimed, !candidate.claimedByThisBusiness {
                            ClaimStatusPill(label: "Claimed")
                        }
                    }
                }
                Spacer(minLength: Spacing.s1)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
            }
            .padding(Spacing.s3)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(a11yLabel)
        .accessibilityHint("Shows the record. Picking it claims nothing.")
        .accessibilityIdentifier("businessClaim.result.\(candidate.candidateId)")
    }

    private var subline: String {
        [candidate.locality, candidate.whatTheyDo ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var a11yLabel: String {
        var parts = [candidate.name]
        if !subline.isEmpty { parts.append(subline) }
        parts.append(candidate.badgeLabel)
        if candidate.alreadyClaimed, !candidate.claimedByThisBusiness { parts.append("Claimed") }
        return parts.joined(separator: ". ")
    }
}

/// The badge under a result or a record: where it came from.
struct ClaimSourceBadge: View {
    let candidate: BusinessFindCandidate

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(candidate.badgeIcon, size: 11, strokeWidth: 2.2, color: foreground)
            Text(candidate.badgeLabel)
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(foreground)
                .lineLimit(2)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(candidate.isPublicRecord ? Theme.Color.businessBg : Theme.Color.appSurfaceSunken)
        .clipShape(Capsule())
    }

    private var foreground: Color {
        candidate.isPublicRecord ? Theme.Color.businessDark : Theme.Color.appTextStrong
    }
}

struct ClaimStatusPill: View {
    let label: String

    var body: some View {
        Text(label)
            .scaledFont(12, weight: .semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(Capsule())
    }
}

/// The storefront glyph on a violet tile, as the boards draw a business.
struct ClaimBusinessGlyph: View {
    var size: CGFloat = 44

    var body: some View {
        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(Theme.Color.businessBg)
            .frame(width: size, height: size)
            .overlay { Icon(.store, size: size * 0.45, strokeWidth: 2, color: Theme.Color.business) }
            .accessibilityHidden(true)
    }
}

/// "Business · new", or "Business · verify" when proving an existing page.
struct ClaimIdentityChip: View {
    let mode: ClaimMode

    var body: some View {
        if mode == .create {
            BusinessIdentityChip()
        } else {
            HStack(spacing: Spacing.s1) {
                Icon(.shieldCheck, size: 11, color: Theme.Color.business)
                Text("Business · verify", style: .overline)
                    .foregroundStyle(Theme.Color.business)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.businessBg)
            .clipShape(Capsule())
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Business, verify")
        }
    }
}

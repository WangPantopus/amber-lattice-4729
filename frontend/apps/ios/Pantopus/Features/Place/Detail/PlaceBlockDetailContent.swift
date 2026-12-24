//
//  PlaceBlockDetailContent.swift
//  Pantopus
//
//  C6 — Your block. Verified-homes density (k-anon bucket), Block
//  Founders (the T4 growth surface: permanent founding rank, the
//  unlock meters, and postcard invites), the census area context, and
//  the permits placeholder (no national source — a coverage-honest
//  "coming to your area" state).
//

import SwiftUI

// swiftlint:disable line_length

struct PlaceBlockDetailContent: View {
    let intel: PlaceIntelligence
    let vm: PlaceDetailViewModel
    @State private var founders: PlaceBlockFoundersViewModel

    init(intel: PlaceIntelligence, vm: PlaceDetailViewModel) {
        self.intel = intel
        self.vm = vm
        _founders = State(initialValue: PlaceBlockFoundersViewModel(homeId: vm.homeId))
    }

    /// Guests and service providers can't verify this address, so they get no instruction to.
    private var foundersReason: String {
        if vm.nonResidentViewer {
            return "Founding places belong to the verified homes on this block — the earliest keep their number forever."
        }
        return "Verify your address to claim your permanent founding place on this block, see what each locked block surface is still waiting for, and mail an invitation to a home near you."
    }

    /// One column on a phone; on a big screen the block's sections side by side (`PlaceColumns(balanced:)`).
    var body: some View {
        PlaceColumns(balanced: true) {
            if let density = vm.section(.blockDensity, in: intel) {
                VStack(alignment: .leading, spacing: 0) {
                    PlaceDetailSectionLabel(text: "Verified homes nearby")
                    if let data = density.blockDensity {
                        PlaceDensityCard(
                            bucket: data.bucket,
                            label: data.label,
                            ctaTitle: vm.verifyAction == nil ? nil : "Be one of the first to verify on your block",
                            onTap: vm.verifyAction
                        )
                    } else {
                        vm.fallbackCard(density)
                    }
                    PlaceSourceNote(name: "Verified homes on Pantopus", asOf: nil)
                }
                .placeColumn(.leading, order: 0)
            }

            VStack(alignment: .leading, spacing: 0) {
                PlaceDetailSectionLabel(text: "Block founders")
                if intel.tier == .t4, let proof = vm.neededProof {
                    PlaceNeededProofCard(icon: .crown, title: "Block founders", proof: proof)
                } else if intel.tier == .t4 {
                    PlaceBlockFoundersSection(vm: founders)
                        .task(id: vm.refreshes) { await founders.load() }
                } else {
                    PlaceLockedCard(
                        icon: .crown,
                        title: "Block founders",
                        reason: foundersReason,
                        cta: "Verify address",
                        onTap: vm.verifyAction
                    )
                }
                PlaceSourceNote(name: "Verified homes on Pantopus", asOf: nil)
            }
            .placeColumn(.leading, order: 1)

            if let census = vm.section(.censusContext, in: intel) {
                VStack(alignment: .leading, spacing: 0) {
                    PlaceDetailSectionLabel(text: "This area")
                    if let data = census.censusContext, census.status == .ready || census.status == .stale {
                        CensusCard(data: data)
                    } else {
                        vm.fallbackCard(census)
                    }
                    PlaceSourceNote(
                        name: "U.S. Census · American Community Survey",
                        asOf: PlacePresentation.fmtMonthYear(census.asOf)
                    )
                }
                .placeColumn(.leading, order: 2)
            }

            VStack(alignment: .leading, spacing: 0) {
                PlaceDetailSectionLabel(text: "Recent permits nearby")
                PlaceDetailCard(padding: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 11) {
                            PlaceIconTile(icon: .hardHat, tone: .muted, size: 32)
                            Text("Permits")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                            Spacer(minLength: 0)
                        }
                        Text("Not available for your area yet.")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Text("Building permits come from each city's portal — we're expanding coverage metro by metro.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                }
            }
            .placeColumn(.leading, order: 3)
        }
    }
}

private struct CensusCard: View {
    let data: PlaceCensusContextData

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 16) {
                    stat(label: "Median year built", value: data.medianYearBuilt.map(String.init) ?? "—")
                    stat(label: "Median home value", value: PlacePresentation.money(data.medianHomeValue) ?? "—")
                }
                if !data.summary.isEmpty {
                    Text(data.summary)
                        .font(.system(size: 13.5))
                        .lineSpacing(2)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
    }

    private func stat(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .font(.system(size: 19, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(label)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

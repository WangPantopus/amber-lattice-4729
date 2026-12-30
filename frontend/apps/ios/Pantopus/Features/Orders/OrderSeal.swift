//
//  OrderSeal.swift
//  Pantopus
//
//  The seal an order was closed with, for its buyer and for the shop: its number, how it was at the door, and on a tap the photo of what
//  was
//  packed. The shop also reads there what was reported missing, beside both photos. It says what is seen, and nothing about anybody.
//

import SwiftUI

/// "Seal 48213 · The seal was unbroken", which opens it.
@MainActor
struct OrderSealRow: View {
    let seal: OrderSealDTO
    /// The shop's clock on the shop's ticket; nil: the phone's.
    var zone: TimeZone?
    let identifier: String
    let load: @MainActor () async throws -> OrderSealPhotoDTO
    /// Their request for the money back still waits, and this person may answer it.
    var isWaiting = false
    /// The photo at the door, beside it where the shop reads a report.
    var door: Door?
    @State private var isOpen = false

    struct Door {
        let proof: OrderDeliveryProofDTO
        let load: @MainActor () async throws -> OrderDeliveryPhotoDTO
    }

    private var line: String? {
        if let said = seal.saidText { return said }
        if !seal.stands { return "Something was left out since" }
        return StorefrontTime.date(seal.at).map { "Sealed at \(StorefrontTime.moment($0, in: zone))" }
    }

    var body: some View {
        Button { isOpen = true } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.package, size: 18, color: Theme.Color.business)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: "Seal \(seal.number)")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if let line {
                        Text(verbatim: line)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s2)
                if seal.hasPhoto {
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        // Erased with the address: only the number is left.
        .disabled(!seal.hasPhoto)
        .accessibilityHint("Opens the photo of what was packed")
        .accessibilityIdentifier(identifier)
        .sheet(isPresented: $isOpen) { OrderSealSheet(zone: zone, load: load, isWaiting: isWaiting, door: door) }
    }
}

@MainActor
private struct OrderSealSheet: View {
    let zone: TimeZone?
    let load: @MainActor () async throws -> OrderSealPhotoDTO
    let isWaiting: Bool
    let door: OrderSealRow.Door?
    @State private var photo: OrderSealPhotoDTO?
    @State private var problem: String?
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 640

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let photo {
                        shown(photo)
                    } else if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                            .accessibilityIdentifier("orderSeal.problem")
                        GhostButton(title: "Try again") { await read() }
                    } else {
                        Shimmer(height: 320, cornerRadius: Radii.lg)
                        Shimmer(width: 220, height: 18)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Packed and sealed")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
        }
        .task { await read() }
        .hiddenInAppSwitcher()
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape { dismiss() }
        .accessibilityIdentifier("orderSeal")
    }

    private func read() async {
        problem = nil
        do {
            photo = try await load()
        } catch let failure as StorefrontFailure {
            problem = failure.message(or: "The photo couldn\u{2019}t be shown. Try again.")
        } catch {}
    }

    @ViewBuilder
    private func shown(_ photo: OrderSealPhotoDTO) -> some View {
        if let report = photo.report { reported(report, counts: photo.counts) }
        if let url = photo.url {
            DeliveryPhotoImage(url: url, label: "The photo of what was packed", identifier: "orderSeal.image")
        }
        VStack(alignment: .leading, spacing: 3) {
            plain("Seal \(photo.seal.number)", weight: .bold)
            if let at = StorefrontTime.date(photo.seal.at) {
                plain("Sealed at \(StorefrontTime.moment(at, in: zone))" + (photo.sealedBy.map { " by \($0)" } ?? ""))
            }
            if let said = photo.seal.saidText { plain("\(said) at the door.").accessibilityIdentifier("orderSeal.said") }
        }
        if let door {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            OrderDeliveryPhotoRow(proof: door.proof, zone: zone, identifier: "orderSeal.door", load: door.load)
        }
    }

    private func reported(_ report: OrderSealPhotoDTO.Report, counts: [String]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 3) {
                plain(
                    "Reported missing" + (StorefrontTime.date(report.at).map { " at \(StorefrontTime.moment($0, in: zone))" } ?? ""),
                    weight: .bold
                )
                // Their words begin with the items.
                if let words = report.words, !words.isEmpty {
                    quiet("\u{201C}\(words)\u{201D}")
                } else {
                    ForEach(report.items, id: \.lineId) { plain("\($0.quantity) \u{00D7} \($0.name)") }
                }
                quiet(!report.asksMoney ? "They told you, and asked for nothing."
                    : isWaiting ? "They ask for the money back. You answer that on the order." : "They asked for the money back.")
            }
            if !counts.isEmpty {
                VStack(alignment: .leading, spacing: 3) { ForEach(counts, id: \.self) { quiet($0) } }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("orderSeal.counts")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("orderSeal.report")
    }

    // What somebody typed is shown as it is: never read as formatting or a link.

    private func plain(_ words: String, weight: Font.Weight = .regular) -> some View {
        Text(verbatim: words)
            .scaledFont(15, weight: weight)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func quiet(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// How many of one item: the shop's "What isn't in it?" and the customer's "What was missing?".
@MainActor
struct OrderCountRow: View {
    let line: StorefrontOrderLineDTO
    let detail: String
    let chosen: Int
    let most: Int
    /// "left out", "missing": how the number is read.
    let word: String
    var changes = true
    let onChange: @MainActor (Int) -> Void

    var body: some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: line.name)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let made = line.modifiersSummary, !made.isEmpty { quiet(made) }
                quiet(detail)
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            step(.minus, "One \(line.name) less \(word)", isOn: chosen > 0) { onChange(chosen - 1) }
            Text("\(chosen)")
                .scaledFont(16, weight: .bold)
                .monospacedDigit()
                .frame(minWidth: 24)
                .accessibilityLabel("\(line.name) \(word): \(chosen)")
            step(.plus, "One more \(line.name) \(word)", isOn: chosen < most) { onChange(chosen + 1) }
        }
    }

    private func quiet(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private func step(_ icon: PantopusIcon, _ label: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 17, color: isOn && changes ? Theme.Color.appText : Theme.Color.appTextMuted)
                .frame(width: 44, height: 44)
                .overlay(Circle().stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Circle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .disabled(!isOn || !changes)
        .accessibilityLabel(label)
    }
}

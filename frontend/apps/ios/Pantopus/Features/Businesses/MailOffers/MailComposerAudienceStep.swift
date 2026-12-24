//
//  MailComposerAudienceStep.swift
//  Pantopus
//
//  The composer's third step (Wave E, Surface 1): which verified homes get the mail. A ring around the storefront or
//  up to five ZIP codes, an optional segment, the server's reach and the paper comparison. The map tile draws only
//  the ring and the storefront: no home is ever plotted, and no address or name is ever shown. A customer note shows
//  its own free audience instead.
//

import SwiftUI

@MainActor
struct MailComposerAudienceStep: View {
    @Bindable var viewModel: MailCampaignComposerViewModel

    var body: some View {
        if viewModel.isNote {
            WideColumns {
                MailComposerNoteBeside(viewModel: viewModel)
                    .placeColumn(.leading, order: 0)
                MailComposerNoteAudienceCard(viewModel: viewModel)
                    .placeColumn(.trailing, order: 1)
            }
        } else {
            // On a wide sheet: the area and who in it on the left, how many homes that is and what paper would cost on
            // the right, so the answer stays in view as the ring moves. Elsewhere one column, in this order.
            WideColumns {
                areaCard
                    .placeColumn(.leading, order: 0)
                if showsSegments {
                    segmentCard
                        .padding(.top, Spacing.s3)
                        .placeColumn(.leading, order: 1, trimsTop: Spacing.s3)
                }
                MailComposerReachCard(viewModel: viewModel)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s3)
                if let estimate = viewModel.estimate, !estimate.belowFloor, !viewModel.isEstimating {
                    MailComposerPaperCard(estimate: estimate, showsBudget: false)
                        .padding(.top, Spacing.s3)
                        .placeColumn(.trailing, order: 3, trimsTop: Spacing.s3)
                }
            }
        }
    }

    // MARK: - Area

    private var areaCard: some View {
        MailOffersCard(title: "Area", identifier: "mailOffers.composer.areaCard") {
            if viewModel.locations.count > 1 { locationPicker }
            MailOffersChoice(
                options: [.init(id: "radius", label: "Radius"), .init(id: "zipcodes", label: "ZIP codes")],
                selection: viewModel.audienceMode,
                identifier: "mailOffers.composer.mode"
            ) { viewModel.audienceMode = $0 }
            if viewModel.audienceMode == "radius" {
                MailOffersChoice(
                    options: MailCampaignComposerViewModel.radii.map {
                        ChipPicker.Option(id: Self.radiusId($0), label: "\(Self.radiusId($0)) mi")
                    },
                    selection: Self.radiusId(viewModel.radiusMiles),
                    identifier: "mailOffers.composer.radius"
                ) { chosen in
                    if let miles = Double(chosen) { viewModel.radiusMiles = miles }
                }
                MailCoverageRing(radiusMiles: viewModel.radiusMiles)
            } else {
                PantopusTextField(
                    "ZIP codes (up to 5)",
                    text: $viewModel.zipText,
                    placeholder: "97201, 97205",
                    keyboardType: .numbersAndPunctuation,
                    identifier: "mailOffers.composer.zipcodes"
                )
                Text("Verified homes in these ZIP codes that take local mail.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    /// "0.5", "1", "2": the chip's id and its label.
    private static func radiusId(_ miles: Double) -> String {
        miles == miles.rounded() ? "\(Int(miles))" : "\(miles)"
    }

    private var locationPicker: some View {
        let primary = viewModel.locations.first { $0.isPrimary == true } ?? viewModel.locations.first
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Send from")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
            MailOffersChoice(
                options: viewModel.locations.map { ChipPicker.Option(id: $0.id, label: Self.locationLabel($0)) },
                selection: viewModel.locationId ?? primary?.id ?? "",
                identifier: "mailOffers.composer.location"
            ) { viewModel.locationId = $0 }
        }
    }

    private static func locationLabel(_ location: BusinessLocationDTO) -> String {
        if let label = location.label, !label.isEmpty { return label }
        if let city = location.city, !city.isEmpty { return city }
        return "Location"
    }

    // MARK: - Segment

    /// Segments show only once the area is over the privacy floor (or one is already chosen, so it can be undone).
    private var showsSegments: Bool {
        if viewModel.segment != nil { return true }
        guard let estimate = viewModel.estimate else { return false }
        return !estimate.belowFloor
    }

    private var segmentCard: some View {
        MailOffersCard(title: "Who (optional)", identifier: "mailOffers.composer.segmentCard") {
            MailOffersChoice(
                options: [
                    .init(id: "all", label: "All verified homes"),
                    .init(id: "new_movers_90d", label: "New neighbors (<90 days)"),
                    .init(id: "non_customers", label: "Haven\u{2019}t visited yet"),
                    .init(id: "returning_customers", label: "Past customers")
                ],
                selection: viewModel.segment ?? "all",
                identifier: "mailOffers.composer.segment"
            ) { viewModel.segment = $0 }
        }
    }
}

// MARK: - Coverage ring

/// A calm drawn tile: the ring's size follows the radius, with one dot for the storefront. Homes are never drawn.
@MainActor
struct MailCoverageRing: View {
    let radiusMiles: Double

    private let height: CGFloat = 176

    var body: some View {
        let diameter = (height - 28) * CGFloat(0.3 + 0.7 * (radiusMiles / 5).squareRoot())
        ZStack {
            Theme.Color.appSurfaceSunken
            MailCoverageGrid()
                .stroke(Theme.Color.appBorder, lineWidth: 1)
            Circle()
                .fill(Theme.Color.primary600.opacity(0.14))
                .overlay(Circle().stroke(Theme.Color.primary600.opacity(0.55), lineWidth: 1.5))
                .frame(width: diameter, height: diameter)
            Circle()
                .fill(Theme.Color.businessSolid)
                .frame(width: 14, height: 14)
                .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2.5))
        }
        .frame(maxWidth: .infinity)
        .frame(height: height)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(alignment: .bottomLeading) {
            Text("Your storefront \u{00B7} \(radiusMiles == 1 ? "1 mile" : "\(radiusMiles.formatted()) miles") around it")
                .scaledFont(11.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, 3)
                .background(Theme.Color.appSurface.opacity(0.9), in: Capsule())
                .padding(Spacing.s2)
        }
        .animation(.easeInOut(duration: 0.25), value: radiusMiles)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Coverage ring, \(radiusMiles.formatted()) miles around your storefront. No homes are shown.")
        .accessibilityIdentifier("mailOffers.composer.coverageRing")
    }
}

/// A faint street grid, so the tile reads as a map without being one.
private struct MailCoverageGrid: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let step: CGFloat = 34
        var x = rect.minX + step / 2
        while x < rect.maxX {
            path.move(to: CGPoint(x: x, y: rect.minY))
            path.addLine(to: CGPoint(x: x, y: rect.maxY))
            x += step
        }
        var y = rect.minY + step / 2
        while y < rect.maxY {
            path.move(to: CGPoint(x: rect.minX, y: y))
            path.addLine(to: CGPoint(x: rect.maxX, y: y))
            y += step
        }
        return path
    }
}

// MARK: - Reach

@MainActor
struct MailComposerReachCard: View {
    @Bindable var viewModel: MailCampaignComposerViewModel

    var body: some View {
        MailOffersCard(title: "Reach", identifier: "mailOffers.composer.reachCard") {
            if viewModel.isEstimating {
                loading
            } else if let estimate = viewModel.estimate {
                if estimate.belowFloor {
                    MailOffersNoteLine(
                        icon: .alertTriangle,
                        text: estimate.message ?? "This area doesn\u{2019}t have enough verified homes yet. Try a wider area.",
                        color: Theme.Color.warning
                    )
                    .accessibilityIdentifier("mailOffers.composer.belowFloor")
                } else {
                    answer(estimate)
                }
                if let error = viewModel.estimateError { retryLine(error) }
            } else if let error = viewModel.estimateError {
                retryLine(error)
            } else {
                Text(viewModel.zipProblem ?? "Choose an area to see how many verified homes it reaches.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    private var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Shimmer(width: 180, height: 22, cornerRadius: Radii.sm)
            Shimmer(width: 230, height: 13, cornerRadius: Radii.sm)
            Shimmer(width: 200, height: 13, cornerRadius: Radii.sm)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Checking the reach")
        .accessibilityIdentifier("mailOffers.composer.reachLoading")
    }

    @ViewBuilder
    private func answer(_ estimate: MailReachEstimateDTO) -> some View {
        if let reach = estimate.reachText {
            Text(reach)
                .scaledFont(22, weight: .bold)
                .tracking(-0.3)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityIdentifier("mailOffers.composer.reach")
        }
        if let reads = estimate.estimatedReads {
            Text("Estimated \(MailOffersFormat.count(reads.low))\u{2013}\(MailOffersFormat.count(reads.high)) verified reads")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        MailOffersNoteLine(icon: .lock, text: "No addresses or names are ever shown")
        MailOffersNoteLine(
            icon: .check,
            text: "Above the \(estimate.floor ?? 25)-home privacy floor",
            color: Theme.Color.success
        )
    }

    private func retryLine(_ error: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            MailOffersNoteLine(icon: .alertCircle, text: error, color: Theme.Color.error)
            Button { viewModel.scheduleEstimate(immediately: true) } label: {
                Text("Try again").frame(minHeight: 44).contentShape(Rectangle()).pointerHighlightsWords()
            }
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Theme.Color.business)
            .accessibilityIdentifier("mailOffers.composer.reachRetry")
        }
    }
}

// MARK: - Paper comparison

/// Paper postcards beside Pantopus digital mail, in the server's figures.
@MainActor
struct MailComposerPaperCard: View {
    let estimate: MailReachEstimateDTO
    /// On the budget step the Pantopus tile shows the chosen budget; before it, the most this area can spend.
    let showsBudget: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        MailOffersCard(title: "Compared with paper", identifier: "mailOffers.composer.paperCard") {
            // Side by side; one above the other at the accessibility text sizes.
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: Spacing.s3))
                : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s3))
            layout { tiles }
        }
    }

    @ViewBuilder private var tiles: some View {
        if let usps = estimate.usps {
            tile(
                title: "Paper postcard (USPS EDDM)",
                figure: usps.totalText,
                caption: paperCaption(usps),
                pill: nil,
                tinted: false
            )
        }
        if let pantopus = estimate.pantopus {
            tile(
                title: "Pantopus digital mail",
                figure: showsBudget ? "\(MailOffersFormat.dollars(cents: pantopus.budgetCents)) max" : "\(pantopus.maxBudgetText) max",
                caption: "Pay \(MailOffersFormat.dollars(cents: pantopus.pricePerReadCents)) only when a verified home opens and reads it",
                pill: pantopus.savingsPct > 0 ? "Save \(pantopus.savingsPct)%" : nil,
                tinted: true
            )
        }
    }

    private func paperCaption(_ usps: MailReachEstimateDTO.Paper) -> String {
        let homes = estimate.reach.map { "\(MailOffersFormat.count($0)) homes \u{00D7} " } ?? ""
        return "\(homes)\(MailOffersFormat.dollars(cents: usps.perHomeCents)) print + postage \u{00B7} no open data"
    }

    private func tile(title: String, figure: String, caption: String, pill: String?, tinted: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(title)
                .scaledFont(11.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let pill {
                MailOffersPill(text: pill, ink: Theme.Color.appTextInverse, fill: Theme.Color.successSolid)
            }
            Text(figure)
                .scaledFont(19, weight: .heavy)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Text(caption)
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, minHeight: 124, alignment: .topLeading)
        .background(tinted ? Theme.Color.successBg : Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(tinted ? Theme.Color.successLight : Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
    }
}

// MARK: - A customer note's audience

/// The note as people will get it, beside who gets it on a wide sheet. Elsewhere the steps before and after this one have
/// it.
@MainActor
private struct MailComposerNoteBeside: View {
    let viewModel: MailCampaignComposerViewModel
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            LocalOfferTicket(model: viewModel.previewTicket)
                .accessibilityIdentifier("mailOffers.composer.preview")
        }
    }
}

@MainActor
struct MailComposerNoteAudienceCard: View {
    @Bindable var viewModel: MailCampaignComposerViewModel

    var body: some View {
        MailOffersCard(title: "Free note", identifier: "mailOffers.composer.noteAudienceCard") {
            if let estimate = viewModel.estimate {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(.users, size: 20, color: Theme.Color.business)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text("Goes to \(estimate.recipientsText ?? "your customers and followers")")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        Text("Free, on the next 7:00 AM round. Anyone can stop getting your notes with one tap.")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                MailOffersNoteLine(icon: .clock, text: limitText(estimate))
                if let message = estimate.message, !message.isEmpty {
                    MailOffersNoteLine(icon: .alertTriangle, text: message, color: Theme.Color.warning)
                        .accessibilityIdentifier("mailOffers.composer.noteBlocked")
                }
            } else if viewModel.isEstimating {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Shimmer(width: 220, height: 18, cornerRadius: Radii.sm)
                    Shimmer(width: 180, height: 13, cornerRadius: Radii.sm)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Checking who gets it")
            } else {
                MailOffersNoteLine(
                    icon: .alertCircle,
                    text: viewModel.estimateError ?? "Couldn\u{2019}t check who gets it just now.",
                    color: Theme.Color.error
                )
                Button { viewModel.scheduleEstimate(immediately: true) } label: {
                    Text("Try again").frame(minHeight: 44).contentShape(Rectangle()).pointerHighlightsWords()
                }
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.business)
                .accessibilityIdentifier("mailOffers.composer.reachRetry")
            }
        }
    }

    /// "2 notes per 30 days · 1 left".
    private func limitText(_ estimate: MailReachEstimateDTO) -> String {
        let limit = "\(estimate.sendsPerWindow ?? 2) notes per \(estimate.windowDays ?? 30) days"
        guard let left = estimate.sendsLeft else { return limit }
        return "\(limit) \u{00B7} \(left) left"
    }
}

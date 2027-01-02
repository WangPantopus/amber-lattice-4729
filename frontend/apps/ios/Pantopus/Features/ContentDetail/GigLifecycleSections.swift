//
//  GigLifecycleSections.swift
//  Pantopus
//
//  Phase 5/5b — gig detail lifecycle chrome: the owner's interactive bids
//  panel (accept / counter / reject), the active-task phase strip with
//  role-gated actions + running-late badge, the change-orders card, the
//  owner's payment card, the post-completion review CTA, and the counter /
//  report / cancel / reschedule / no-show / running-late / change-order
//  sheets. All sections render inside `GigDetailView`'s scroll footer; the
//  view-model owns every mutation.
//

// swiftlint:disable file_length

import SwiftUI

// MARK: - Owner bids panel

/// Interactive bids list for the poster while the gig is open. Replaces
/// the read-only `.bids` module (suppressed in the projection).
struct GigOwnerBidsPanel: View {
    let bids: [GigBidDTO]
    let inFlightBidId: String?
    let onAccept: @MainActor (GigBidDTO) -> Void
    let onCounter: @MainActor (GigBidDTO) -> Void
    let onReject: @MainActor (GigBidDTO) -> Void
    /// Poster pulls back the counter they sent (`/counter/withdraw`).
    /// Mirrors RN's "Withdraw Counter" (`OffersPanel.tsx:475`).
    var onWithdrawCounter: @MainActor (GigBidDTO) -> Void = { _ in }
    /// What Reject and Withdraw counter ask first, drawn behind them.
    var bidDialogs: (@MainActor (GigBidDTO) -> AnyView)?
    var onCancelPayment: @MainActor (GigBidDTO) -> Void = { _ in }
    /// Server ranking per bid id, present only when the list came from
    /// `GET /api/v2/gigs/:gigId/offers`. Empty on the `/bids` fallback,
    /// which renders exactly as before.
    var rankings: [String: GigOfferRanking] = [:]
    var readError: String?
    var onRetry: @MainActor () -> Void = {}
    var isRefreshing = false
    /// On a set price the rows are offers to pick from or pass on, in the server's order.
    var style: GigPriceStyle = .openBids
    /// Beside Compare bids: a tap opens the bid there, nobody is "Best match" here, and the order is the same.
    var comparesBids = false
    var compared: GigCompareResponse?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(style.hasPostersPrice ? "Offers (\(listedBids.count))" : "Bids (\(bids.count))")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            if let pickByNote {
                Text(pickByNote)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("gigDetail.offers.pickBy")
            }
            if let readError {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text(readError)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    if !bids.isEmpty {
                        Text(isSetPrice ? "Showing the last loaded offers." : "Showing the last loaded bids.")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Button(action: onRetry) {
                        Text(isRefreshing ? "Retrying…" : "Retry").pointerHighlight(outset: Spacing.s2)
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .disabled(isRefreshing)
                    .accessibilityIdentifier("gigDetail.bids.retry")
                }
                .padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.appSurfaceMuted)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            }
            if listedBids.isEmpty, readError == nil {
                emptyCard
            }
            ForEach(listedBids) { bid in
                bidCard(bid)
            }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gigDetail.bids")
    }

    private func bidCard(_ bid: GigBidDTO) -> some View {
        let status = (bid.status ?? "pending").lowercased()
        let rejected = status == "rejected"
        let inFlight = inFlightBidId != nil
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            headerRow(bid)
            if let message = bid.message, !message.isEmpty {
                Text(message)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineLimit(4)
            }
            statusOrActions(bid, status: status, inFlight: inFlight)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .opacity(rejected ? 0.55 : 1)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gigDetail.bid_\(bid.id)")
    }

    @ViewBuilder
    private func headerRow(_ bid: GigBidDTO) -> some View {
        if isSetPrice { offerRow(bid) } else { bidRow(bid) }
    }

    private func bidRow(_ bid: GigBidDTO) -> some View {
        let name = bid.bidder?.resolvedDisplayName ?? "Bidder"
        return HStack(spacing: Spacing.s2) {
            BidderAvatar(
                initials: GigDetailViewModel.initialsFromName(name),
                verified: bid.hasVerifiedHome,
                imageUrl: bid.bidder?.resolvedAvatarURL
            )
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: Spacing.s1) {
                    Text(name)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    if bid.hasVerifiedHome {
                        Icon(.shieldCheck, size: 12, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                    }
                }
                if let age = Self.relativeAge(bid.createdAt) {
                    Text("bid \(age) ago")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let trust = rankings[bid.id]?.trustLine {
                    Text(trust)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("gigDetail.bid_\(bid.id).trust")
                }
            }
            Spacer(minLength: Spacing.s2)
            if !comparesBids, rankings[bid.id]?.isRecommended == true {
                Text("BEST MATCH")
                    .font(.system(size: 9, weight: .bold))
                    .kerning(0.5)
                    .foregroundStyle(Theme.Color.primaryInkStrong)
                    .padding(.horizontal, Spacing.s2)
                    .padding(.vertical, 2)
                    .background(Theme.Color.primary50)
                    .clipShape(Capsule())
                    .accessibilityIdentifier("gigDetail.bid_\(bid.id).bestMatch")
            }
            Text(Self.amountLabel(bid.bidAmount ?? bid.amount ?? 0))
                .font(.system(size: 15, weight: .heavy).monospacedDigit())
                .foregroundStyle(Theme.Color.primaryInk)
        }
    }

    @ViewBuilder
    private func statusOrActions(_ bid: GigBidDTO, status: String, inFlight: Bool) -> some View {
        if status == "pending_payment" {
            panelButton(
                "Resume payment",
                icon: .creditCard,
                style: .primary,
                identifier: "gigDetail.bid_\(bid.id).resumePayment"
            ) { onAccept(bid) }
                .disabled(inFlight)
            panelButton(
                "Cancel payment setup",
                icon: .x,
                style: .outline,
                identifier: "gigDetail.bid_\(bid.id).cancelPayment"
            ) { onCancelPayment(bid) }
                .disabled(inFlight)
        } else if status == "countered" {
            statusPill(
                label: "Countered \(Self.amountLabel(bid.counterAmount ?? 0))",
                icon: .arrowsRepeat,
                fg: Theme.Color.primary700,
                bg: Theme.Color.primary50
            )
            // RN keeps the poster in control while the bidder mulls it
            // over: the counter can be pulled back and the bid reverts to
            // its original amount (`OffersPanel.tsx:443`).
            if (bid.counterStatus ?? "").lowercased() == "pending" {
                Text("Waiting for the bidder to respond to your counter.")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                panelButton(
                    "Withdraw counter",
                    icon: .undo2,
                    style: .outline,
                    identifier: "gigDetail.bid_\(bid.id).withdrawCounter"
                ) { onWithdrawCounter(bid) }
                    .background { bidDialogs?(bid) }
                    .disabled(inFlight)
                    .opacity(inFlight ? 0.6 : 1)
            } else if bid.counterStatus?.lowercased() == "accepted" {
                panelButton(
                    "Accept agreed bid",
                    icon: .check,
                    style: .primary,
                    identifier: "gigDetail.bid_\(bid.id).accept"
                ) { onAccept(bid) }
                    .disabled(inFlight)
            }
        } else if status == "rejected" {
            statusPill(
                label: isSetPrice ? "Passed" : "Rejected", icon: .x, fg: Theme.Color.appTextSecondary, bg: Theme.Color.appSurfaceSunken
            )
        } else if status == "withdrawn" {
            statusPill(label: "Withdrawn", icon: .undo2, fg: Theme.Color.appTextSecondary, bg: Theme.Color.appSurfaceSunken)
        } else if status == "checking" {
            // Pantopus is asking the bank for this one: there is no payment here for the poster to finish.
            statusPill(label: "Checking payment", icon: .clock, fg: Theme.Color.appTextSecondary, bg: Theme.Color.appSurfaceSunken)
        } else if status == "pending" {
            waitsNote(bid)
            actionRow(bid, inFlight: inFlight)
        }
    }

    private func actionRow(_ bid: GigBidDTO, inFlight: Bool) -> some View {
        HStack(spacing: Spacing.s2) {
            panelButton(
                comparesBids ? "Review" : isSetPrice ? "Pick" : "Accept",
                icon: comparesBids ? .arrowRight : .check,
                style: .primary,
                identifier: "gigDetail.bid_\(bid.id).accept"
            ) { onAccept(bid) }
            // One that is reserved is paid for or released on Compare bids: a counter-offer or a no would end that on the way.
            if compared?.reservation?.bidId != bid.id {
                // No counter-offer on a set price: the poster picks the offer or passes.
                if !isSetPrice {
                    panelButton(
                        "Counter",
                        icon: .arrowsRepeat,
                        style: .outline,
                        identifier: "gigDetail.bid_\(bid.id).counter"
                    ) { onCounter(bid) }
                }
                panelButton(
                    isSetPrice ? "Pass" : "Reject",
                    icon: .x,
                    style: isSetPrice ? .outline : .destructive,
                    identifier: "gigDetail.bid_\(bid.id).reject"
                ) { onReject(bid) }
                    .background { bidDialogs?(bid) }
            }
        }
        .disabled(inFlight)
        .opacity(inFlight ? 0.6 : 1)
    }

    private func statusPill(label: String, icon: PantopusIcon, fg: Color, bg: Color) -> some View {
        HStack(spacing: 5) {
            Icon(icon, size: 11, strokeWidth: 2.4, color: fg)
            Text(label)
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(fg)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, Spacing.s1)
        .background(bg)
        .clipShape(Capsule())
    }

    private enum PanelButtonStyle { case primary, outline, destructive }

    private func panelButton(
        _ title: String,
        icon: PantopusIcon,
        style: PanelButtonStyle,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        let fg: Color = switch style {
        case .primary: Theme.Color.appTextInverse
        case .outline: Theme.Color.primary600
        case .destructive: Theme.Color.error
        }
        let bg: Color = switch style {
        case .primary: Theme.Color.primary600
        case .outline: Theme.Color.primary50
        case .destructive: Theme.Color.errorBg
        }
        return Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 12, strokeWidth: 2.4, color: fg)
                Text(title)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(fg)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 34)
            .background(bg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    static func amountLabel(_ amount: Double) -> String {
        amount.truncatingRemainder(dividingBy: 1) == 0
            ? "$\(Int(amount))"
            : String(format: "$%.2f", amount)
    }

    static func relativeAge(_ timestamp: String?) -> String? {
        guard let timestamp else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: timestamp) ?? ISO8601DateFormatter().date(from: timestamp)
        guard let date else { return nil }
        let interval = Date().timeIntervalSince(date)
        if interval < 60 { return "moments" }
        if interval < 3600 { return "\(Int(interval / 60))m" }
        if interval < 86400 { return "\(Int(interval / 3600))h" }
        return "\(Int(interval / 86400))d"
    }
}

// MARK: - Offers on a set price

private extension GigOwnerBidsPanel {
    var isSetPrice: Bool {
        style == .setPrice
    }

    var emptyCard: some View {
        VStack(spacing: Spacing.s2) {
            Icon(.handCoins, size: 24, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
            Text(style.hasPostersPrice ? "No offers yet" : "No bids yet")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(style.hasPostersPrice ? style.subcopy : "People usually bid within the first few hours.")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Spacing.s5)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.appBorder, style: StrokeStyle(lineWidth: 1.5, dash: [5]))
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("gigDetail.bids.empty")
    }

    /// Offers that lapsed or were taken back are nothing to pick from.
    var listedBids: [GigBidDTO] {
        let listed = isSetPrice ? bids.filter { !["expired", "withdrawn"].contains($0.status?.lowercased() ?? "") } : bids
        guard comparesBids, let order = compared?.bids.map(\.id), !order.isEmpty else { return listed }
        return order.compactMap { id in listed.first { $0.id == id } } + listed.filter { !order.contains($0.id) }
    }

    /// Why this one can't be taken as it stands: "The task changed after this bid. Jamie has to confirm it first."
    /// Of the one that is reserved: "I reserved Sam until 2:30 PM".
    private func why(_ bid: GigBidDTO) -> String? {
        guard comparesBids else { return nil }
        if let reserved = compared?.reservation, reserved.bidId == bid.id { return reserved.title }
        guard let known = compared?.bids.first(where: { $0.id == bid.id }), !known.review.enabled else { return nil }
        return known.review.why
    }

    @ViewBuilder
    func waitsNote(_ bid: GigBidDTO) -> some View {
        if let why = why(bid) {
            Text(why)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(Theme.Color.warning)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("gigDetail.bid_\(bid.id).waits")
        }
    }

    /// "Pick by Thu 9:40 PM, or the first offer lapses."
    var pickByNote: String? {
        guard isSetPrice else { return nil }
        let first = bids.filter { $0.status?.lowercased() == "pending" }
            .compactMap { bid in GigDetailViewModel.parseTimestamp(bid.expiresAt).map { (at: $0, bid: bid) } }
            .min { $0.at < $1.at }
        return GigDetailViewModel.weekdayTime(first?.bid.expiresAt).map { "Pick by \($0), or the first offer lapses." }
    }

    /// On a set price: who it is and what they say to the price ("Yes to $40", "Suggests $55").
    func offerRow(_ offer: GigBidDTO) -> some View {
        let name = offer.bidder?.resolvedDisplayName ?? "Someone"
        let amount = Self.amountLabel(offer.bidAmount ?? offer.amount ?? 0)
        return HStack(spacing: Spacing.s2) {
            BidderAvatar(
                initials: GigDetailViewModel.initialsFromName(name),
                verified: offer.bidderVerifiedHome == true,
                imageUrl: offer.bidder?.resolvedAvatarURL
            )
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text(Self.helperLine(offer))
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("gigDetail.bid_\(offer.id).helper")
            }
            Spacer(minLength: Spacing.s2)
            Text(offer.isSuggestedPrice == true ? "Suggests \(amount)" : "Yes to \(amount)")
                .font(.system(size: 14, weight: .heavy).monospacedDigit())
                .foregroundStyle(Theme.Color.primaryInk)
                .fixedSize()
                .accessibilityIdentifier("gigDetail.bid_\(offer.id).price")
        }
    }

    /// "Verified home · New here · 1 mi away", or their rating and finished tasks in place of "New here".
    static func helperLine(_ offer: GigBidDTO) -> String {
        var pieces: [String] = []
        if offer.bidderVerifiedHome == true { pieces.append("Verified home") }
        if offer.bidderIsNew == true {
            pieces.append("New here")
        } else {
            if let rating = offer.bidder?.averageRating, rating > 0 { pieces.append(String(format: "%.1f★", rating)) }
            if let tasks = offer.bidder?.gigsCompleted, tasks > 0 { pieces.append("\(tasks) task\(tasks == 1 ? "" : "s")") }
        }
        if let miles = offer.bidderDistanceMiles { pieces.append("\(Int(miles.rounded())) mi away") }
        return pieces.joined(separator: " · ")
    }
}

/// Initials disc + optional photo + verified badge for bid rows.
private struct BidderAvatar: View {
    let initials: String
    let verified: Bool
    var imageUrl: URL?

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Group {
                if let imageUrl {
                    CachedAsyncImage(url: imageUrl) { phase in
                        if case let .success(image) = phase {
                            image.resizable().scaledToFill()
                        } else {
                            initialsCircle
                        }
                    }
                } else {
                    initialsCircle
                }
            }
            .frame(width: 36, height: 36)
            .clipShape(Circle())
            if verified {
                ZStack {
                    Circle()
                        .fill(Theme.Color.primary600)
                        .frame(width: 13, height: 13)
                        .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 1.5))
                    Icon(.check, size: 7, strokeWidth: 3, color: Theme.Color.appTextInverse)
                }
                .offset(x: 2, y: 2)
            }
        }
    }

    private var initialsCircle: some View {
        Circle()
            .fill(Theme.Color.primarySolid)
            .overlay(
                Text(initials.isEmpty ? "?" : initials)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            )
    }
}

// MARK: - Confirm completion check

/// What the owner confirms: the worker's name and, on a paid task, the held amount confirming charges.
public struct GigCompletionConfirmation: Equatable, Sendable {
    public let workerName: String
    public let amountCents: Double?

    var title: String {
        if let amountCents {
            return "Release \(GigPaymentCard.centsLabel(amountCents)) to \(workerName)?"
        }
        return "Confirm \(workerName) finished?"
    }

    var message: String {
        amountCents == nil ? "This marks the task complete."
            : "This confirms the task is done and charges the payment you authorized."
    }

    var confirmLabel: String {
        amountCents == nil ? "Confirm" : "Release payment"
    }
}

// MARK: - Active-task panel

/// Phase strip (Assigned → In progress → Marked done → Confirmed) plus
/// the role-gated lifecycle actions.
struct GigActiveTaskPanel: View {
    let phase: GigActivePhase
    let showWorkerAck: Bool
    let canStartTask: Bool
    let canConfirmCompletion: Bool
    /// The owner's confirm-completion request is running.
    var confirmingCompletion: Bool = false
    let noShowEligible: Bool
    /// "Running ~X min late" copy — non-nil renders the late badge for
    /// both roles (Phase 5b).
    var runningLateLabel: String?
    /// Worker-only "Running late" secondary action (Phase 5b).
    var canReportRunningLate: Bool = false
    /// Worker-only "Can't make it" self-release — assigned, pre-start
    /// (`POST /worker-release`).
    var canReleaseAssignment: Bool = false
    /// Poster-only "Remind worker" nudge — assigned, pre-start
    /// (`POST /remind-worker`).
    var canRemindWorker: Bool = false
    /// End of the server's 15-minute reminder cooldown. `nil` (or a past
    /// date) means a reminder can be sent right now; the button ticks its
    /// own countdown off this via `TimelineView`.
    var reminderCooldownEnds: Date?
    /// Work marked done: what happens without an answer, in the server's words.
    var confirmNote: String?
    /// The helper's "You get $34.00 after the fee." and whether the money is held.
    var moneyLines: [String] = []
    var problemIsReported = false
    let onWorkerAck: @MainActor () -> Void
    let onStartTask: @MainActor () -> Void
    let onConfirmCompletion: @MainActor () -> Void
    let onReportNoShow: @MainActor () -> Void
    var onRunningLate: @MainActor () -> Void = {}
    var onCantMakeIt: @MainActor () -> Void = {}
    var onRemindWorker: @MainActor () -> Void = {}
    /// The poster of work marked done; nil for everybody else.
    var onReportProblem: (@MainActor () -> Void)?
    /// Either side of a started task, while nothing is suggested.
    var onEndTask: (@MainActor () -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Task progress")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            phaseStrip
            if let runningLateLabel {
                lateBadge(runningLateLabel)
            }
            if let confirmNote {
                Text(confirmNote)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Spacing.s3)
                    .background(Theme.Color.warningBg)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityIdentifier("gigDetail.confirmNote")
            }
            ForEach(moneyLines, id: \.self) { line in
                Text(line)
                    .font(.system(size: 13, weight: line.hasPrefix("You get") ? .semibold : .regular))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            actions
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityIdentifier("gigDetail.activePanel")
    }

    private var phaseStrip: some View {
        HStack(spacing: Spacing.s0) {
            ForEach(GigActivePhase.allCases, id: \.rawValue) { step in
                let reached = step <= phase
                VStack(spacing: Spacing.s1) {
                    ZStack {
                        Circle()
                            .fill(reached ? Theme.Color.successSolid : Theme.Color.appSurfaceSunken)
                            .frame(width: 18, height: 18)
                        if reached {
                            Icon(.check, size: 9, strokeWidth: 3, color: Theme.Color.appTextInverse)
                        }
                    }
                    Text(step.label)
                        .font(.system(size: 9, weight: reached ? .bold : .medium))
                        .foregroundStyle(reached ? Theme.Color.appText : Theme.Color.appTextSecondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity)
                if step != GigActivePhase.allCases.last {
                    Rectangle()
                        .fill(step < phase ? Theme.Color.success : Theme.Color.appBorder)
                        .frame(height: 2)
                        .frame(maxWidth: 24)
                        .padding(.bottom, 14)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Task phase: \(phase.label)")
    }

    /// Warning pill under the phase strip while the worker's
    /// `running_late` ack stands — visible to both roles.
    private func lateBadge(_ label: String) -> some View {
        HStack(spacing: 6) {
            Icon(.clock, size: 13, strokeWidth: 2.4, color: Theme.Color.warning)
            Text(label)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Theme.Color.warning)
            Spacer()
        }
        .padding(.horizontal, 10)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityIdentifier("gigDetail.lateBadge")
    }

    @ViewBuilder private var actions: some View {
        if showWorkerAck {
            actionButton(
                "I'm on it",
                icon: .megaphone,
                identifier: "gigDetail.workerAck",
                action: onWorkerAck
            )
        }
        if canReportRunningLate {
            Button(action: onRunningLate) {
                HStack(spacing: 6) {
                    Icon(.clock, size: 14, strokeWidth: 2.2, color: Theme.Color.warning)
                    Text("Running late")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.warning)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 40)
                .background(Theme.Color.warningBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigDetail.runningLate")
        }
        if canStartTask {
            actionButton(
                "Start task",
                icon: .play,
                identifier: "gigDetail.startTask",
                action: onStartTask
            )
        }
        if canRemindWorker {
            // The countdown ticks itself so the button re-enables the
            // moment the server's window lapses (RN ticks every 15s).
            TimelineView(.periodic(from: .now, by: 15)) { context in
                remindButton(now: context.date)
            }
            Text("Nudges the worker to begin. You can send one every 15 minutes.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        if canConfirmCompletion {
            actionButton(
                confirmingCompletion ? "Confirming…" : "Confirm completion",
                icon: .checkCheck,
                identifier: "gigDetail.confirmCompletion",
                action: onConfirmCompletion
            )
            .disabled(confirmingCompletion)
        }
        if let onReportProblem {
            GigNoteButton(
                title: problemIsReported ? "Write to support about this task" : "Report a problem",
                isQuiet: true,
                identifier: "gigDetail.reportProblem",
                action: onReportProblem
            )
        }
        if let onEndTask {
            GigNoteButton(title: "End this task", isRed: true, identifier: "gigDetail.endTask", action: onEndTask)
        }
        if noShowEligible {
            Button(action: onReportNoShow) {
                HStack(spacing: 6) {
                    Icon(.alertTriangle, size: 14, strokeWidth: 2.2, color: Theme.Color.error)
                    Text("Report no-show")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.error)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 40)
                .background(Theme.Color.errorBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigDetail.noShow")
        }
        if canReleaseAssignment {
            Button(action: onCantMakeIt) {
                HStack(spacing: 6) {
                    Icon(.xCircle, size: 14, strokeWidth: 2.2, color: Theme.Color.error)
                    Text("Can't make it")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.error)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 40)
                .background(Theme.Color.errorBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigDetail.cantMakeIt")
            Text("Takes you off the task and releases the poster’s payment hold.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    /// "Remind worker" / "Sent · retry in 12m" — disabled while the
    /// server's 15-minute cooldown stands.
    private func remindButton(now: Date) -> some View {
        let remaining = reminderCooldownEnds.flatMap {
            GigDetailViewModel.cooldownRemaining(until: $0, now: now)
        }
        let onCooldown = remaining != nil
        return Button(action: onRemindWorker) {
            HStack(spacing: 6) {
                Icon(
                    .bell,
                    size: 14,
                    strokeWidth: 2.2,
                    color: onCooldown ? Theme.Color.appTextMuted : Theme.Color.appTextInverse
                )
                Text(remaining.map { "Sent · retry in \($0)" } ?? "Remind worker")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(onCooldown ? Theme.Color.appTextMuted : Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 40)
            .background(onCooldown ? Theme.Color.appSurfaceSunken : Theme.Color.primarySolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(onCooldown)
        .accessibilityIdentifier("gigDetail.remindWorker")
    }

    private func actionButton(
        _ title: String,
        icon: PantopusIcon,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Icon(icon, size: 14, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                Text(title)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 40)
            .background(Theme.Color.primarySolid)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - Review section

/// Post-completion review CTA / "Reviewed ✓" settled state.
struct GigReviewSection: View {
    let reviewSubmitted: Bool
    let revieweeName: String?
    let onLeaveReview: @MainActor () -> Void

    var body: some View {
        Group {
            if reviewSubmitted {
                HStack(spacing: Spacing.s2) {
                    Icon(.checkCheck, size: 16, strokeWidth: 2.4, color: Theme.Color.success)
                    Text("Reviewed ✓")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.success)
                    Spacer()
                }
                .padding(Spacing.s3)
                .background(Theme.Color.successBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .accessibilityIdentifier("gigDetail.review.done")
            } else {
                Button(action: onLeaveReview) {
                    HStack(spacing: 6) {
                        Icon(.star, size: 15, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                        Text(revieweeName.map { "Leave a review for \($0)" } ?? "Leave a review")
                            .font(.system(size: 13.5, weight: .bold))
                            .foregroundStyle(Theme.Color.appTextInverse)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("gigDetail.review")
            }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
    }
}

// MARK: - Counter sheet

/// Presentation target for the counter-offer sheet.
struct GigCounterSheetTarget: Identifiable {
    let id: String
    let bid: GigBidDTO

    var bidderName: String {
        bid.bidder?.resolvedDisplayName ?? "this bidder"
    }

    var bidAmount: Double {
        bid.bidAmount ?? bid.amount ?? 0
    }
}

/// Amount + optional message → `POST .../bids/:bidId/counter`.
struct GigCounterSheet: View {
    let target: GigCounterSheetTarget
    let onSubmit: @MainActor (Double, String?) async -> String?
    let onDismiss: @MainActor () -> Void

    @State private var amountText = ""
    @State private var messageText = ""
    @State private var submitting = false
    @State private var errorText: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Send a counter-offer")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("\(target.bidderName) bid \(GigOwnerBidsPanel.amountLabel(target.bidAmount)). Suggest your price.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Counter amount")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                HStack(spacing: Spacing.s2) {
                    Text("$")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .allowsHitTesting(false)
                    TextField("0", text: $amountText)
                        .keyboardType(.decimalPad)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityIdentifier("gigDetail.counterSheet.amount")
                }
                .padding(.horizontal, Spacing.s3)
                .frame(height: 48)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Message (optional)")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                TextField("Why this price works", text: $messageText, axis: .vertical)
                    .lineLimit(2...4)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appText)
                    .padding(Spacing.s3)
                    .typesInFieldOnTap()
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityIdentifier("gigDetail.counterSheet.message")
            }
            if let errorText {
                Text(errorText)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.error)
            }
            HStack(spacing: Spacing.s2) {
                SheetButton(title: "Cancel", style: .ghost, enabled: !submitting, identifier: "gigDetail.counterSheet.cancel") {
                    onDismiss()
                }
                SheetButton(
                    title: submitting ? "Sending…" : "Send counter",
                    style: .primary,
                    enabled: parsedAmount != nil && !submitting,
                    identifier: "gigDetail.counterSheet.submit"
                ) {
                    Task { await submit() }
                }
            }
        }
        .padding(Spacing.s5)
        .presentationDetentsFittingContentOnIPad([.height(380)])
        .accessibilityIdentifier("gigDetail.counterSheet")
        .sendsOnCommandReturn("Send Counter", enabled: parsedAmount != nil, isSending: submitting) {
            Task { await submit() }
        }
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(!closesFreely, isBusy: submitting)
        .closesOnEscape("Cancel", enabled: closesFreely, perform: onDismiss)
    }

    /// Nothing typed or on its way: Esc closes the sheet, and so does a tap beside it on a big screen.
    private var closesFreely: Bool {
        !submitting && amountText.isEmpty && messageText.isEmpty
    }

    private var parsedAmount: Double? {
        let cleaned = amountText
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "$", with: "")
            .replacingOccurrences(of: ",", with: "")
        guard let value = Double(cleaned), value > 0 else { return nil }
        return value
    }

    private func submit() async {
        guard let amount = parsedAmount, !submitting else { return }
        submitting = true
        defer { submitting = false }
        let trimmed = messageText.trimmingCharacters(in: .whitespacesAndNewlines)
        if let error = await onSubmit(amount, trimmed.isEmpty ? nil : trimmed) {
            errorText = error
        } else {
            onDismiss()
        }
    }
}

// MARK: - Report sheet

/// Reason radio list (+ optional details) → `POST /:gigId/report`.
struct GigReportSheet: View {
    let onSubmit: @MainActor (GigReportReason, String?) async -> Void
    let onDismiss: @MainActor () -> Void

    var body: some View {
        ReportReasonsSheet(
            title: "Report this task",
            place: "gigDetail",
            reasons: GigReportReason.allCases.map { ReportChoice(id: $0.rawValue, label: $0.label) },
            onSubmit: { reason, details in await onSubmit(GigReportReason(rawValue: reason) ?? .other, details) },
            onDismiss: onDismiss
        )
    }
}

/// One reason in a report sheet: as the server takes it, and in words.
struct ReportChoice: Identifiable, Hashable {
    let id: String
    let label: String
}

/// What is wrong with a task or a listing: a reason, and more words if somebody wants to.
struct ReportReasonsSheet: View {
    let title: String
    /// The page it belongs to, in front of its identifiers.
    let place: String
    let reasons: [ReportChoice]
    /// Why it didn't go through: the sheet stays with what was typed.
    var errorText: String?
    /// With more reasons than half a screen holds, the sheet opens in full: its button would be out of sight.
    var opensInFull = false
    let onSubmit: @MainActor (String, String?) async -> Void
    let onDismiss: @MainActor () -> Void

    @State private var selected: String?
    @State private var detailsText = ""
    @State private var submitting = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(title)
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Tell us what's wrong. Reports are reviewed by the moderation team.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                VStack(spacing: Spacing.s2) {
                    ForEach(reasons) { reason in
                        RadioRow(
                            label: reason.label,
                            selected: selected == reason.id,
                            identifier: "\(place).reportSheet.reason_\(reason.id)"
                        ) { selected = reason.id }
                    }
                }
                TextField("Details (optional)", text: $detailsText, axis: .vertical)
                    .lineLimit(2...4)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appText)
                    .padding(Spacing.s3)
                    .typesInFieldOnTap()
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityIdentifier("\(place).reportSheet.details")
                if let errorText {
                    Text(errorText)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("\(place).reportSheet.error")
                }
                HStack(spacing: Spacing.s2) {
                    SheetButton(title: "Cancel", style: .ghost, identifier: "\(place).reportSheet.cancel") {
                        onDismiss()
                    }
                    SheetButton(
                        title: submitting ? "Reporting…" : "Submit report",
                        style: .destructive,
                        enabled: selected != nil && !submitting,
                        identifier: "\(place).reportSheet.submit"
                    ) {
                        submit()
                    }
                }
            }
            .padding(Spacing.s5)
        }
        .presentationDetentsFittingContentOnIPad(opensInFull ? [.large] : [.medium, .large])
        .accessibilityIdentifier("\(place).reportSheet")
        .sendsOnCommandReturn("Submit Report", enabled: selected != nil, isSending: submitting, perform: submit)
        .keepsTypedWords(submitting || !detailsText.isEmpty)
        .closesOnEscape("Cancel", enabled: !submitting && detailsText.isEmpty, perform: onDismiss)
    }

    private func submit() {
        guard let selected, !submitting else { return }
        submitting = true
        let trimmed = detailsText.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            await onSubmit(selected, trimmed.isEmpty ? nil : String(trimmed.prefix(1000)))
            submitting = false
        }
    }
}

// MARK: - Cancel sheet

/// Fee-preview + reason radios → `POST /:gigId/cancel`. The preview is
/// fetched before presentation; `nil` falls back to generic copy.
struct GigCancelSheet: View {
    let preview: GigCancellationPreview?
    /// Phase 6b — non-nil when the viewer is the poster of an `assigned`
    /// gig; combined with the preview's `can_reschedule` it surfaces
    /// "Suggest a new time instead".
    var onReschedule: (@MainActor () -> Void)?
    let onConfirm: @MainActor (CancelGigReason?) async -> Void
    let onDismiss: @MainActor () -> Void

    @State private var selected: CancelGigReason?
    @State private var submitting = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("Cancel this task?")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    if let zoneLabel = preview?.zoneLabel {
                        Text(zoneLabel)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                feeCard
                VStack(spacing: Spacing.s2) {
                    ForEach(CancelGigReason.allCases, id: \.rawValue) { reason in
                        RadioRow(
                            label: reason.label,
                            selected: selected == reason,
                            identifier: "gigDetail.cancelSheet.reason_\(reason.rawValue)"
                        ) { selected = reason }
                    }
                }
                if preview?.canReschedule == true, let onReschedule {
                    Button(action: onReschedule) {
                        HStack(spacing: 6) {
                            Icon(.calendar, size: 14, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                            Text("Suggest a new time instead")
                                .font(.system(size: 13.5, weight: .bold))
                                .foregroundStyle(Theme.Color.primaryInk)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(Theme.Color.primary50)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .pointerLift(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("gigDetail.reschedule")
                }
                HStack(spacing: Spacing.s2) {
                    SheetButton(title: "Keep task", style: .ghost, identifier: "gigDetail.cancelSheet.dismiss") {
                        onDismiss()
                    }
                    SheetButton(
                        title: submitting ? "Cancelling…" : "Cancel task",
                        style: .destructive,
                        enabled: !submitting,
                        identifier: "gigDetail.cancelSheet.confirm"
                    ) {
                        Task {
                            submitting = true
                            await onConfirm(selected)
                            submitting = false
                        }
                    }
                }
            }
            .padding(Spacing.s5)
        }
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .accessibilityIdentifier("gigDetail.cancelSheet")
        // No ⌘↩: a key never cancels a task.
        .closesOnEscape("Keep Task", enabled: !submitting, perform: onDismiss)
    }

    private var feeCard: some View {
        let fee = preview?.fee ?? 0
        let free = fee <= 0
        let copy: String = if free, preview?.inGrace == true {
            "Free to cancel — you're in the grace period."
        } else if free {
            "Free to cancel."
        } else {
            "Cancelling now costs \(GigOwnerBidsPanel.amountLabel(fee))."
        }
        return HStack(spacing: Spacing.s2) {
            Icon(
                free ? .check : .alertTriangle,
                size: 15,
                strokeWidth: 2.4,
                color: free ? Theme.Color.success : Theme.Color.warning
            )
            Text(copy)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(free ? Theme.Color.success : Theme.Color.warning)
            Spacer()
        }
        .padding(Spacing.s3)
        .background(free ? Theme.Color.successBg : Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityIdentifier("gigDetail.cancelSheet.fee")
    }
}

// MARK: - Phase 6b — a new time

/// The poster of a booked task suggests another start; the helper answers.
struct GigRescheduleSheet: View {
    /// What stands until the helper says yes, in the server's words.
    let rule: String?
    let onSubmit: @MainActor (Date, String?) async -> String?
    let onDismiss: @MainActor () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var newStart: Date
    /// Another day or time was picked than the one it opens with.
    @State private var startPicked = false
    @State private var noteText = ""
    @State private var submitting = false
    @State private var errorText: String?

    init(
        rule: String?,
        startsWith: Date?,
        onSubmit: @escaping @MainActor (Date, String?) async -> String?,
        onDismiss: @escaping @MainActor () -> Void
    ) {
        self.rule = rule
        self.onSubmit = onSubmit
        self.onDismiss = onDismiss
        _newStart = State(initialValue: startsWith.flatMap { $0 > .now ? $0 : nil } ?? Self.defaultStart())
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Suggest a new time")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Your helper says yes or no. \(rule ?? "")")
                    .fixedSize(horizontal: false, vertical: true)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            startPicker
            TextField("Add a note for your helper (optional)", text: $noteText, axis: .vertical)
                .lineLimit(2...3)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appText)
                .padding(Spacing.s3)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityIdentifier("gigDetail.rescheduleSheet.note")
            if let errorText {
                Text(errorText)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.error)
            }
            HStack(spacing: Spacing.s2) {
                SheetButton(title: "Back", style: .ghost, enabled: !submitting, identifier: "gigDetail.rescheduleSheet.cancel") {
                    onDismiss()
                }
                SheetButton(
                    title: submitting ? "Sending…" : "Suggest it",
                    style: .primary,
                    enabled: !submitting && newStart > Date.now,
                    identifier: "gigDetail.rescheduleSheet.confirm"
                ) {
                    Task { await submit() }
                }
            }
        }
        .padding(Spacing.s5)
        .presentationDetentsFittingContentOnIPad([.height(typeSize.isAccessibilitySize ? 560 : 420), .large])
        .accessibilityIdentifier("gigDetail.rescheduleSheet")
        .sendsOnCommandReturn("Suggest It", enabled: newStart > Date.now, isSending: submitting) {
            Task { await submit() }
        }
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(!closesFreely, isBusy: submitting)
        .closesOnEscape("Back", enabled: closesFreely, perform: onDismiss)
    }

    /// With large text the date alone fills the width: its name stands above it.
    @ViewBuilder private var startPicker: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("New start").accessibilityHidden(true)
                picker.labelsHidden()
            }
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Theme.Color.appText)
        } else {
            picker
        }
    }

    private var picker: some View {
        DatePicker(
            "New start",
            selection: $newStart,
            in: Date.now...,
            displayedComponents: [.date, .hourAndMinute]
        )
        .datePickerStyle(.compact)
        .font(.system(size: 14, weight: .semibold))
        .foregroundStyle(Theme.Color.appText)
        .tint(Theme.Color.primary600)
        .accessibilityIdentifier("gigDetail.rescheduleSheet.date")
        .onChange(of: newStart) { _, _ in startPicked = true }
    }

    /// Nothing picked, typed or on its way: Esc closes the sheet, and so does a tap beside it on a big screen.
    private var closesFreely: Bool {
        !submitting && !startPicked && noteText.isEmpty
    }

    /// Top of the next hour, at least an hour out — a sane future default
    /// that already satisfies the backend's future-only validation.
    private static func defaultStart() -> Date {
        let inAnHour = Date.now.addingTimeInterval(3600)
        return Calendar.current.date(bySetting: .minute, value: 0, of: inAnHour) ?? inAnHour
    }

    private func submit() async {
        guard !submitting else { return }
        submitting = true
        defer { submitting = false }
        let trimmed = noteText.trimmingCharacters(in: .whitespacesAndNewlines)
        if let error = await onSubmit(newStart, trimmed.isEmpty ? nil : trimmed) {
            errorText = error
        } else {
            onDismiss()
        }
    }
}

// MARK: - No-show sheet

/// Confirmation + optional description → `POST /:gigId/report-no-show`.
/// Either party can report; the server says what it leads to.
struct GigNoShowSheet: View {
    /// What the report leads to in this case; empty from a server that doesn't say it yet.
    var consequences: [String] = []
    let onConfirm: @MainActor (String?) async -> Void
    let onDismiss: @MainActor () -> Void

    @State private var descriptionText = ""
    @State private var submitting = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Report a no-show")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("What happens when you report:")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                ForEach(consequences.isEmpty ? ["The task is called off."] : consequences, id: \.self) { line in
                    Text("• \(line)")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            TextField("What happened? (optional)", text: $descriptionText, axis: .vertical)
                .lineLimit(2...4)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appText)
                .padding(Spacing.s3)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityIdentifier("gigDetail.noShowSheet.description")
            HStack(spacing: Spacing.s2) {
                SheetButton(title: "Back", style: .ghost, identifier: "gigDetail.noShowSheet.cancel") {
                    onDismiss()
                }
                SheetButton(
                    title: submitting ? "Reporting…" : "Report no-show",
                    style: .destructive,
                    enabled: !submitting,
                    identifier: "gigDetail.noShowSheet.confirm"
                ) {
                    Task {
                        submitting = true
                        let trimmed = descriptionText.trimmingCharacters(in: .whitespacesAndNewlines)
                        await onConfirm(trimmed.isEmpty ? nil : trimmed)
                        submitting = false
                    }
                }
            }
        }
        .padding(Spacing.s5)
        .presentationDetentsFittingContentOnIPad([.height(400), .large])
        .accessibilityIdentifier("gigDetail.noShowSheet")
        .keepsTypedWords(submitting || !descriptionText.isEmpty)
        // No ⌘↩: this cancels the task and counts against the other person.
        .closesOnEscape("Back", enabled: !submitting && descriptionText.isEmpty, perform: onDismiss)
    }
}

// MARK: - Phase 5b — payment card

/// Compact owner-side payment summary from `GET /:gigId/payment`:
/// Status and original task amount, with included fees and separate tips.
struct GigPaymentCard: View {
    let payment: GigPaymentDTO
    let stateInfo: GigPaymentStateInfo?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s2) {
                Icon(.creditCard, size: 16, strokeWidth: 2, color: Theme.Color.appText)
                Text("Payment")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                statusChip
            }
            VStack(spacing: Spacing.s2) {
                // A fee charge replaces the full-task platform fee and total.
                if payment.gigFee == nil, let fee = payment.amountPlatformFee, fee > 0 {
                    row(label: "Platform fee (included)", cents: fee)
                }
                if let tip = payment.tipAmount, tip > 0 {
                    row(label: "Tip", cents: tip)
                }
                Rectangle()
                    .fill(Theme.Color.appBorder)
                    .frame(height: 1)
                if let gigFee = payment.gigFee {
                    feeRow(gigFee)
                } else {
                    totalRow
                }
                RefundNote(payment.refundNote, size: 13)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let holdNote = payment.holdNote {
                    Text(holdNote)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(Spacing.s3)
                        .background(Theme.Color.warningBg)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .accessibilityIdentifier("gigDetail.payment.holdNote")
                }
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityIdentifier("gigDetail.payment")
    }

    /// `stateInfo.label` ("Authorized", "Payment Captured", …) tinted by
    /// the backend's tone; falls back to a humanized raw status.
    private var statusChip: some View {
        let wasSentBack = payment.refundNote != nil && payment.paymentStatus?.hasPrefix("refunded") == true
        let label = (wasSentBack ? RefundNote.cameBack : stateInfo?.label)
            ?? (payment.paymentStatus ?? "Pending").replacingOccurrences(of: "_", with: " ").capitalized
        let tone = Self.chipTone(wasSentBack ? nil : stateInfo?.color)
        return Text(label)
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(tone.fg)
            .padding(.horizontal, 10)
            .padding(.vertical, Spacing.s1)
            .background(tone.bg)
            .clipShape(Capsule())
    }

    /// Tips ride separate Payment rows and stay distinct from this task's
    /// authorized or captured amount.
    private var totalRow: some View {
        HStack {
            Text(amountLabel)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Spacer()
            Text(payment.amountTotal.map(Self.centsLabel) ?? "Unavailable")
                .font(.system(size: 15, weight: .heavy).monospacedDigit())
                .foregroundStyle(Theme.Color.appText)
        }
        .accessibilityIdentifier("gigDetail.payment.total")
    }

    /// The charged no-show or cancellation fee and the released rest of the hold.
    private func feeRow(_ fee: GigPaymentFeeDTO) -> some View {
        HStack {
            Text(fee.line)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Spacer()
        }
        .accessibilityIdentifier("gigDetail.payment.fee")
    }

    private var amountLabel: String {
        if payment.paymentStatus == "authorized" { return "Authorization hold" }
        if payment.paymentStatus == "capture_pending" { return "Capture pending" }
        if payment.capturedAt != nil || [
            "captured_hold", "transfer_scheduled", "transfer_pending", "transferred",
            "refunded_partial", "refunded_full", "disputed"
        ].contains(payment.paymentStatus ?? "") { return "Task charged" }
        return "Payment total"
    }

    private func row(label: String, cents: Double) -> some View {
        HStack {
            Text(label)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer()
            Text(Self.centsLabel(cents))
                .font(.system(size: 12.5, weight: .semibold).monospacedDigit())
                .foregroundStyle(Theme.Color.appTextStrong)
        }
    }

    static func centsLabel(_ cents: Double) -> String {
        String(format: "$%.2f", cents / 100)
    }

    /// Map the backend's `stateInfo.color` to theme tones.
    static func chipTone(_ color: String?) -> (fg: Color, bg: Color) {
        switch color {
        case "green": (Theme.Color.success, Theme.Color.successBg)
        case "yellow", "orange": (Theme.Color.warning, Theme.Color.warningBg)
        case "blue": (Theme.Color.info, Theme.Color.infoBg)
        case "red": (Theme.Color.error, Theme.Color.errorBg)
        default: (Theme.Color.appTextSecondary, Theme.Color.appSurfaceSunken)
        }
    }
}

// MARK: - Phase 5b — change orders

/// "Changes" card under the active-task panel: one row per change order
/// (type · description · ±$ · status) with role-gated actions, plus the
/// "Propose a change" footer.
struct GigChangesCard: View {
    let orders: [GigChangeOrderDTO]
    let inFlightOrderId: String?
    /// Set when price changes can't be approved on this task: a pending price order shows this
    /// sentence (none when empty) instead of Approve (Reject stays).
    var priceChangeUnavailableReason: String?
    /// `true` when the signed-in viewer proposed the order (→ Withdraw);
    /// otherwise the viewer is the counterparty (→ Approve / Reject).
    let isOwnOrder: @MainActor (GigChangeOrderDTO) -> Bool
    let onApprove: @MainActor (GigChangeOrderDTO) -> Void
    let onReject: @MainActor (GigChangeOrderDTO) -> Void
    let onWithdraw: @MainActor (GigChangeOrderDTO) -> Void
    let onPropose: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s2) {
                Icon(.arrowsRepeat, size: 16, strokeWidth: 2, color: Theme.Color.appText)
                Text("Changes")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
            }
            if orders.isEmpty {
                Text("No changes proposed yet. Need more time or a change in scope? Propose it here.")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                ForEach(orders) { order in
                    orderRow(order)
                }
            }
            proposeButton
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityIdentifier("gigDetail.changes")
    }

    private func orderRow(_ order: GigChangeOrderDTO) -> some View {
        let status = (order.status ?? "pending").lowercased()
        let inFlight = inFlightOrderId == order.id
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Text(Self.typeLabel(order.type))
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                if let delta = Self.deltaLabel(order) {
                    Text(delta)
                        .font(.system(size: 13, weight: .heavy).monospacedDigit())
                        .foregroundStyle((order.amountChange ?? 0) < 0 ? Theme.Color.success : Theme.Color.primaryInk)
                }
                Spacer()
                statusChip(status)
            }
            if let description = order.description, !description.isEmpty {
                Text(description)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineLimit(3)
            }
            Text(requesterLine(order))
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("gigDetail.change_\(order.id).requester")
            if status == "pending" {
                pendingActions(order, inFlight: inFlight)
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .opacity(["rejected", "withdrawn"].contains(status) ? 0.55 : 1)
        .accessibilityIdentifier("gigDetail.change_\(order.id)")
    }

    /// Who asked for the change, named as the task names its people (`displayName`: their Local Profile, or the
    /// business; older servers sent only the account name).
    private func requesterLine(_ order: GigChangeOrderDTO) -> String {
        if isOwnOrder(order) { return "From you" }
        // No requester means the person has deleted their account.
        guard let requester = order.requester else { return "From a former member" }
        return "From \(requester.resolvedDisplayName)"
    }

    private func pendingActions(_ order: GigChangeOrderDTO, inFlight: Bool) -> some View {
        let approveUnavailableReason = (order.amountChange ?? 0) != 0 ? priceChangeUnavailableReason : nil
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            if !isOwnOrder(order), let approveUnavailableReason, !approveUnavailableReason.isEmpty {
                Text(approveUnavailableReason)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("gigDetail.change_\(order.id).approveUnavailable")
            }
            pendingButtons(order, approveUnavailable: approveUnavailableReason != nil)
        }
        .disabled(inFlight)
        .opacity(inFlight ? 0.6 : 1)
    }

    private func pendingButtons(_ order: GigChangeOrderDTO, approveUnavailable: Bool) -> some View {
        HStack(spacing: Spacing.s2) {
            if isOwnOrder(order) {
                rowButton(
                    "Withdraw",
                    icon: .x,
                    style: .muted,
                    identifier: "gigDetail.change_\(order.id).withdraw"
                ) { onWithdraw(order) }
            } else {
                if !approveUnavailable {
                    rowButton(
                        "Approve",
                        icon: .check,
                        style: .primary,
                        identifier: "gigDetail.change_\(order.id).approve"
                    ) { onApprove(order) }
                }
                rowButton(
                    "Reject",
                    icon: .x,
                    style: .destructive,
                    identifier: "gigDetail.change_\(order.id).reject"
                ) { onReject(order) }
            }
        }
    }

    private var proposeButton: some View {
        Button(action: onPropose) {
            HStack(spacing: 6) {
                Icon(.plus, size: 14, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                Text("Propose a change")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInk)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 40)
            .background(Theme.Color.primary50)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("gigDetail.changes.propose")
    }

    private enum RowButtonStyle {
        case primary, destructive, muted

        var fg: Color {
            switch self {
            case .primary: Theme.Color.appTextInverse
            case .destructive: Theme.Color.error
            case .muted: Theme.Color.appTextSecondary
            }
        }

        var bg: Color {
            switch self {
            case .primary: Theme.Color.primary600
            case .destructive: Theme.Color.errorBg
            case .muted: Theme.Color.appSurfaceSunken
            }
        }
    }

    private func rowButton(
        _ title: String,
        icon: PantopusIcon,
        style: RowButtonStyle,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 12, strokeWidth: 2.4, color: style.fg)
                Text(title)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(style.fg)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 34)
            .background(style.bg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func statusChip(_ status: String) -> some View {
        let label: String = switch status {
        case "approved": "Approved"
        case "rejected": "Rejected"
        case "withdrawn": "Withdrawn"
        default: "Pending"
        }
        let tone: (fg: Color, bg: Color) = switch status {
        case "approved": (Theme.Color.success, Theme.Color.successBg)
        case "rejected": (Theme.Color.error, Theme.Color.errorBg)
        case "withdrawn": (Theme.Color.appTextSecondary, Theme.Color.appSurfaceSunken)
        default: (Theme.Color.warning, Theme.Color.warningBg)
        }
        return Text(label)
            .font(.system(size: 10.5, weight: .bold))
            .foregroundStyle(tone.fg)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(tone.bg)
            .clipShape(Capsule())
    }

    static func typeLabel(_ raw: String?) -> String {
        guard let raw, let type = GigChangeOrderType(rawValue: raw) else {
            return (raw ?? "change").replacingOccurrences(of: "_", with: " ").capitalized
        }
        return type.label
    }

    /// "±$X" (+ "·+Ymin" when a time delta rides along).
    static func deltaLabel(_ order: GigChangeOrderDTO) -> String? {
        var pieces: [String] = []
        if let amount = order.amountChange, amount != 0 {
            let sign = amount < 0 ? "−" : "+"
            pieces.append("\(sign)\(GigOwnerBidsPanel.amountLabel(abs(amount)))")
        }
        if let minutes = order.timeChangeMinutes, minutes != 0 {
            pieces.append("+\(minutes) min")
        }
        return pieces.isEmpty ? nil : pieces.joined(separator: " · ")
    }
}

/// Propose-a-change sheet: type chips, description, signed dollar delta,
/// optional extra minutes → `POST /:gigId/change-orders`.
struct GigChangeOrderSheet: View {
    /// Set when the server refuses price changes on this task: the sheet leaves out the two price
    /// types and the amount field and shows this sentence (none when empty) in their place.
    let priceChangeUnavailableReason: String?
    let onSubmit: @MainActor (GigChangeOrderType, String, Double?, Int?) async -> String?
    let onDismiss: @MainActor () -> Void

    private var priceChangesAvailable: Bool {
        priceChangeUnavailableReason == nil
    }

    @State private var type: GigChangeOrderType
    @State private var descriptionText = ""
    @State private var amountText = ""
    @State private var amountIsDecrease = false
    @State private var minutesText = ""
    @State private var submitting = false
    @State private var errorText: String?

    private let typeColumns = [GridItem(.flexible()), GridItem(.flexible())]

    init(
        priceChangeUnavailableReason: String? = nil,
        onSubmit: @escaping @MainActor (GigChangeOrderType, String, Double?, Int?) async -> String?,
        onDismiss: @escaping @MainActor () -> Void
    ) {
        self.priceChangeUnavailableReason = priceChangeUnavailableReason
        self.onSubmit = onSubmit
        self.onDismiss = onDismiss
        _type = State(initialValue: priceChangeUnavailableReason == nil ? .priceIncrease : .scopeAddition)
    }

    private var offeredTypes: [GigChangeOrderType] {
        guard !priceChangesAvailable else { return GigChangeOrderType.allCases }
        return GigChangeOrderType.allCases.filter { $0 != .priceIncrease && $0 != .priceDecrease }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("Propose a change")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("The other party has to approve before it takes effect.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let priceChangeUnavailableReason, !priceChangeUnavailableReason.isEmpty {
                    Text(priceChangeUnavailableReason)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("gigDetail.changeSheet.priceUnavailable")
                }
                typePicker
                descriptionField
                if priceChangesAvailable {
                    amountField
                }
                minutesField
                if let errorText {
                    Text(errorText)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.Color.error)
                }
                HStack(spacing: Spacing.s2) {
                    SheetButton(title: "Cancel", style: .ghost, enabled: !submitting, identifier: "gigDetail.changeSheet.cancel") {
                        onDismiss()
                    }
                    SheetButton(
                        title: submitting ? "Sending…" : "Send request",
                        style: .primary,
                        enabled: isValid && !submitting,
                        identifier: "gigDetail.changeSheet.submit"
                    ) {
                        Task { await submit() }
                    }
                }
            }
            .padding(Spacing.s5)
        }
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        .accessibilityIdentifier("gigDetail.changeSheet")
        .sendsOnCommandReturn("Send Request", enabled: isValid, isSending: submitting) { Task { await submit() } }
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(!closesFreely, isBusy: submitting)
        .closesOnEscape("Cancel", enabled: closesFreely, perform: onDismiss)
    }

    /// Nothing typed or on its way: Esc closes the sheet, and so does a tap beside it on a big screen.
    private var closesFreely: Bool {
        !submitting && descriptionText.isEmpty && amountText.isEmpty && minutesText.isEmpty
    }

    private var typePicker: some View {
        LazyVGrid(columns: typeColumns, spacing: Spacing.s2) {
            ForEach(offeredTypes, id: \.rawValue) { candidate in
                let selected = type == candidate
                Button {
                    type = candidate
                    amountIsDecrease = candidate == .priceDecrease || candidate == .scopeReduction
                } label: {
                    Text(candidate.label)
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(selected ? Theme.Color.primaryInkStrong : Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 36)
                        .background(selected ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                                .stroke(selected ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("gigDetail.changeSheet.type_\(candidate.rawValue)")
            }
        }
    }

    private var descriptionField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("What's changing?")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            TextField("Describe the change (at least 5 characters)", text: $descriptionText, axis: .vertical)
                .lineLimit(2...4)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appText)
                .padding(Spacing.s3)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityIdentifier("gigDetail.changeSheet.description")
        }
    }

    private var amountField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Price change (optional)")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                Button { amountIsDecrease.toggle() } label: {
                    Text(amountIsDecrease ? "−" : "+")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(amountIsDecrease ? Theme.Color.success : Theme.Color.primaryInk)
                        .frame(width: 44, height: 48)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("gigDetail.changeSheet.amountSign")
                HStack(spacing: Spacing.s2) {
                    Text("$")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .allowsHitTesting(false)
                    TextField("0", text: $amountText)
                        .keyboardType(.decimalPad)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityIdentifier("gigDetail.changeSheet.amount")
                }
                .padding(.horizontal, Spacing.s3)
                .frame(height: 48)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
        }
    }

    private var minutesField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Extra minutes (optional)")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            TextField("0", text: $minutesText)
                .keyboardType(.numberPad)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .padding(.horizontal, Spacing.s3)
                .frame(height: 48)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityIdentifier("gigDetail.changeSheet.minutes")
        }
    }

    private var isValid: Bool {
        descriptionText.trimmingCharacters(in: .whitespacesAndNewlines).count >= 5
    }

    /// Signed dollars — the +/− toggle applies the sign.
    private var parsedAmount: Double? {
        guard priceChangesAvailable else { return nil }
        let cleaned = amountText
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "$", with: "")
            .replacingOccurrences(of: ",", with: "")
        guard let value = Double(cleaned), value > 0 else { return nil }
        return amountIsDecrease ? -value : value
    }

    private var parsedMinutes: Int? {
        guard let value = Int(minutesText.trimmingCharacters(in: .whitespacesAndNewlines)), value > 0 else {
            return nil
        }
        return value
    }

    private func submit() async {
        guard isValid, !submitting else { return }
        submitting = true
        defer { submitting = false }
        let trimmed = descriptionText.trimmingCharacters(in: .whitespacesAndNewlines)
        if let error = await onSubmit(type, trimmed, parsedAmount, parsedMinutes) {
            errorText = error
        } else {
            onDismiss()
        }
    }
}

// MARK: - Phase 5b — running late sheet

/// ETA chips (10/20/30/45/60 min) + optional note →
/// `POST /:gigId/worker-ack` with `running_late`.
struct GigRunningLateSheet: View {
    let onSubmit: @MainActor (Int, String?) async -> String?
    let onDismiss: @MainActor () -> Void

    @State private var etaMinutes = 20
    @State private var noteText = ""
    @State private var submitting = false
    @State private var errorText: String?

    private static let presets = [10, 20, 30, 45, 60]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Running late?")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Let the poster know roughly how late you'll be.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            HStack(spacing: Spacing.s2) {
                ForEach(Self.presets, id: \.self) { minutes in
                    let selected = etaMinutes == minutes
                    Button { etaMinutes = minutes } label: {
                        Text("\(minutes)m")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(selected ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .frame(maxWidth: .infinity)
                            .frame(height: 40)
                            .background(selected ? Theme.Color.warningSolid : Theme.Color.appSurfaceSunken)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                            .pointerLift(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("gigDetail.runningLateSheet.eta_\(minutes)")
                }
            }
            TextField("Add a note (optional)", text: $noteText, axis: .vertical)
                .lineLimit(2...3)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appText)
                .padding(Spacing.s3)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityIdentifier("gigDetail.runningLateSheet.note")
            if let errorText {
                Text(errorText)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.error)
            }
            HStack(spacing: Spacing.s2) {
                SheetButton(title: "Back", style: .ghost, enabled: !submitting, identifier: "gigDetail.runningLateSheet.cancel") {
                    onDismiss()
                }
                SheetButton(
                    title: submitting ? "Sending…" : "Send \"~\(etaMinutes) min late\"",
                    style: .primary,
                    enabled: !submitting,
                    identifier: "gigDetail.runningLateSheet.submit"
                ) {
                    Task { await submit() }
                }
            }
        }
        .padding(Spacing.s5)
        .presentationDetentsFittingContentOnIPad([.height(340)])
        .accessibilityIdentifier("gigDetail.runningLateSheet")
        .sendsOnCommandReturn("Send", enabled: true, isSending: submitting) { Task { await submit() } }
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(!noteText.isEmpty, isBusy: submitting)
        .closesOnEscape("Back", enabled: !submitting && noteText.isEmpty, perform: onDismiss)
    }

    private func submit() async {
        guard !submitting else { return }
        submitting = true
        defer { submitting = false }
        let trimmed = noteText.trimmingCharacters(in: .whitespacesAndNewlines)
        if let error = await onSubmit(etaMinutes, trimmed.isEmpty ? nil : trimmed) {
            errorText = error
        } else {
            onDismiss()
        }
    }
}

// MARK: - Shared sheet bits

/// Selectable radio-style row used by the report + cancel sheets.
struct RadioRow: View {
    let label: String
    let selected: Bool
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Text(label)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                if selected {
                    Icon(.check, size: 18, color: Theme.Color.primaryInk)
                }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: Radii.md)
                    .fill(selected ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md)
                    .stroke(selected ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

/// 46pt sheet action button in ghost / primary / destructive flavours.
struct SheetButton: View {
    enum Style { case ghost, primary, destructive }

    let title: String
    let style: Style
    var enabled: Bool = true
    let identifier: String
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(foreground)
                .frame(maxWidth: .infinity)
                .frame(height: 46)
                .background(background)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(style == .ghost ? Theme.Color.appBorder : Color.clear, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .pointerClickArea()
                .pointerControl(filled: style != .ghost, cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier(identifier)
    }

    private var foreground: Color {
        guard enabled else { return Theme.Color.appTextMuted }
        return switch style {
        case .ghost: Theme.Color.appText
        case .primary, .destructive: Theme.Color.appTextInverse
        }
    }

    private var background: Color {
        guard enabled else { return Theme.Color.appSurfaceSunken }
        return switch style {
        case .ghost: Color.clear
        case .primary: Theme.Color.primarySolid
        case .destructive: Theme.Color.errorSolid
        }
    }
}

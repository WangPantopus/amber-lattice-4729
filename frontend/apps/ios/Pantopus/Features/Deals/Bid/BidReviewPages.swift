//
//  BidReviewPages.swift
//  Pantopus
//
//  "Review your bid" (`docs/product/deal-agent/design-revision-2.html`, 02A): what the helper would take home, before anything
//  is sent, and the trip those numbers rest on. Only the helper sees either.
//

import SwiftUI

/// 02A: what the helper takes home. Theirs alone.
struct BidReviewPage: View {
    @Bindable var model: BidFormModel
    let onClose: () -> Void
    let onSetUpPayouts: () -> Void
    let onSent: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Review your \(model.noun)", isBusy: model.isSending, onBack: back, onClose: onClose)
            ScrollView {
                if let preview = model.preview {
                    content(preview)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s2)
                        .padding(.bottom, Spacing.s6)
                }
            }
            .bringsRefusalIntoSight(model.refusal)
            if let preview = model.preview {
                DealBottomBar(
                    primary: DealAct(
                        title: preview.button,
                        isEnabled: NetworkMonitor.shared.isOnline && !model.isClosedToThem,
                        isBusy: model.isSending,
                        identifier: "bidReview.send"
                    ) { Task { if await model.send() { onSent() } } },
                    quiet: DealAct(title: "Edit \(model.noun)", identifier: "bidReview.edit", run: back),
                    why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline
                )
            }
        }
        .background(Theme.Color.appBg)
        // Something in the bid changed under it: its numbers no longer hold.
        .onChange(of: model.preview == nil) { _, gone in if gone, model.path.last == .review { back() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bidReview")
    }

    private func content(_ preview: GigBidPreviewResponse) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: preview.title)
            DealRowGroup(rows: preview.work, identifier: "bidReview.work")
            // What isn't covered or wasn't answered is said once more before it goes out.
            if let coverage = model.coverage, coverage.tone == .warning {
                DealCard(title: coverage.title, line: coverage.line, tone: coverage.tone, identifier: "bidReview.coverage")
            }
            words
            DealOverline(text: "Your \(model.noun)")
            DealRowGroup(rows: preview.money, identifier: "bidReview.money")
            if let rate = preview.rate {
                DealCard(title: rate.title, line: rate.line, tone: rate.tone == "warn" ? .warning : .info, identifier: "bidReview.rate")
                if rate.tone == "warn", let least = preview.leastCents {
                    DealNote(text: "\(DealMoney.text(cents: least)) or more reaches your minimum.")
                        .accessibilityIdentifier("bidReview.least")
                }
            } else {
                DealCard(title: "Say how long it takes to see your hourly pay.", tone: .info, identifier: "bidReview.rate")
            }
            ForEach(preview.warnings ?? [], id: \.self) { warning in
                DealCard(title: warning.line, tone: .warning, identifier: "bidReview.warning.\(warning.kind)")
            }
            estimate(preview.note)
            BidRefusal(model: model, onSetUpPayouts: onSetUpPayouts)
        }
    }

    /// What goes with it in the helper's own words.
    @ViewBuilder private var words: some View {
        let note = model.note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty {
            DealOverline(text: model.target.kind == .suggest ? "Why this price" : "Your note")
            Text(note)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .dealBox()
                .accessibilityIdentifier("bidReview.note")
        }
    }

    /// "Based on straight-line distance and your travel allowances. Edit estimate ›", the whole of it one button.
    private func estimate(_ note: String?) -> some View {
        let edit = Text("Edit estimate \u{203A}").fontWeight(.semibold).foregroundStyle(Theme.Color.primaryInk)
        return Button { model.path.append(.trip) } label: {
            Text("\(note.map { "\($0) " } ?? "")\(edit)")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 2)
        .accessibilityLabel("Edit estimate")
        .accessibilityHint(note ?? "")
        .accessibilityIdentifier("bidReview.editEstimate")
    }

    private func back() {
        if model.path.last == .review { model.path.removeLast() }
    }
}

/// "Your trip": the helper's own numbers for this one bid.
struct BidTripPage: View {
    @Bindable var model: BidFormModel
    let onClose: () -> Void
    @State private var minutes: Int
    @State private var otherMinutes: Int
    @State private var miles: String
    @State private var perMile: String

    init(model: BidFormModel, onClose: @escaping () -> Void) {
        self.model = model
        self.onClose = onClose
        let trip = model.preview?.trip
        _minutes = State(initialValue: trip?.minutes ?? 0)
        _otherMinutes = State(initialValue: trip?.otherMinutes ?? 0)
        // The field reads a point as its decimal mark, whatever the phone's region.
        let style = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...1)).grouping(.never)
        _miles = State(initialValue: trip.map { $0.miles.formatted(style.locale(Locale(identifier: "en_US"))) } ?? "")
        // Nothing yet is an empty field, so a number typed there isn't put behind a 0.
        _perMile = State(initialValue: DealMoney.typed(cents: trip.flatMap { $0.centsPerMile > 0 ? $0.centsPerMile : nil }))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Your trip", isBusy: model.isLooking, onBack: back, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        time("Round-trip time", $minutes, identifier: "bidTrip.minutes")
                        PlaceRowDivider()
                        DealAmountRow(label: "Miles there and back", text: $miles, unit: " mi", prefix: "", identifier: "bidTrip.miles")
                        PlaceRowDivider()
                        DealAmountRow(label: "Cost per mile", placeholder: "$0", text: $perMile, identifier: "bidTrip.perMile")
                        PlaceRowDivider()
                        time("Setup and disposal time", $otherMinutes, identifier: "bidTrip.other")
                    }
                    DealNote(text: "The miles start as twice the straight-line distance.")
                    DealNote(text: "Only you see this.")
                    if let words = model.refusal {
                        DealCard(title: words, tone: .warning, identifier: "bidTrip.refusal").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.refusal)
            DealBottomBar(primary: DealAct(
                title: "Use for this \(model.noun)",
                isEnabled: NetworkMonitor.shared.isOnline,
                isBusy: model.isLooking,
                identifier: "bidTrip.use"
            ) {
                Keyboard.close()
                Task { await model.use(trip) }
            })
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bidTrip")
    }

    private func time(_ label: String, _ value: Binding<Int>, identifier: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .padding(.top, 13)
                .accessibilityHidden(true)
            DealStepper(label: label, value: value, range: 0...480, step: 5, identifier: identifier) { "\($0) min" }
        }
    }

    private var trip: GigBidTrip {
        GigBidTrip(
            minutes: minutes,
            miles: min(Double(miles) ?? 0, 500),
            centsPerMile: min(DealMoney.cents(typed: perMile) ?? 0, 1000),
            otherMinutes: otherMinutes
        )
    }

    private func back() {
        if model.path.last == .trip { model.path.removeLast() }
    }
}

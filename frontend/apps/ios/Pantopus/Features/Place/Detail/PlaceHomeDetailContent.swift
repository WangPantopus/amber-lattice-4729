//
//  PlaceHomeDetailContent.swift
//  Pantopus
//
//  C4 — Your home detail. Property facts (2×2), the value estimate with
//  its range (no trend line: there is no value history), the tax assessment, and the device-local
//  equity calculator (private to the resident, never sent to the server
//  — the codebase's deliberate privacy stance for equity).
//  The value, assessment and equity are the confirmed owner's; renters and
//  household members see the Home's facts and systems. Systems read as a
//  timeline (install year to now over the typical range, how each year is
//  known, the last service where recorded), with Ask Pantopus as the way to
//  add or correct a year.
//

import SwiftUI

struct PlaceHomeDetailContent: View {
    let intel: PlaceIntelligence
    let vm: PlaceDetailViewModel
    /// Ask Pantopus about this home: its system card records or corrects a year.
    var onAsk: (() -> Void)?

    private var home: PlaceYourHomeData? {
        guard let env = vm.section(.yourHome, in: intel), env.status == .ready || env.status == .stale
        else { return nil }
        return env.yourHome
    }

    private static func hasFacts(_ data: PlaceYourHomeData) -> Bool {
        data.yearBuilt != nil || data.sqft != nil || data.bedrooms != nil || data.bathrooms != nil || data.lotSqft != nil
    }

    private func factsSource(_ env: PlaceSectionEnvelope) -> String {
        if let source = env.source, !source.isEmpty { return source }
        return "County public records · estimate model"
    }

    /// One column on a phone; on a big screen the property, its value and the systems side by side
    /// (`PlaceColumns(balanced:)`), each section whole.
    var body: some View {
        PlaceColumns(balanced: true) {
            if let env = vm.section(.yourHome, in: intel) {
                if let data = home {
                    VStack(alignment: .leading, spacing: 0) { property(data, env: env) }
                        .placeColumn(.leading, order: 0)
                    VStack(alignment: .leading, spacing: 0) { value(data, env: env) }
                        .placeColumn(.leading, order: 1)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        PlaceDetailSectionLabel(text: "Your home")
                        vm.fallbackCard(env)
                    }
                    .placeColumn(.leading, order: 0)
                }
            }

            // `your_home` is Band B and needs a county record, so it is
            // unavailable on plenty of installs. The Systems Ledger is
            // Band C — the household's own record — and renders either way.
            if let systemsEnv = vm.section(.homeSystems, in: intel) {
                VStack(alignment: .leading, spacing: 0) { systems(systemsEnv) }
                    .placeColumn(.leading, order: 2)
            }
        }
    }

    @ViewBuilder
    private func property(_ data: PlaceYourHomeData, env: PlaceSectionEnvelope) -> some View {
        PlaceDetailSectionLabel(text: "Property")
        // A home with only estimates has no facts to show: the empty grid would read as a record.
        if data.estimate == nil || Self.hasFacts(data) {
            FactsCard(data: data)
            // The server names where the facts came from: county records,
            // or the details the household entered.
            if let label = env.provenance?.label {
                PlaceSourceNote(name: label)
            } else {
                PlaceSourceNote(
                    name: factsSource(env),
                    asOf: PlacePresentation.fmtMonthYear(env.asOf)
                )
            }
        }
        // The estimate's own last line names where its figures came from.
        if let estimate = data.estimate {
            EstimateCard(estimate: estimate)
        }
    }

    @ViewBuilder
    private func value(_ data: PlaceYourHomeData, env: PlaceSectionEnvelope) -> some View {
        switch intel.valueAccess {
        case .shown:
            PlaceDetailSectionLabel(text: "Value")
            if let card = data.valueCard {
                RecordValueCard(card: card)
                if let source = card.source {
                    PlaceSourceNote(name: source)
                }
            } else {
                ValueCard(data: data)
                if let assessed = data.assessedValue {
                    AssessmentCard(assessed: assessed)
                }
                if let valueSource = data.valueSource {
                    PlaceSourceNote(name: valueSource)
                } else if data.estimatedValue != nil || data.assessedValue != nil {
                    PlaceSourceNote(
                        name: "County public records · estimate model",
                        asOf: PlacePresentation.fmtMonthYear(env.asOf)
                    )
                }
            }

            // An assessment alone isn't a value to borrow against.
            if data.valueCard == nil || data.estimatedValue != nil {
                PlaceDetailSectionLabel(text: "Equity")
                EquityCalculator(estimatedValue: data.estimatedValue)
            }
        case .pending:
            // The value is the confirmed owner's; a pending owner waits for the ownership review.
            PlaceDetailSectionLabel(text: "Value")
            PlaceLockedCard(
                icon: .landmark,
                title: "Estimated value",
                reason: "Available once your ownership is confirmed.",
                cta: "Confirm ownership"
            )
        case .hidden:
            // Renters and other household members see the Home's facts.
            EmptyView()
        }
    }

    @ViewBuilder
    private func systems(_ systemsEnv: PlaceSectionEnvelope) -> some View {
        PlaceDetailSectionLabel(text: "Systems")
        if let systems = systemsEnv.homeSystems,
           systemsEnv.status == .ready || systemsEnv.status == .stale {
            PlaceDetailCard {
                VStack(alignment: .leading, spacing: 12) {
                    PlaceSystemsTimeline(data: systems, full: true)
                    if let onAsk {
                        PlaceTextButton(title: "Add or correct an install year", minHeight: 44, action: onAsk)
                            .accessibilityHint("Asks Pantopus, which can record the year for this home.")
                            .accessibilityIdentifier("place.systems.correct")
                    }
                }
            }
            PlaceSourceNote(name: systemsEnv.source ?? "", asOf: "typical service life")
        } else {
            vm.fallbackCard(systemsEnv)
        }
    }
}

// MARK: - Facts 2×2

private struct FactsCard: View {
    let data: PlaceYourHomeData

    var body: some View {
        PlaceDetailCard {
            VStack(spacing: 16) {
                HStack(spacing: 16) {
                    PlaceFactCell(icon: .home, label: "Year built", value: data.yearBuilt.map(String.init) ?? "—")
                    PlaceFactCell(
                        icon: .building2,
                        label: "Living area",
                        value: data.sqft.map { "\(PlacePresentation.grouped($0)) sqft" } ?? "—"
                    )
                }
                HStack(spacing: 16) {
                    PlaceFactCell(icon: .users, label: "Bed / bath", value: bedBath)
                    PlaceFactCell(
                        icon: .mapPin,
                        label: "Lot size",
                        value: data.lotSqft.map { "\(PlacePresentation.grouped($0)) sqft" } ?? "—"
                    )
                }
            }
        }
    }

    private var bedBath: String {
        let bd = data.bedrooms.map { "\($0)bd" }
        let ba = data.bathrooms.map { b -> String in
            b == b.rounded() ? "\(Int(b))ba" : String(format: "%.1fba", b)
        }
        let parts = [bd, ba].compactMap { $0 }
        return parts.isEmpty ? "—" : parts.joined(separator: " ")
    }
}

// MARK: - Estimate card

/// No record of this home: the server's labeled estimates, apart from the facts.
private struct EstimateCard: View {
    let estimate: PlaceHomeEstimate

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 10) {
                Text(estimate.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                ForEach(estimate.rows) { row in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(row.label)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Spacer(minLength: 0)
                        Text(row.value)
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.trailing)
                    }
                    .accessibilityElement(children: .combine)
                }
                ForEach([estimate.note, estimate.footer].compactMap { $0 }, id: \.self) { line in
                    Text(line)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
        }
    }
}

// MARK: - Value card

private struct ValueCard: View {
    let data: PlaceYourHomeData

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .bottom, spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(PlacePresentation.money(data.estimatedValue) ?? "—")
                            .font(.system(size: 28, weight: .bold))
                            .kerning(-0.5)
                            .foregroundStyle(Theme.Color.appText)
                        if let lo = data.valueLow, let hi = data.valueHigh,
                           let loS = PlacePresentation.money(lo), let hiS = PlacePresentation.money(hi) {
                            Text("\(loS) – \(hiS)")
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(Theme.Color.appTextMuted)
                        }
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }
}

/// The server's card: each number says what it is.
private struct RecordValueCard: View {
    let card: HomeValueCardDTO

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 8) {
                Text(card.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextMuted)
                if let number = card.value {
                    Text(number)
                        .font(.system(size: 28, weight: .bold))
                        .kerning(-0.5)
                        .foregroundStyle(Theme.Color.appText)
                } else if let message = card.emptyMessage {
                    Text(message)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HomeValueCardDetails(card: card)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct AssessmentCard: View {
    let assessed: Double

    var body: some View {
        PlaceDetailCard(padding: 16) {
            HStack(spacing: 11) {
                PlaceIconTile(icon: .landmark, tone: .muted, size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Assessed value")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextMuted)
                    Text(PlacePresentation.money(assessed) ?? "—")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                }
                Spacer(minLength: 0)
                Text("Tax roll")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
    }
}

// MARK: - Equity calculator (device-local, private)

private struct EquityCalculator: View {
    let estimatedValue: Double?

    private enum Stage { case prompt, form, result }
    @State private var stage: Stage = .prompt
    @State private var loanBalance = ""
    @State private var rate = ""

    private var equity: Double? {
        guard let value = estimatedValue, let loan = Double(loanBalance.filter { $0.isNumber || $0 == "." })
        else { return nil }
        return max(value - loan, 0)
    }

    var body: some View {
        VStack(spacing: 8) {
            switch stage {
            case .prompt:
                Button { stage = .form } label: {
                    PlaceDetailCard(padding: 16) {
                        HStack(spacing: 11) {
                            PlaceIconTile(icon: .zap, tone: .sky, size: 32)
                            Text("Add your mortgage to see your equity")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Theme.Color.appText)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            PlaceChevron()
                        }
                    }
                    .pointerCardHover(cornerRadius: Radii.xl)
                }
                .buttonStyle(.plain)
            case .form:
                PlaceDetailCard {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Your mortgage")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        moneyField(title: "Loan balance", text: $loanBalance)
                        moneyField(title: "Interest rate (%)", text: $rate)
                        PrimaryButton(title: "Calculate", isEnabled: equity != nil) { stage = .result }
                    }
                }
            case .result:
                PlaceDetailCard {
                    VStack(spacing: 10) {
                        Text(PlacePresentation.money(equity) ?? "—")
                            .pantopusTextStyle(.h1)
                            .foregroundStyle(Theme.Color.home)
                        Text("Estimated equity")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextMuted)
                        Button("Edit") { stage = .form }
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            HStack(spacing: 6) {
                Icon(.lock, size: 12, strokeWidth: 2, color: Theme.Color.appTextMuted)
                Text("Private to you — never shown to others")
            }
            .font(Theme.Font.caption)
            .foregroundStyle(Theme.Color.appTextMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func moneyField(title: String, text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.appTextMuted)
            TextField("", text: text)
                .keyboardType(.decimalPad)
                .font(.system(size: 16, weight: .medium))
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }
}

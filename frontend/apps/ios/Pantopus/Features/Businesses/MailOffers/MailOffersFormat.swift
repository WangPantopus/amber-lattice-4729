//
//  MailOffersFormat.swift
//  Pantopus
//
//  Words, dates and small shared pieces for a business's Mail & Offers screens (Wave E): the campaign list, the
//  composer, a campaign's numbers and the staff coupon scanner. Money, reach and counts are the server's; what is
//  formatted here is its cents and its timestamps.
//

import SwiftUI

enum MailOffersFormat {
    // MARK: - Words

    static func statusLabel(_ status: String) -> String {
        switch status {
        case "draft": "Draft"
        case "funding_pending": "Awaiting payment"
        case "funded": "Funded"
        case "scheduled": "Scheduled"
        case "dispatching": "Delivering"
        case "active": "Active"
        case "paused": "Paused"
        case "budget_exhausted": "Budget used up"
        case "settling": "Closing"
        case "completed": "Completed"
        case "cancelled": "Cancelled"
        case "disputed": "Disputed"
        default: status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    static func statusVariant(_ status: String) -> StatusChipVariant {
        switch status {
        case "active", "dispatching": .success
        case "funded", "scheduled": .business
        case "funding_pending", "paused", "budget_exhausted": .warning
        case "disputed": .error
        default: .neutral
        }
    }

    static func formatLabel(_ format: String?) -> String {
        switch format {
        case "postcard": "Postcard"
        case "customer_note": "Customer note"
        default: "Coupon"
        }
    }

    // MARK: - Dates

    static func date(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    /// "Tue, Dec 15 · 7:00 AM".
    static func morningText(_ iso: String?) -> String? {
        guard let date = date(iso) else { return nil }
        let day = date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        let time = date.formatted(date: .omitted, time: .shortened)
        return "\(day) \u{00B7} \(time)"
    }

    /// "Sun, Jun 30".
    static func dayText(_ iso: String?) -> String? {
        date(iso)?.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }

    /// "12 min ago".
    static func agoText(_ iso: String?, now: Date = Date()) -> String? {
        guard let date = date(iso) else { return nil }
        let seconds = max(0, Int(now.timeIntervalSince(date)))
        switch seconds {
        case ..<60: return "just now"
        case ..<3600: return "\(seconds / 60) min ago"
        case ..<86400:
            let hours = seconds / 3600
            return "\(hours) \(hours == 1 ? "hour" : "hours") ago"
        default:
            let days = seconds / 86400
            return "\(days) \(days == 1 ? "day" : "days") ago"
        }
    }

    /// `deliver_on`: YYYY-MM-DD in the device's calendar.
    static func dayKey(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    // MARK: - Money and counts

    /// "$100.00" from the server's cents.
    static func dollars(cents: Int) -> String {
        (Decimal(cents) / 100).formatted(.currency(code: "USD").locale(Locale(identifier: "en_US")))
    }

    /// "$8" or "$8.50": a short amount for the ticket preview.
    static func shortDollars(cents: Int) -> String {
        cents % 100 == 0 ? "$\(cents / 100)" : dollars(cents: cents)
    }

    /// What was typed as dollars ("24.50", "$1,200") in cents; nil when it isn't an amount.
    static func cents(fromDollars text: String) -> Int? {
        let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "$", with: "")
            .replacingOccurrences(of: ",", with: "")
        guard !cleaned.isEmpty, let amount = Decimal(string: cleaned, locale: Locale(identifier: "en_US")), amount >= 0 else {
            return nil
        }
        var scaled = amount * 100
        var rounded = Decimal()
        NSDecimalRound(&rounded, &scaled, 0, .plain)
        let value = NSDecimalNumber(decimal: rounded).intValue
        return value <= 100_000_000 ? value : nil
    }

    static func count(_ value: Int) -> String {
        value.formatted(.number.locale(Locale(identifier: "en_US")))
    }

    /// The first two words' initials: "Brass Owl Bakery" → "BO".
    static func monogram(_ name: String) -> String {
        let letters = name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
        return letters.isEmpty ? "?" : letters
    }
}

/// A refused call, as these screens read it.
struct MailOffersFailure: Sendable, Equatable {
    /// A sentence a person can read: the server's where it gave one.
    let message: String
    /// The server's `code` (`CAMPAIGN_INVALID`, `NOTE_LIMIT_REACHED`, ...), when a body survived.
    let code: String?
    let status: Int?
    /// A 404: the campaign is gone, or the switch went off for this account.
    let isNotFound: Bool

    init(_ error: any Error, fallback: String) {
        let apiError = error as? APIError
        switch apiError {
        case .notFound?:
            isNotFound = true
            status = 404
            code = nil
        case let .clientError(clientStatus, body)?:
            isNotFound = clientStatus == 404
            status = clientStatus
            code = APIError.code(in: body)
        default:
            isNotFound = false
            status = nil
            code = nil
        }
        message = apiError?.errorDescription ?? fallback
    }
}

// MARK: - Shared pieces

/// The calm card every Mail & Offers section sits in.
@MainActor
struct MailOffersCard<Content: View>: View {
    var title: String?
    var identifier: String?
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let title {
                Text(title.uppercased())
                    .scaledFont(11, weight: .bold)
                    .tracking(0.6)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
            }
            content()
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier ?? "mailOffers.card")
    }
}

/// A small coloured pill: an offer ("25% OFF"), a saving ("Save 83%").
@MainActor
struct MailOffersPill: View {
    let text: String
    var ink: Color = Theme.Color.warningStrong
    var fill: Color = Theme.Color.warningBg

    var body: some View {
        Text(text)
            .scaledFont(11.5, weight: .bold)
            .foregroundStyle(ink)
            .lineLimit(1)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(fill)
            .clipShape(Capsule())
    }
}

/// An icon beside a line of words.
@MainActor
struct MailOffersNoteLine: View {
    let icon: PantopusIcon
    let text: String
    var color: Color = Theme.Color.appTextSecondary

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 14, color: color)
                .padding(.top, 2)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(13)
                .foregroundStyle(color)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// A chip row that always keeps one answer chosen (a second tap on the chosen chip changes nothing).
@MainActor
struct MailOffersChoice: View {
    let options: [ChipPicker.Option]
    let selection: String
    let identifier: String
    let onSelect: @MainActor (String) -> Void

    var body: some View {
        ChipPicker(
            options: options,
            selection: Binding(
                get: { selection },
                set: { chosen in
                    if let chosen, chosen != selection { onSelect(chosen) }
                }
            ),
            style: .tinted,
            identifier: identifier
        )
    }
}

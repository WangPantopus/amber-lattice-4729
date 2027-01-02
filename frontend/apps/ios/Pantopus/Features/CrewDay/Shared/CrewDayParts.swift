//
//  CrewDayParts.swift
//  Pantopus
//
//  What every Crew Day screen is drawn with. The words, tones and amounts come from the server; nothing here decides
//  them.
//

import SwiftUI

/// The server's tones as the app's colours.
enum CrewDayTone {
    static func ink(_ tone: String) -> Color {
        switch tone {
        case "good": Theme.Color.success
        case "info": Theme.Color.info
        case "warn": Theme.Color.warning
        case "error": Theme.Color.error
        default: Theme.Color.appTextSecondary
        }
    }

    static func fill(_ tone: String) -> Color {
        switch tone {
        case "good": Theme.Color.successBg
        case "info": Theme.Color.infoBg
        case "warn": Theme.Color.warningBg
        case "error": Theme.Color.errorBg
        default: Theme.Color.appSurfaceSunken
        }
    }

    static func icon(_ tone: String) -> PantopusIcon {
        switch tone {
        case "good": .checkCircle
        case "warn", "error": .alertCircle
        default: .info
        }
    }
}

enum CrewDayMoney {
    /// "$176", "$176.50": whole dollars without cents, as the server writes them.
    static func text(_ cents: Int) -> String {
        let amount = Decimal(abs(cents)) / 100
        let digits = abs(cents) % 100 == 0 ? 0 : 2
        let number = amount.formatted(.number.precision(.fractionLength(digits)).locale(Locale(identifier: "en_US")))
        return (cents < 0 ? "\u{2212}$" : "$") + number
    }
}

extension CrewDayRows.Row {
    /// What of a price is neither the crew's nor a fee. None where Pantopus collects no tax.
    static func collectedTax(_ cents: Int) -> [CrewDayRows.Row] {
        cents > 0 ? [.init(label: "Sales tax, collected by Pantopus", value: CrewDayMoney.text(-cents))] : []
    }
}

enum CrewDayErrors {
    static func message(_ error: any Error) -> String {
        if let error = error as? CrewDayNotStarted { return error.words }
        // The refusal's own words say why. What became of the tap says less, and stands in where there are none.
        let became = CrewDayTryDTO.from(error)?.text
        return MoneyErrorBody.message(for: error, fallback: became ?? "Something went wrong. Please try again.")
    }

    static func code(_ error: any Error) -> String? {
        MoneyErrorBody.from(error)?.code
    }

    /// The step the server names as the way on, where a refusal has one.
    static func next(_ error: any Error) -> String? {
        struct Body: Decodable { let next: String? }
        return MoneyErrorBody.rawBody(of: error).flatMap { try? JSONDecoder().decode(Body.self, from: Data($0.utf8)) }?.next
    }

    /// The price that homes still need, where the list was saved without it: its id, or nothing where the server names none.
    static func optionInUse(_ error: any Error) -> String? {
        struct Body: Decodable { @Kept var option_id: String }
        guard code(error) == "OPTION_IN_USE" else { return nil }
        return MoneyErrorBody.rawBody(of: error).flatMap { try? JSONDecoder().decode(Body.self, from: Data($0.utf8)) }?.option_id ?? ""
    }

    /// Whether a refusal lists what somebody else changed.
    static func namesFields(_ error: any Error) -> Bool {
        struct Body: Decodable { let fields: [String] }
        return MoneyErrorBody.rawBody(of: error).flatMap { try? JSONDecoder().decode(Body.self, from: Data($0.utf8)) } != nil
    }

    /// Whether the charge may still happen: the server couldn't say, or its answer never came.
    static func leavesOpen(_ error: any Error) -> Bool {
        // An answer that came and couldn't be read is none either.
        switch error as? APIError {
        case .server, .decoding, .invalidResponse, .retriesExhausted, .clientError(status: 408, _): true
        case let .transport(underlying): ![.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost].contains(underlying.code)
        default: error is CancellationError
        }
    }

    /// Private pages lose their contents on a definitive refusal, even when the next read fails offline.
    static func deniesAccess(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .unauthorized, .forbidden, .notFound, .clientError(status: 410, _): true
        default: false
        }
    }

    static func isGone(_ error: any Error) -> Bool {
        if case .notFound = error as? APIError { return true }
        return false
    }
}

/// A white card with a hairline border and, at most, a heading.
struct CrewDayPanel<Content: View>: View {
    var title: String?
    var identifier: String?
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let title { CrewDayHeading(text: title) }
            content()
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier ?? "")
    }
}

struct CrewDayHeading: View {
    let text: String

    var body: some View {
        Text(text)
            .scaledFont(16, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Words in the body size: strong ones, or the quieter kind.
struct CrewDayWords: View {
    let text: String
    var isQuiet = false

    var body: some View {
        Text(text)
            .scaledFont(14.5)
            .foregroundStyle(isQuiet ? Theme.Color.appTextSecondary : Theme.Color.appTextStrong)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "Extra: Repairs need separate approval." with its first word strong.
struct CrewDayLabelled: View {
    let label: String
    let text: String

    var body: some View {
        (Text("\(label) ").fontWeight(.semibold).foregroundStyle(Theme.Color.appText) + Text(text))
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct CrewDayChip: View {
    let text: String
    var tone = "neutral"

    var body: some View {
        Text(text)
            .scaledFont(12, weight: .semibold)
            .foregroundStyle(CrewDayTone.ink(tone))
            .padding(.horizontal, 10)
            .padding(.vertical, Spacing.s1)
            .background(CrewDayTone.fill(tone), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Where things stand, who acts next and by when.
struct CrewDayStateCard<Content: View>: View {
    let tone: String
    let title: String
    let words: String?
    /// The server's whole line, its verb included.
    var deadline: String?
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the accessibility text sizes the words need the width that the icon would keep free under itself.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s2))
        layout {
            Icon(CrewDayTone.icon(tone), size: 20, color: CrewDayTone.ink(tone))
                .padding(.top, 1)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(title)
                    .scaledFont(17, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let words, !words.isEmpty { CrewDayWords(text: words) }
                if let deadline, !deadline.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Icon(.clock, size: 14, strokeWidth: 2.2, color: Theme.Color.appText)
                            .accessibilityHidden(true)
                        Text(deadline)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("crewDay.state.deadline")
                }
                content()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s4)
        .background(CrewDayTone.fill(tone), in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.state")
    }
}

extension CrewDayStateCard where Content == EmptyView {
    init(tone: String, title: String, words: String?, deadline: String? = nil) {
        self.init(tone: tone, title: title, words: words, deadline: deadline) { EmptyView() }
    }
}

/// A crew as households see it: only the checks Pantopus made, and real reviews.
struct CrewDayCrewLine: View {
    let crew: CrewDayCrewDTO
    var onOpen: (@MainActor () -> Void)?

    var body: some View {
        if let onOpen {
            Button(action: onOpen) {
                HStack(spacing: Spacing.s2) {
                    line
                    Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted).accessibilityHidden(true)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens their page")
            .accessibilityIdentifier("crewDay.crew")
        } else {
            line
        }
    }

    private var line: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            picture
            VStack(alignment: .leading, spacing: 3) {
                Text(crew.name)
                    .scaledFont(15.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                if crew.verified { fact(.shieldCheck, "Business documents checked", Theme.Color.success) }
                if let rating = crew.rating, !rating.isEmpty {
                    fact(.star, "\(average(rating)) from \(rating.count) \(rating.count == 1 ? "review" : "reviews")", Theme.Color.warning)
                } else if !crew.verified {
                    Text("No reviews yet").scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private func average(_ rating: CrewDayCrewDTO.Rating) -> String {
        rating.average.formatted(.number.precision(.fractionLength(1)))
    }

    private func fact(_ icon: PantopusIcon, _ text: String, _ tint: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
            Icon(icon, size: 13, strokeWidth: 2.2, color: tint)
            Text(text)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var picture: some View {
        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(Theme.Color.businessBg)
            .frame(width: 44, height: 44)
            .overlay {
                if let url = crew.avatarUrl.flatMap(URL.init(string:)) {
                    CachedAsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { initial }
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                } else {
                    initial
                }
            }
            .accessibilityHidden(true)
    }

    private var initial: some View {
        Text(crew.name.prefix(1).uppercased())
            .font(.system(size: 18, weight: .bold))
            .foregroundStyle(Theme.Color.business)
    }
}

/// The date and hours of a visit; struck through once it isn't on for them any more.
struct CrewDayWhen: View {
    let text: String
    var isOff = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.calendar, size: 17, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            Text(text)
                .scaledFont(15.5, weight: .medium)
                .strikethrough(isOff)
                .foregroundStyle(isOff ? Theme.Color.appTextSecondary : Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(isOff ? "No longer on for \(text)" : text)
    }
}

struct CrewDayChecks: View {
    let items: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Icon(.check, size: 15, strokeWidth: 2.6, color: Theme.Color.success).accessibilityHidden(true)
                    CrewDayWords(text: item)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// Something said quietly beside its icon: what isn't open yet, or who sees this.
struct CrewDayQuietLine: View {
    let icon: PantopusIcon
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(icon, size: 14, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            CrewDayWords(text: text, isQuiet: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Labels with their values, one under the other at the largest text sizes.
struct CrewDayRows: View {
    struct Row: Hashable {
        let label: String
        let value: String
        var isStrong = false
        /// A smaller line under it: "Includes $14.09 sales tax".
        var under: String?
    }

    let rows: [Row]

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 { Divider().overlay(Theme.Color.appBorderSubtle) }
                CrewDayRow(row: row)
            }
        }
    }
}

/// Side by side, or one under another at the accessibility text sizes, where a word or a price would break in two.
struct CrewDayBeside<Content: View>: View {
    var spacing: CGFloat = Spacing.s2
    var alignment: VerticalAlignment = .firstTextBaseline
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(alignment: alignment, spacing: spacing))
        layout { content() }
    }
}

private struct CrewDayRow: View {
    let row: CrewDayRows.Row
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            CrewDayBeside(spacing: Spacing.s4) {
                Text(row.label)
                    .scaledFont(14, weight: row.isStrong ? .semibold : .regular)
                    .foregroundStyle(row.isStrong ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(minWidth: 96, maxWidth: .infinity, alignment: .leading)
                Text(row.value)
                    .scaledFont(row.isStrong ? 17 : 14, weight: row.isStrong ? .bold : .medium)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
                    .fixedSize(horizontal: false, vertical: true)
                    // Its own words before the label's: "8 AM–2 PM" doesn't break beside a short "Date".
                    .layoutPriority(1)
            }
            if let under = row.under {
                Text(under)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, alignment: typeSize.isAccessibilitySize ? .leading : .trailing)
            }
        }
        .padding(.vertical, 9)
        .accessibilityElement(children: .combine)
    }
}

/// What went wrong, where the person is looking.
struct CrewDayProblemNote: View {
    let text: String?
    /// Nothing went wrong: it is only good to know.
    var isNews = false

    var body: some View {
        if let text, !text.isEmpty {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Icon(isNews ? .info : .alertCircle, size: 16, color: isNews ? Theme.Color.info : Theme.Color.error)
                    .padding(.top, 1)
                    .accessibilityHidden(true)
                Text(text)
                    .scaledFont(14)
                    .foregroundStyle(isNews ? Theme.Color.appText : Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isNews ? Theme.Color.infoBg : Theme.Color.errorBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("crewDay.problem")
            // It comes up away from what VoiceOver is reading: the button that was pressed.
            .onAppear { AccessibilityNotification.Announcement(text).post() }
            .onChange(of: text) { _, now in AccessibilityNotification.Announcement(now).post() }
        }
    }
}

struct CrewDayCreditNotice: View {
    let credit: CrewDayCreditDTO
    var showsBonus = false

    var body: some View {
        if !credit.text.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                CrewDayWords(text: credit.text)
                if let payer = credit.payerName, !payer.isEmpty, !credit.text.contains(payer) {
                    CrewDayWords(text: "Sponsored by \(payer)", isQuiet: true)
                }
                if let note = credit.note, !note.isEmpty, credit.crewCents == nil || showsBonus {
                    CrewDayWords(text: note, isQuiet: true)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("crewDay.credit")
        }
    }
}

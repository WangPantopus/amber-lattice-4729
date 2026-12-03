//
//  ClaimConfirmStep.swift
//  Pantopus
//
//  K4 Proved, then Confirm or fix: every field with where it came from and
//  when, what you do as chips, where you work (an address, or a service area
//  that never shows a home's street), weekly hours, starter services in
//  dollars, and the official lines the page will show. Publish or Save as
//  draft; nothing a source says is saved before that.
//

// swiftlint:disable file_length

import SwiftUI

struct ClaimConfirmStep: View {
    @Bindable var model: BusinessClaimModel
    @State private var newCategory = ""
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    static let saveFailureID = "businessClaim.saveFailure"

    var body: some View {
        banner
        HeadlineBlock("We filled in your page", subtitle: subtitle)
        details
        whatYouDo
        whereYouWork
        hours
        if !model.page.items.isEmpty { starterServices }
        if !model.page.official.isEmpty { shownOnYourPage }
        if let failure = model.saveFailure {
            Text(failure)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.error)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("businessClaim.saveFailure")
                .id(Self.saveFailureID)
        }
    }

    private var subtitle: String {
        if model.candidate?.isPublicRecord == true {
            return "From your state record. Change anything before you publish."
        }
        return "From your business listing and website. Change anything before you publish."
    }

    // MARK: - Verified banner

    @ViewBuilder private var banner: some View {
        let name = model.page.name.isEmpty ? (model.candidate?.name ?? "This business") : model.page.name
        if model.isVerified {
            HStack(alignment: .top, spacing: Spacing.s3) {
                if !dynamicTypeSize.isAccessibilitySize {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.success)
                        .frame(width: 44, height: 44)
                        .overlay { Icon(.shieldCheck, size: 22, color: Theme.Color.appTextInverse) }
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(verifiedTitle)
                        .scaledFont(17, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("The code matched. \(name) is yours.")
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(Spacing.s4)
            .background(Theme.Color.successBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("businessClaim.verifiedBanner")
        } else {
            ClaimNotice(
                tone: .warning,
                text: "\(name) isn't verified yet. Your page can go live, and you can prove it's yours from your "
                    + "dashboard any time."
            )
        }
    }

    private var verifiedTitle: String {
        if model.result?.verificationStatus == "government_verified", let label = model.candidate?.sourceLabel {
            return "Verified with \(label)"
        }
        return "Verified"
    }

    // MARK: - Details

    private var details: some View {
        ClaimSection(title: "Details") {
            ClaimEditableField(
                label: "Business name",
                text: $model.page.name,
                source: model.page.nameSource,
                identifier: "businessClaim.page.name"
            )
            BusinessTypeField(
                selection: model.page.businessType,
                identifier: "businessClaim.page.businessType"
            ) { model.page.businessType = $0 }
            ClaimEditableField(
                label: "Phone",
                text: $model.page.phone,
                source: model.page.phoneSource,
                keyboard: .phonePad,
                contentType: .telephoneNumber,
                identifier: "businessClaim.page.phone"
            )
            ClaimEditableField(
                label: "Email",
                text: $model.page.email,
                source: model.page.emailSource,
                keyboard: .emailAddress,
                contentType: .emailAddress,
                identifier: "businessClaim.page.email"
            )
            ClaimEditableField(
                label: "Website",
                text: $model.page.website,
                source: model.page.websiteSource,
                keyboard: .URL,
                contentType: .URL,
                identifier: "businessClaim.page.website"
            )
            ClaimEditableField(
                label: "About",
                text: $model.page.description,
                source: model.page.descriptionSource,
                axis: .vertical,
                identifier: "businessClaim.page.description"
            )
        }
    }

    // MARK: - What you do

    private var whatYouDo: some View {
        ClaimSection(title: "What you do") {
            ClaimChipFlow(spacing: Spacing.s2) {
                ForEach(model.page.categories) { chip in
                    Button {
                        model.toggleCategory(chip)
                    } label: {
                        HStack(spacing: Spacing.s1) {
                            if chip.isOn { Icon(.check, size: 12, strokeWidth: 3, color: Theme.Color.business) }
                            Text(chip.name)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(chip.isOn ? Theme.Color.businessDark : Theme.Color.appTextStrong)
                        }
                        .padding(.horizontal, Spacing.s3)
                        .frame(minHeight: 36)
                        .background(chip.isOn ? Theme.Color.businessBg : Theme.Color.appSurface)
                        .clipShape(Capsule())
                        .overlay(Capsule().strokeBorder(chip.isOn ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(chip.name)
                    .accessibilityAddTraits(chip.isOn ? [.isButton, .isSelected] : .isButton)
                }
            }
            HStack(spacing: Spacing.s2) {
                PantopusTextField("Add what you do", text: $newCategory, placeholder: "e.g. Gutter cleaning")
                Button("Add") {
                    model.addCategory(newCategory)
                    newCategory = ""
                }
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .frame(minWidth: 44, minHeight: 44)
                .padding(.top, Spacing.s4)
                .disabled(newCategory.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
    }

    // MARK: - Where you work

    private var whereYouWork: some View {
        ClaimSection(title: "Where") {
            Picker("Where customers find you", selection: $model.page.servesAtAddress) {
                Text("Customers come to us").tag(true)
                Text("We go to customers").tag(false)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("businessClaim.page.where")
            if model.page.servesAtAddress {
                PantopusTextField(
                    "Street address",
                    text: $model.page.street,
                    placeholder: "123 Main St",
                    contentType: .streetAddressLine1,
                    identifier: "businessClaim.page.street"
                )
                PantopusTextField("City", text: $model.page.city, contentType: .addressCity)
                HStack(spacing: Spacing.s3) {
                    PantopusTextField("State", text: $model.page.state, contentType: .addressState)
                    PantopusTextField("ZIP", text: $model.page.zip, keyboardType: .numberPad, contentType: .postalCode)
                }
                if model.page.homeLike {
                    ClaimNotice(
                        tone: .warning,
                        text: "This record is at a home. Customers will see this street on your page and the map."
                    )
                }
            } else {
                PantopusTextField("City", text: $model.page.city, contentType: .addressCity)
                PantopusTextField("State", text: $model.page.state, contentType: .addressState)
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.lock, size: 14, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
                    Text(model.page.homeLike
                        ? "Home-based. Your street is never shown."
                        : "Your page shows your city, not a street.")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
            if let source = model.page.locationSource {
                ClaimSourceFooter(icon: .shield, text: "Filled in from \(source.line)")
            }
        }
    }

    // MARK: - Hours

    /// Hours belong to a location: the editor shows once the page has one or the owner gives a street.
    private var hoursCanSave: Bool {
        model.page.hasLocation || (model.page.servesAtAddress && model.page.street.trimmingCharacters(in: .whitespaces).count >= 3)
    }

    @ViewBuilder private var hours: some View {
        if hoursCanSave {
            hoursEditor
        } else {
            ClaimSection(title: "Hours") {
                Text("Your hours show on your page once it has an address customers come to. You can add both from "
                    + "your dashboard.")
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var hoursEditor: some View {
        ClaimSection(title: "Hours") {
            if let source = model.page.hoursSource {
                ClaimSourceFooter(icon: .clock, text: source.line)
            } else if !model.page.hoursFound {
                Text("No public record has your hours. Set them here and your page shows them.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(spacing: Spacing.s0) {
                ForEach(model.page.hours) { day in
                    ClaimHoursRow(day: day) {
                        model.toggleDayClosed(day.dayOfWeek)
                    } onTimes: { open, close in
                        model.setHours(dayOfWeek: day.dayOfWeek, open: open, close: close)
                    }
                    if day.dayOfWeek < 6 { Divider() }
                }
            }
        }
    }

    // MARK: - Starter services

    private var starterServices: some View {
        ClaimSection(title: "Starter services") {
            ClaimSourceFooter(icon: .sparkles, text: "Suggested from your website — review before saving")
            ForEach($model.page.items) { $item in
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Toggle("", isOn: $item.isIncluded)
                        .labelsHidden()
                        .tint(Theme.Color.business)
                        .accessibilityLabel("Keep \(item.name)")
                    VStack(spacing: Spacing.s2) {
                        PantopusTextField("Service", text: $item.name)
                        PantopusTextField(
                            "Price",
                            text: $item.price,
                            placeholder: "Leave empty to ask",
                            state: CatalogPrice.error(item.price, label: "price").map { .error($0) } ?? .default,
                            keyboardType: .decimalPad,
                            leadingText: "$"
                        )
                    }
                    .opacity(item.isIncluded ? 1 : 0.5)
                    .disabled(!item.isIncluded)
                }
            }
        }
    }

    // MARK: - Shown on your page

    private var shownOnYourPage: some View {
        ClaimSection(title: "Shown on your page") {
            BusinessTrustLinesList(lines: model.page.official)
        }
    }
}

/// A titled card section.
struct ClaimSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title, style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                content()
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
        }
    }
}

/// A prefilled field: the value to change, and under it where it came from and when.
private struct ClaimEditableField: View {
    let label: String
    @Binding var text: String
    let source: ClaimSourceTag?
    var keyboard: UIKeyboardType = .default
    var contentType: UITextContentType?
    var axis: Axis = .horizontal
    var identifier: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PantopusTextField(
                label,
                text: $text,
                keyboardType: keyboard,
                contentType: contentType,
                identifier: identifier,
                axis: axis
            )
            .textInputAutocapitalization(keyboard == .default ? .sentences : .never)
            if let source {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                    Icon(source.isSuggestion ? .sparkles : .shield, size: 11, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(source.line)
                        .scaledFont(12)
                        .foregroundStyle(source.isSuggestion ? Theme.Color.businessDark : Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(label) source: \(source.line)")
            }
        }
    }
}

/// One weekday: open or closed, and its times; at the accessibility text sizes the times go under the day.
private struct ClaimHoursRow: View {
    let day: BusinessHoursDay
    let onToggle: () -> Void
    let onTimes: (String, String) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(spacing: Spacing.s3) {
                    dayToggle
                    Spacer(minLength: Spacing.s1)
                    if day.isClosed { closedLabel }
                }
                if !day.isClosed {
                    HStack(spacing: Spacing.s2) { times }
                }
            }
            .padding(.vertical, Spacing.s2)
        } else {
            HStack(spacing: Spacing.s3) {
                dayToggle
                Spacer(minLength: Spacing.s1)
                if day.isClosed { closedLabel } else { times }
            }
            .padding(.vertical, Spacing.s2)
        }
    }

    private var dayToggle: some View {
        HStack(spacing: Spacing.s3) {
            Toggle("", isOn: Binding(get: { !day.isClosed }, set: { _ in onToggle() }))
                .labelsHidden()
                .tint(Theme.Color.business)
                .accessibilityLabel("\(Self.dayName(day.dayOfWeek)) open")
            Text(day.shortLabel)
                .scaledFont(16)
                .frame(minWidth: 40, alignment: .leading)
                .accessibilityHidden(true)
        }
    }

    private var closedLabel: some View {
        Text("Closed").italic().scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary)
    }

    @ViewBuilder private var times: some View {
        DatePicker("Opens", selection: time(day.openTime) { onTimes($0, day.closeTime) }, displayedComponents: .hourAndMinute)
            .labelsHidden()
            .accessibilityLabel("\(Self.dayName(day.dayOfWeek)) opens")
        Text("–").accessibilityHidden(true)
        DatePicker("Closes", selection: time(day.closeTime) { onTimes(day.openTime, $0) }, displayedComponents: .hourAndMinute)
            .labelsHidden()
            .accessibilityLabel("\(Self.dayName(day.dayOfWeek)) closes")
    }

    private func time(_ value: String, other: @escaping (String) -> Void) -> Binding<Date> {
        Binding(
            get: { Self.date(from: value) },
            set: { other(Self.hhmm(from: $0)) }
        )
    }

    private static func date(from hhmm: String) -> Date {
        let parts = hhmm.split(separator: ":").compactMap { Int($0) }
        var components = DateComponents()
        components.hour = parts.first ?? 9
        components.minute = parts.count > 1 ? parts[1] : 0
        return Calendar.current.date(from: components) ?? Date()
    }

    private static func hhmm(from date: Date) -> String {
        let components = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", components.hour ?? 0, components.minute ?? 0)
    }

    static func dayName(_ day: Int) -> String {
        ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][max(0, min(6, day))]
    }
}

/// Licence, bond and insurance lines with the state's date (P1, and K4's "Shown on your page").
struct BusinessTrustLinesList: View {
    let lines: [BusinessTrustLine]
    var source: String?
    var checkedOn: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(Array(lines.enumerated()), id: \.element.id) { index, line in
                if index > 0 { Divider() }
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(icon(line), size: 20, color: color(line))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(line.text)
                            .scaledFont(16, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        if let detail = line.detail?.claimTrimmed {
                            Text(detail)
                                .scaledFont(16)
                                .foregroundStyle(line.state == "good" ? Theme.Color.appTextSecondary : color(line))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, Spacing.s3)
                .accessibilityElement(children: .combine)
                .accessibilityLabel(a11y(line))
            }
            if let footer {
                Divider()
                ClaimSourceFooter(icon: .shield, text: footer)
                    .padding(.top, Spacing.s3)
            }
        }
        .accessibilityIdentifier("businessTrustLines")
    }

    private var footer: String? {
        let label = source ?? lines.first?.sourceLabel
        let checked = checkedOn ?? lines.first?.checkedOn
        guard let label else { return nil }
        guard let date = ClaimDates.date(checked) else { return label }
        return "\(label) · checked \(date.formatted(.dateTime.month(.abbreviated).day().year().locale(Locale(identifier: "en_US"))))"
    }

    private func icon(_ line: BusinessTrustLine) -> PantopusIcon {
        switch line.state {
        case "warn": .clock
        case "bad": .alertCircle
        default: .checkCircle
        }
    }

    private func color(_ line: BusinessTrustLine) -> Color {
        switch line.state {
        case "warn": Theme.Color.warning
        case "bad": Theme.Color.error
        default: Theme.Color.success
        }
    }

    private func a11y(_ line: BusinessTrustLine) -> String {
        let state = switch line.state {
        case "warn": "Ends soon"
        case "bad": "Problem"
        default: "Good"
        }
        return [state, line.text, line.detail].compactMap { $0?.claimTrimmed }.joined(separator: ". ")
    }
}

/// Chips that wrap onto as many lines as they need. Each chip keeps its own width (capped at the row's), measured
/// unproposed, so the height reported and the rows placed always agree.
struct ClaimChipFlow: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? 0
        let rows = rows(for: subviews, width: width)
        let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var y = bounds.minY
        for row in rows(for: subviews, width: bounds.width) {
            var x = bounds.minX
            for (index, size) in row.items {
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var items: [(Int, CGSize)] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func rows(for subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = []
        var current = Row()
        for index in subviews.indices {
            var size = subviews[index].sizeThatFits(.unspecified)
            if width > 0 { size.width = min(size.width, width) }
            let needed = current.items.isEmpty ? size.width : current.width + spacing + size.width
            if !current.items.isEmpty, needed > width {
                rows.append(current)
                current = Row()
            }
            current.width = current.items.isEmpty ? size.width : current.width + spacing + size.width
            current.height = max(current.height, size.height)
            current.items.append((index, size))
        }
        if !current.items.isEmpty { rows.append(current) }
        return rows
    }
}

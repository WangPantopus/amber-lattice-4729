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
        ClaimHoursSection(model: model)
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
        if model.candidate?.isFromWebsite == true {
            return "From your website. Change anything before you publish."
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
                extras: extras(.name),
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
                extras: extras(.phone),
                keyboard: .phonePad,
                contentType: .telephoneNumber,
                identifier: "businessClaim.page.phone"
            )
            ClaimEditableField(
                label: "Email",
                text: $model.page.email,
                source: model.page.emailSource,
                extras: extras(.email),
                keyboard: .emailAddress,
                contentType: .emailAddress,
                identifier: "businessClaim.page.email"
            )
            ClaimEditableField(
                label: "Website",
                text: $model.page.website,
                source: model.page.websiteSource,
                extras: extras(.website),
                keyboard: .URL,
                contentType: .URL,
                identifier: "businessClaim.page.website"
            )
            ClaimEditableField(
                label: "About",
                text: $model.page.description,
                source: model.page.descriptionSource,
                extras: extras(.description),
                axis: .vertical,
                identifier: "businessClaim.page.description"
            )
        }
    }

    /// What else the sources say for a field, and whether the owner hid it in the business file.
    private func extras(_ field: ClaimTextField) -> ClaimFieldExtras {
        ClaimFieldExtras(
            field: field,
            options: model.page.otherOptions(field),
            hidden: model.page.hiddenFields.contains(field) && model.page.text(field).isEmpty
        ) { option in
            model.useOption(option, for: field)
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
                                .foregroundStyle(chip.isOn ? Theme.Color.businessInk : Theme.Color.appTextStrong)
                        }
                        .padding(.horizontal, Spacing.s3)
                        .frame(minHeight: 36)
                        .background(chip.isOn ? Theme.Color.businessBg : Theme.Color.appSurface)
                        .clipShape(Capsule())
                        .overlay(Capsule().strokeBorder(chip.isOn ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1))
                        .pointerLift(cornerRadius: Radii.pill)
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
        // The public page gets these lines only once a proof links the record: skipped, they wait for it.
        ClaimSection(title: model.isVerified ? "Shown on your page" : "Shown once you prove it's yours") {
            BusinessTrustLinesList(lines: model.page.official)
        }
    }
}

/// Weekly hours on Confirm or fix, one row per opening; a note says when they had to be combined to fit.
private struct ClaimHoursSection: View {
    @Bindable var model: BusinessClaimModel

    var body: some View {
        if model.page.hoursCanSave {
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
                Text("We didn\u{2019}t find your hours. Set them here and your page shows them.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(spacing: Spacing.s0) {
                ForEach(0..<7, id: \.self) { day in
                    ClaimHoursDayRow(
                        dayOfWeek: day,
                        openings: model.page.hours.filter { $0.dayOfWeek == day },
                        onToggle: { model.toggleDayClosed(day) },
                        onTimes: { id, open, close in model.setHours(id, open: open, close: close) },
                        onAdd: { model.addOpening(day) },
                        onRemove: { model.removeOpening($0) }
                    )
                    if day < 6 { Divider() }
                }
            }
            if model.page.hoursFound {
                let saved = ClaimHours.save(model.page.hours)
                if saved.folded {
                    ClaimNotice(tone: .info, icon: .clock, text: foldedNote)
                        .accessibilityIdentifier("businessClaim.hours.folded")
                } else if saved.closedLeftOut {
                    Text("Closed days are left unset so the open times fit in a week's seven rows.")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("businessClaim.hours.closedLeftOut")
                }
            }
        }
    }

    /// Said before Publish when split days don't fit the week's seven rows: nothing is dropped without saying so.
    private var foldedNote: String {
        let lead = model.page.hoursSource?.label == "Your website"
            ? "Your website lists more than one opening on some days."
            : "Some days have more than one opening."
        return "\(lead) Pantopus keeps up to 7 a week, so each of those days is saved as one span with both times "
            + "in its note; adjust them in Locations & Hours."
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

/// The other sources' values for a field (offered as "Use …") and whether the owner hid it in the business file.
private struct ClaimFieldExtras {
    let field: ClaimTextField
    let options: [ClaimFieldOption]
    let hidden: Bool
    let onUse: (ClaimFieldOption) -> Void
}

/// A prefilled field: the value to change, under it where it came from and when, and what other sources say.
private struct ClaimEditableField: View {
    let label: String
    @Binding var text: String
    let source: ClaimSourceTag?
    var extras: ClaimFieldExtras?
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
            if extras?.hidden == true {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                    Icon(.eyeOff, size: 11, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text("You hid this in your business file")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            } else if let source {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                    Icon(source.isSuggestion ? .sparkles : .shield, size: 11, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(source.line)
                        .scaledFont(12)
                        .foregroundStyle(source.isSuggestion ? Theme.Color.businessInk : Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(label) source: \(source.line)")
            }
            if let extras {
                ForEach(extras.options) { option in
                    Button {
                        extras.onUse(option)
                    } label: {
                        Text(useTitle(option))
                            .scaledFont(13, weight: .semibold)
                            .foregroundStyle(Theme.Color.businessInk)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                            .contentShape(Rectangle())
                            .pointerRowHover(outset: Spacing.s2)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(useTitle(option))
                    .accessibilityIdentifier("businessClaim.page.use.\(extras.field.rawValue)")
                }
            }
        }
    }

    /// "Use “(360) 555-0142” (Business listing)", or for long text "Use the Your website version".
    private func useTitle(_ option: ClaimFieldOption) -> String {
        if axis == .vertical { return "Use the \(option.tag.label) version" }
        let shown = option.value.count > 40 ? String(option.value.prefix(39)) + "…" : option.value
        return "Use “\(shown)” (\(option.tag.label))"
    }
}

/// One weekday: open or closed, and each opening's times (a day can have two, lunch and dinner). The first opening
/// sits beside the day; a second goes under it, with a way to remove it. At the accessibility text sizes every
/// opening goes under the day.
private struct ClaimHoursDayRow: View {
    let dayOfWeek: Int
    let openings: [ClaimHoursRange]
    let onToggle: () -> Void
    let onTimes: (UUID, String, String) -> Void
    let onAdd: () -> Void
    let onRemove: (UUID) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var isClosed: Bool {
        openings.isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s3) {
                dayToggle
                Spacer(minLength: Spacing.s1)
                if isClosed {
                    closedLabel
                } else if !dynamicTypeSize.isAccessibilitySize, let first = openings.first {
                    times(first, index: 0)
                }
            }
            ForEach(Array(openings.enumerated()), id: \.element.id) { index, opening in
                if dynamicTypeSize.isAccessibilitySize {
                    // Big text: each time on its own line, so nothing runs off the screen.
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        picker(opening, opens: true, index: index)
                        picker(opening, opens: false, index: index)
                        if index > 0 { removeButton(opening) }
                    }
                } else if index > 0 {
                    HStack(spacing: Spacing.s2) {
                        Spacer(minLength: 0)
                        times(opening, index: index)
                        removeButton(opening)
                    }
                }
            }
            if !isClosed, openings.count < ClaimHours.maxRangesADay {
                Button(action: onAdd) {
                    Text("Add a second time")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.businessInk)
                        .frame(maxWidth: .infinity, minHeight: 32, alignment: dynamicTypeSize.isAccessibilitySize ? .leading : .trailing)
                        .contentShape(Rectangle())
                        .pointerRowHover(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Add a second time on \(Self.dayName(dayOfWeek))")
                .accessibilityIdentifier("businessClaim.hours.add.\(dayOfWeek)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, Spacing.s2)
    }

    private var dayToggle: some View {
        HStack(spacing: Spacing.s3) {
            Toggle("", isOn: Binding(get: { !isClosed }, set: { _ in onToggle() }))
                .labelsHidden()
                .tint(Theme.Color.business)
                .accessibilityLabel("\(Self.dayName(dayOfWeek)) open")
            Text(BusinessHoursDay.shortLabels[max(0, min(6, dayOfWeek))])
                .scaledFont(16)
                .frame(minWidth: 40, alignment: .leading)
                .accessibilityHidden(true)
        }
    }

    private var closedLabel: some View {
        Text("Closed").italic().scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary)
    }

    @ViewBuilder
    private func times(_ opening: ClaimHoursRange, index: Int) -> some View {
        picker(opening, opens: true, index: index)
        Text("–").fixedSize().layoutPriority(1).accessibilityHidden(true)
        picker(opening, opens: false, index: index)
    }

    private func picker(_ opening: ClaimHoursRange, opens: Bool, index: Int) -> some View {
        let which = index > 0 ? " (second time)" : ""
        let selection = opens
            ? time(opening.openTime) { onTimes(opening.id, $0, opening.closeTime) }
            : time(opening.closeTime) { onTimes(opening.id, opening.openTime, $0) }
        return DatePicker(opens ? "Opens" : "Closes", selection: selection, displayedComponents: .hourAndMinute)
            .labelsHidden()
            .accessibilityLabel("\(Self.dayName(dayOfWeek)) \(opens ? "opens" : "closes")\(which)")
    }

    private func removeButton(_ opening: ClaimHoursRange) -> some View {
        Button {
            onRemove(opening.id)
        } label: {
            if dynamicTypeSize.isAccessibilitySize {
                Text("Remove")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            } else {
                Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove \(Self.dayName(dayOfWeek))'s second opening")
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
                    Icon(BusinessTrustTone.icon(line.state), size: 20, color: BusinessTrustTone.color(line.state))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(line.text)
                                .scaledFont(16, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .fixedSize(horizontal: false, vertical: true)
                            if let detail = line.detail?.claimTrimmed {
                                Text(detail)
                                    .scaledFont(16)
                                    .foregroundStyle(
                                        line.state == "good" ? Theme.Color.appTextSecondary : BusinessTrustTone.color(line.state)
                                    )
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel(a11y(line))
                        // The business's own answer, most often under bad or ending news.
                        if let response = line.response {
                            BusinessOwnerAnswer(prefix: "The business says", response: response)
                                .accessibilityIdentifier("businessTrustLines.answer")
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, Spacing.s3)
                .accessibilityElement(children: .contain)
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
        guard let date = ClaimDates.checked(checked) else { return label }
        return "\(label) · checked \(date.formatted(.dateTime.month(.abbreviated).day().year().locale(Locale(identifier: "en_US"))))"
    }

    private func a11y(_ line: BusinessTrustLine) -> String {
        [BusinessTrustTone.spoken(line.state), line.text, line.detail].compactMap { $0?.claimTrimmed }.joined(separator: ". ")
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

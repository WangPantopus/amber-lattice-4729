//
//  BusinessFileView.swift
//  Pantopus
//
//  F1 "Your business file": "Here is what the public record says about you".
//  Licence, bond and insurance in one card (Confirm only); every other line
//  in its own card with its source, date and state (Found, Confirmed, Fixed
//  by you, None found, Hidden) and Confirm, Fix, Hide or Show it again.
//  Reached from the owner dashboard and from the F2 notice.
//

// swiftlint:disable file_length

import SwiftUI

public struct BusinessFileView: View {
    @State private var viewModel: BusinessFileViewModel
    @State private var fixing: BusinessFileLine?
    @State private var answering: BusinessFileLine?
    @State private var answerError: String?
    private let onEditPage: (@MainActor () -> Void)?

    public init(businessId: String, onEditPage: (@MainActor () -> Void)? = nil) {
        _viewModel = State(initialValue: BusinessFileViewModel(businessId: businessId))
        self.onEditPage = onEditPage
    }

    public var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(Theme.Color.appBg)
            .navigationTitle("Business file")
            .navigationBarTitleDisplayMode(.inline)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("businessFile.screen")
            .task { await viewModel.load() }
            .refreshable { [weak viewModel] in await viewModel?.refresh() }
            .sheet(item: $fixing) { line in
                BusinessFileFixSheet(line: line) { value in
                    fixing = nil
                    Task { await viewModel.fix(line, value: value) }
                } onCancel: {
                    fixing = nil
                }
                .presentationDetentsFittingContentOnIPad([.medium, .large])
            }
            .sheet(item: $answering) { line in
                BusinessFileAnswerSheet(
                    line: line,
                    isSaving: viewModel.workingKey == line.key,
                    error: answerError
                ) { text in
                    // The sheet stays open until the answer is saved, so a refused save keeps what was written.
                    answerError = nil
                    Task {
                        if await viewModel.respond(line, text: text) {
                            answering = nil
                        } else {
                            answerError = viewModel.toast ?? "That didn't save. Try again."
                            viewModel.toast = nil
                        }
                    }
                } onCancel: {
                    answering = nil
                    answerError = nil
                }
                .presentationDetentsFittingContentOnIPad([.medium, .large])
            }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    ToastView(message: ToastMessage(text: toast, kind: .neutral))
                        .allowsHitTesting(false)
                        .padding(.bottom, Spacing.s8)
                        .dismissToast(after: toast, minimum: 2) { viewModel.toast = nil }
                }
            }
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(height: 64, cornerRadius: Radii.lg)
                WideColumns {
                    Shimmer(height: 220, cornerRadius: Radii.xl)
                        .placeColumn(.leading, order: 0)
                    ForEach(1..<3, id: \.self) { index in
                        Shimmer(height: 160, cornerRadius: Radii.xl)
                            .padding(.top, Spacing.s3)
                            .placeColumn(.trailing, order: index, trimsTop: Spacing.s3)
                    }
                }
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
            .wideColumnsScreen()
            .accessibilityLabel("Loading your business file")
        case .empty:
            EmptyState(
                icon: .fileSearch,
                headline: "Nothing on file yet",
                subcopy: "When a public record or business listing is linked to your business, what it says shows here.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessFile.empty")
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your business file",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessFile.error")
        case let .loaded(file):
            loaded(file)
        }
    }

    private func loaded(_ file: BusinessFileResponse) -> some View {
        let official = BusinessFileViewModel.official(file.lines)
        let others = BusinessFileViewModel.others(file.lines)
        let left = BusinessFileViewModel.needingLook(file.lines)
        return ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                HeadlineBlock(
                    "Here is what the public record says about you",
                    subtitle: "Confirm what's right, fix what's wrong, hide what you don't want on your page."
                        + (left > 0 ? " \(left) of \(file.lines.count) lines still need a look." : "")
                )
                // On a big screen wide enough for two columns: what the state says on the left with the first two lines
                // beside it, then the rest of the lines in turn, so the columns end near each other. Elsewhere one
                // column, in this order.
                WideColumns {
                    if !official.isEmpty {
                        BusinessFileOfficialCard(
                            lines: official,
                            isWorking: viewModel.workingKey != nil,
                            onConfirm: { Task { await viewModel.confirmOfficial(official) } },
                            onAnswer: { answering = $0 },
                            onRemoveAnswer: { line in Task { await viewModel.removeAnswer(line) } }
                        )
                        .placeColumn(.leading, order: 0)
                    }
                    let website = others.first { $0.key == "website" && $0.status != "hidden" }?.value?.claimTrimmed
                    if let website {
                        let gap = official.isEmpty ? Spacing.s0 : Spacing.s4
                        BusinessFileWebsiteCard(
                            website: website,
                            check: viewModel.website,
                            work: viewModel.websiteWork,
                            onCheck: { Task { await viewModel.checkWebsite() } },
                            onTake: { changes in Task { await viewModel.take(changes) } }
                        )
                        .padding(.top, gap)
                        .placeColumn(.leading, order: 1, trimsTop: gap)
                    }
                    // What stands at the top of the left column before the lines.
                    let isBelow = !official.isEmpty || website != nil
                    ForEach(Array(others.enumerated()), id: \.element.id) { index, line in
                        // The gap under the card above it; the first card of all has the page's own.
                        let gap = !isBelow && index == 0 ? Spacing.s0 : Spacing.s4
                        let onLeft = index.isMultiple(of: 2) && (!isBelow || index >= 2)
                        card(for: line)
                            .padding(.top, gap)
                            .placeColumn(onLeft ? .leading : .trailing, order: 2 + index, trimsTop: gap)
                    }
                    howFixingWorks
                        .padding(.top, Spacing.s4)
                        .placeColumn(.leading, order: 2 + others.count, trimsTop: Spacing.s4)
                }
            }
            .padding(.top, Spacing.s4)
            .padding(.bottom, Spacing.s4 + Spacing.s8)
            .wideColumnsMargins()
        }
        .wideColumnsScreen()
        .disabled(viewModel.workingKey != nil)
        .accessibilityIdentifier("businessFile.loaded")
    }

    private func card(for line: BusinessFileLine) -> some View {
        BusinessFileLineCard(
            line: line,
            isWorking: viewModel.workingKey == line.key,
            canAddInEditor: onEditPage != nil && BusinessFileViewModel.isAddedInEditor(line),
            onConfirm: { Task { await viewModel.confirm(line) } },
            onFix: {
                if BusinessFileViewModel.isAddedInEditor(line), let onEditPage {
                    onEditPage()
                } else {
                    fixing = line
                }
            },
            onHide: { Task { await viewModel.hide(line) } },
            onUnhide: { Task { await viewModel.unhide(line) } }
        )
    }

    private var howFixingWorks: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.info, size: 16, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            Text("Fixing a line changes what your page says, and it's shown as your answer. It doesn't change "
                + "the state's record. Licence, bond and insurance lines always show what the state says; you "
                + "can add your own answer under one.")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Licence, bond and insurance

private struct BusinessFileOfficialCard: View {
    let lines: [BusinessFileLine]
    let isWorking: Bool
    let onConfirm: () -> Void
    let onAnswer: (BusinessFileLine) -> Void
    let onRemoveAnswer: (BusinessFileLine) -> Void

    private var allConfirmed: Bool {
        lines.allSatisfy { $0.status == "confirmed" }
    }

    var body: some View {
        BusinessFileCard {
            HStack(alignment: .firstTextBaseline) {
                Text("Licence, bond and insurance", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s2)
                BusinessFileStatusPill(status: allConfirmed ? "confirmed" : "found")
            }
            ForEach(Array(lines.enumerated()), id: \.element.id) { index, line in
                if index > 0 { Divider() }
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(BusinessTrustTone.icon(line.state), size: 18, color: BusinessTrustTone.color(line.state))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(line.label)
                                .scaledFont(12)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                            Text(line.value ?? line.sourceValue ?? "—")
                                .scaledFont(17, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel(
                            "\(BusinessTrustTone.spoken(line.state)). \(line.label): \(line.value ?? line.sourceValue ?? "")"
                        )
                        if let response = line.response {
                            BusinessOwnerAnswer(prefix: "Your answer", response: response)
                                .accessibilityIdentifier("businessFile.\(line.key).answer")
                        }
                        if line.canRespond { answerButtons(line) }
                    }
                    Spacer(minLength: 0)
                }
            }
            if allConfirmed, let day = ClaimDates.dayOf(lines.compactMap(\.at).max()) {
                Text("You confirmed these on \(day).")
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Divider()
            BusinessFileSourceLine(line: lines[0], suffix: nil)
            if !allConfirmed {
                BusinessFileButton(title: "Confirm", style: .primary, isWorking: isWorking, action: onConfirm)
                    .accessibilityIdentifier("businessFile.official.confirm")
            }
        }
        .accessibilityIdentifier("businessFile.official")
    }

    /// "Add an answer" (or "Answer this line" on bad news), "Change your answer", "Remove it".
    private func answerButtons(_ line: BusinessFileLine) -> some View {
        let title = line.response != nil ? "Change your answer" : line.state == "good" ? "Add an answer" : "Answer this line"
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s4) { answerLinks(line, title: title) }
            VStack(alignment: .leading, spacing: 0) { answerLinks(line, title: title) }
        }
        .disabled(isWorking)
    }

    @ViewBuilder
    private func answerLinks(_ line: BusinessFileLine, title: String) -> some View {
        Button { onAnswer(line) } label: {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.businessDark)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessFile.\(line.key).respond")
        if line.response != nil {
            Button { onRemoveAnswer(line) } label: {
                Text("Remove it")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove your answer")
            .accessibilityIdentifier("businessFile.\(line.key).unrespond")
        }
    }
}

/// "Your answer, Dec 2: …" in the file, "The business says, Dec 2: …" on the public page: the owner's words under an
/// official line, with the day they wrote them.
struct BusinessOwnerAnswer: View {
    let prefix: String
    let response: BusinessOwnerResponse

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Rectangle()
                .fill(Theme.Color.appBorder)
                .frame(width: 2)
                .accessibilityHidden(true)
            Text(attributed)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }

    private var lead: String {
        ClaimDates.dayOf(response.at).map { "\(prefix), \($0):" } ?? "\(prefix):"
    }

    private var attributed: AttributedString {
        var head = AttributedString(lead)
        head.font = .body.weight(.semibold)
        head.foregroundColor = Theme.Color.appTextStrong
        return head + AttributedString(" \(response.text)")
    }
}

/// Good, ends soon or bad: the icon, colour and spoken word of an official line, on P1, K4 and F1 alike.
enum BusinessTrustTone {
    static func icon(_ state: String?) -> PantopusIcon {
        switch state {
        case "warn": .clock
        case "bad": .alertCircle
        default: .checkCircle
        }
    }

    static func color(_ state: String?) -> Color {
        switch state {
        case "warn": Theme.Color.warning
        case "bad": Theme.Color.error
        default: Theme.Color.success
        }
    }

    static func spoken(_ state: String?) -> String {
        switch state {
        case "warn": "Ends soon"
        case "bad": "Problem"
        default: "Good"
        }
    }
}

// MARK: - From your website

/// The business's own website, read when the owner asks: what it says differently, taken a line at a time or all at once.
private struct BusinessFileWebsiteCard: View {
    let website: String
    let check: BusinessWebsiteCheck?
    /// `read`, `all` or the key of the line being saved.
    let work: String?
    let onCheck: () -> Void
    let onTake: ([BusinessWebsiteChange]) -> Void

    private var changes: [BusinessWebsiteChange] {
        check?.changes ?? []
    }

    private var domain: String {
        website.replacingOccurrences(of: "^https?://(www\\.)?|/$", with: "", options: [.regularExpression, .caseInsensitive])
    }

    var body: some View {
        BusinessFileCard {
            Text("From your website", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            note(.globe, "See if \(domain) has a newer phone, email or hours, and use them here.")
            ForEach(changes) { change in
                Divider()
                line(change)
            }
            if let message = check?.message {
                note(.info, message)
                    .accessibilityIdentifier("businessFile.website.message")
            }
            if changes.count > 1 {
                BusinessFileButton(title: "Use all \(changes.count)", style: .primary, isWorking: work == "all") {
                    onTake(changes)
                }
                .accessibilityIdentifier("businessFile.website.useAll")
            }
            BusinessFileButton(
                title: check == nil ? "Check your website" : "Check again",
                style: .outline,
                isWorking: work == "read",
                action: onCheck
            )
            .accessibilityIdentifier("businessFile.website.check")
        }
        .disabled(work != nil)
        .accessibilityIdentifier("businessFile.website")
    }

    private func note(_ icon: PantopusIcon, _ text: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            Text(text)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private func line(_ change: BusinessWebsiteChange) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                Text(change.label)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(change.found)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(change.now.map { "Your page says \($0)" } ?? "Your page has none")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            BusinessFileButton(title: "Use this", style: .outline, isWorking: work == change.key) { onTake([change]) }
                .accessibilityIdentifier("businessFile.website.\(change.key).use")
        }
    }
}

// MARK: - One line

private struct BusinessFileLineCard: View {
    let line: BusinessFileLine
    let isWorking: Bool
    /// Categories, address and hours are added in the page editor, which the Add button opens.
    let canAddInEditor: Bool
    let onConfirm: () -> Void
    let onFix: () -> Void
    let onHide: () -> Void
    let onUnhide: () -> Void

    var body: some View {
        BusinessFileCard {
            HStack(alignment: .firstTextBaseline) {
                Text(line.label, style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s2)
                BusinessFileStatusPill(status: line.status)
            }
            valueBlock
            if line.status != "missing" {
                Divider()
                BusinessFileSourceLine(line: line, suffix: line.status == "fixed" ? "your page shows your answer" : nil)
            }
            actions
        }
        .accessibilityIdentifier("businessFile.line.\(line.key)")
    }

    @ViewBuilder private var valueBlock: some View {
        switch line.status {
        case "missing":
            Text("No public record has your \(line.label.lowercased())")
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Text(line.key == "hours" ? "Add them and your page shows them." : "Add it and your page shows it.")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
        case "hidden":
            if let shown = (line.value ?? line.ownerValue ?? line.sourceValue)?.claimTrimmed {
                Text(shown)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Text("Not on your page. Only your team sees it here.")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
        case "fixed":
            Text(line.ownerValue ?? line.value ?? "—")
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let said = line.sourceValue?.claimTrimmed {
                let day = ClaimDates.dayOf(line.at).map { " on \($0)" } ?? ""
                Text("You changed this\(day). The \(sourceNoun) said \(said).")
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        default:
            Text(line.value ?? "—")
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var sourceNoun: String {
        line.official ? "record" : "listing"
    }

    @ViewBuilder private var actions: some View {
        switch line.status {
        case "hidden":
            BusinessFileButton(title: "Show it again", style: .outline, isWorking: isWorking, action: onUnhide)
                .accessibilityIdentifier("businessFile.\(line.key).unhide")
        case "missing":
            if line.canFix || canAddInEditor {
                BusinessFileButton(
                    title: "Add your \(line.label.lowercased())",
                    style: .primary,
                    isWorking: isWorking,
                    action: onFix
                )
                .accessibilityIdentifier("businessFile.\(line.key).add")
            }
        default:
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { buttons }
                VStack(spacing: Spacing.s2) { buttons }
            }
        }
    }

    @ViewBuilder private var buttons: some View {
        if line.status == "found" {
            BusinessFileButton(title: "Confirm", style: .primary, isWorking: isWorking, action: onConfirm)
                .accessibilityIdentifier("businessFile.\(line.key).confirm")
        }
        if line.canFix {
            BusinessFileButton(
                title: line.status == "fixed" ? "Fix again" : "Fix",
                style: .outline,
                isWorking: isWorking,
                action: onFix
            )
            .accessibilityIdentifier("businessFile.\(line.key).fix")
        }
        if line.canHide {
            BusinessFileButton(title: "Hide", style: .outline, isWorking: isWorking, action: onHide)
                .accessibilityIdentifier("businessFile.\(line.key).hide")
        }
    }
}

// MARK: - Pieces

private struct BusinessFileCard<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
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
        .accessibilityElement(children: .contain)
    }
}

/// "Washington L&I · checked Nov 11, 2026", or for a listing "Business listing · read Oct 2026".
private struct BusinessFileSourceLine: View {
    let line: BusinessFileLine
    let suffix: String?

    var body: some View {
        let label = line.sourceLabel ?? "Your answer"
        let dated: String = {
            guard let date = ClaimDates.checked(line.checkedOn) else { return label }
            let english = Locale(identifier: "en_US")
            return line.official
                ? "\(label) · checked \(date.formatted(.dateTime.month(.abbreviated).day().year().locale(english)))"
                : "\(label) · read \(date.formatted(.dateTime.month(.abbreviated).year().locale(english)))"
        }()
        ClaimSourceFooter(
            icon: line.official ? .shield : .list,
            text: suffix.map { "\(dated) · \($0)" } ?? dated
        )
    }
}

private struct BusinessFileStatusPill: View {
    let status: String

    var body: some View {
        HStack(spacing: Spacing.s1) {
            switch status {
            case "confirmed": Icon(.check, size: 12, strokeWidth: 3, color: Theme.Color.success)
            case "hidden": Icon(.eyeOff, size: 12, color: Theme.Color.appTextSecondary)
            default: EmptyView()
            }
            Text(label)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(foreground)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(background)
        .clipShape(Capsule())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }

    private var label: String {
        switch status {
        case "confirmed": "Confirmed"
        case "fixed": "Fixed by you"
        case "missing": "None found"
        case "hidden": "Hidden"
        default: "Found"
        }
    }

    private var foreground: Color {
        switch status {
        case "confirmed": Theme.Color.success
        case "fixed": Theme.Color.businessDark
        case "missing": Theme.Color.warning
        default: Theme.Color.appTextSecondary
        }
    }

    private var background: Color {
        switch status {
        case "confirmed": Theme.Color.successBg
        case "fixed": Theme.Color.businessBg
        case "missing": Theme.Color.warningBg
        default: Theme.Color.appSurfaceSunken
        }
    }
}

private struct BusinessFileButton: View {
    enum Style { case primary, outline }

    let title: String
    let style: Style
    let isWorking: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                Text(title)
                    .scaledFont(16, weight: .semibold)
                    .multilineTextAlignment(.center)
                    .opacity(isWorking ? 0 : 1)
                if isWorking { ProgressView().tint(style == .primary ? Theme.Color.appTextInverse : Theme.Color.business) }
            }
            .foregroundStyle(style == .primary ? Theme.Color.appTextInverse : Theme.Color.appText)
            .frame(maxWidth: .infinity, minHeight: 44)
            .padding(.horizontal, Spacing.s2)
            .background(style == .primary ? Theme.Color.business : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay {
                if style == .outline {
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                }
            }
            .pointerLift()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Fix: the owner's own value for a line, which the page then shows as theirs.
private struct BusinessFileFixSheet: View {
    let line: BusinessFileLine
    let onSave: (String) -> Void
    let onCancel: () -> Void
    @State private var value: String
    /// The iPad card's height at the default text size: a one-line answer, or the description's several.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 320
    @ScaledMetric(relativeTo: .body) private var descriptionHeight: CGFloat = 480

    init(line: BusinessFileLine, onSave: @escaping (String) -> Void, onCancel: @escaping () -> Void) {
        self.line = line
        self.onSave = onSave
        self.onCancel = onCancel
        _value = State(initialValue: line.ownerValue ?? line.value ?? "")
    }

    private var keyboard: UIKeyboardType {
        switch line.key {
        case "website": .URL
        case "public_email": .emailAddress
        case "public_phone": .phonePad
        default: .default
        }
    }

    private var contentType: UITextContentType? {
        switch line.key {
        case "website": .URL
        case "public_email": .emailAddress
        case "public_phone": .telephoneNumber
        default: nil
        }
    }

    private var isBlank: Bool {
        value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text("Your page shows your answer, marked as yours. The \(line.official ? "record" : "listing") stays as it is.")
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                PantopusTextField(
                    line.label,
                    text: $value,
                    keyboardType: keyboard,
                    contentType: contentType,
                    identifier: "businessFile.fix.field",
                    axis: line.key == "description" ? .vertical : .horizontal
                )
                .textInputAutocapitalization(line.key == "description" || line.key == "name" ? .sentences : .never)
                .autocorrectionDisabled(line.key != "description")
                if let said = line.sourceValue?.claimTrimmed {
                    Text("\(line.sourceLabel ?? "The source") says: \(said)")
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer()
            }
            .padding(Spacing.s4)
            .background(Theme.Color.appBg)
            .navigationTitle("Fix \(line.label.lowercased())")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { onSave(value) }
                        .disabled(isBlank)
                        .accessibilityIdentifier("businessFile.fix.save")
                }
            }
        }
        .frame(idealHeight: line.key == "description" ? descriptionHeight : cardHeight)
        // Cancel drops what was typed without asking, so Esc is Cancel only while nothing was.
        .closesOnEscape("Cancel", enabled: value == line.ownerValue ?? line.value ?? "", perform: onCancel)
        .keepsTypedWords(value != line.ownerValue ?? line.value ?? "")
        .sendsOnCommandReturn("Save", enabled: !isBlank) { onSave(value) }
    }
}

/// The owner's own answer under an official line: 1 to 280 characters, shown on the page with its date.
private struct BusinessFileAnswerSheet: View {
    let line: BusinessFileLine
    let isSaving: Bool
    let error: String?
    let onSave: (String) -> Void
    let onCancel: () -> Void
    @State private var text: String
    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 440

    init(
        line: BusinessFileLine,
        isSaving: Bool,
        error: String?,
        onSave: @escaping (String) -> Void,
        onCancel: @escaping () -> Void
    ) {
        self.line = line
        self.isSaving = isSaving
        self.error = error
        self.onSave = onSave
        self.onCancel = onCancel
        _text = State(initialValue: line.response?.text ?? "")
    }

    private var trimmed: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text(line.value ?? line.sourceValue ?? line.label)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Your answer shows under this line on your page, with the date. The state's record stays as it is.")
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    PantopusTextField(
                        "Your answer",
                        text: Binding(get: { text }, set: { text = BusinessFileViewModel.fitted($0) }),
                        placeholder: "e.g. The new bond starts December 20; the state's record will show it after.",
                        identifier: "businessFile.respond.field",
                        axis: .vertical
                    )
                    .textInputAutocapitalization(.sentences)
                    // Counted as the server counts (UTF-16), so an emoji counts as two.
                    Text("\(text.utf16.count)/\(BusinessFileViewModel.answerLimit)")
                        .scaledFont(12)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityLabel("\(text.utf16.count) of \(BusinessFileViewModel.answerLimit) characters")
                    if let error {
                        Text(error)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("businessFile.respond.error")
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(line.response == nil ? "Your answer" : "Change your answer")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel).disabled(isSaving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { onSave(trimmed) }
                        .disabled(trimmed.isEmpty || isSaving)
                        .accessibilityIdentifier("businessFile.respond.save")
                }
            }
        }
        .frame(idealHeight: cardHeight)
        .closesOnEscape("Cancel", enabled: !isSaving && text == line.response?.text ?? "", perform: onCancel)
        // While it is being saved it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(text != line.response?.text ?? "", isBusy: isSaving)
        .sendsOnCommandReturn("Save", enabled: !trimmed.isEmpty, isSending: isSaving) { onSave(trimmed) }
    }
}

//
//  WhoCanSee.swift
//  Pantopus
//
//  "Who can see it" on the listing form (`docs/product/deal-agent/14-private-and-home-screens.html`, 38, and `17-review-screens.html`,
//  79), what only a private match asks, and its review before it goes up. The words about it are the server's.
//

import SwiftUI

struct WhoCanSee: View {
    let viewModel: ListingComposeWizardViewModel
    @Environment(\.scenePhase) private var scenePhase

    private var model: PrivateListingModel {
        viewModel.privately
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: model.choices?.title ?? "Who can see it")
            if let choices = model.choices {
                ForEach(choices.audiences) { choice($0) }
            } else {
                if viewModel.isPrivate {
                    DealCard(title: "Private match", isChosen: true, identifier: "audience.private")
                } else if !model.isUnread {
                    DealSkeleton(rows: 2)
                }
                if model.isUnread { unread }
            }
            if let blocked = viewModel.privateBlocked {
                PrivateBlocked(blocked: blocked, viewModel: viewModel)
            } else if let note = model.choices?.note {
                DealNote(text: note)
            }
        }
        .disabled(!viewModel.canChooseAudience)
        .task(id: viewModel.audienceKey) { await viewModel.readAudience() }
        // Back from verifying a home or setting up payouts.
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await viewModel.readAudience() } } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("audience")
    }

    /// A new listing is a public one meanwhile, as ever. One that was private stays so until its owner says otherwise.
    private var unread: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealNote(text: DealWords.unread)
            DealBottomBar(
                quiet: DealAct(title: DealWords.tryAgain, identifier: "audience.again") { Task { await viewModel.readAudience() } },
                last: viewModel.isPrivate ? DealAct(title: "Review as a public listing", identifier: "audience.asPublic") {
                    viewModel.choose(.everyone)
                } : nil,
                isInline: true
            )
        }
    }

    private func choice(_ one: AudienceChoices.Choice) -> some View {
        let isChosen = one.value == viewModel.form.audience.rawValue
        let isOff = !one.offered && !isChosen
        return VStack(alignment: .leading, spacing: 0) {
            DealCard(
                title: one.label,
                line: isOff ? [one.line, one.why].compactMap(\.self).joined(separator: "\n") : one.line,
                isChosen: isChosen,
                isOff: isOff,
                identifier: "audience.\(one.value)"
            ) {
                Keyboard.close()
                if let audience = ListingAudience(rawValue: one.value) { viewModel.choose(audience) }
            }
            if isOff, let way = one.blocked?.buttons.first(where: { PrivateWays.path(of: $0.kind) != nil }) {
                DealQuietButton(act: DealAct(title: way.label, identifier: "audience.\(way.kind)") { PrivateWays.open(way.kind) })
            }
        }
    }
}

/// Where what is missing for a private match is done.
@MainActor
enum PrivateWays {
    static func path(of kind: String?) -> String? {
        ["home": "/homes", "payouts": "/settings/payments"][kind ?? ""]
    }

    static func open(_ kind: String) {
        if let path = path(of: kind) { DeepLinkRouter.shared.handle(path: path) }
    }
}

/// "Private match" stays chosen; the reason, that nothing went up, and what to do. Only the last button opens the form as a public one,
/// and only that form's own button posts it.
private struct PrivateBlocked: View {
    let blocked: AudienceBlocked
    let viewModel: ListingComposeWizardViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealCard(title: blocked.title, line: blocked.line, tone: .warning, identifier: "audience.blocked")
            DealBottomBar(primary: acts.first, quiet: acts.dropFirst().first, isInline: true)
            if let note = blocked.note { DealNote(text: note) }
        }
        .onAppear { AccessibilityNotification.Announcement("\(blocked.title). \(blocked.line)").post() }
    }

    private var acts: [DealAct] {
        blocked.buttons.compactMap { way in
            switch way.kind {
            case "public":
                DealAct(title: way.label, identifier: "audience.asPublic") { viewModel.choose(.everyone) }
            case "category":
                DealAct(title: way.label, identifier: "audience.category") { viewModel.fix("category") }
            default:
                PrivateWays.path(of: way.kind) == nil ? nil : DealAct(title: way.label, identifier: "audience.\(way.kind)") {
                    PrivateWays.open(way.kind)
                }
            }
        }
    }
}

/// What is left of an amount after the card fee, in the server's words: gray until it is of what stands in the field now.
struct PrivateSum: View {
    let words: String?
    let isSettled: Bool
    let identifier: String

    var body: some View {
        if let words {
            Text(words)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .opacity(isSettled ? 1 : 0.5)
                .accessibilityIdentifier(identifier)
                .isSum(words, id: identifier)
        }
    }
}

/// In the place of pickup, delivery and loading: the least, when it can be collected, and how.
struct PrivateTermsFields: View {
    let viewModel: ListingComposeWizardViewModel
    @Bindable var item: ListingItemModel

    init(viewModel: ListingComposeWizardViewModel) {
        self.viewModel = viewModel
        item = viewModel.item
    }

    private var least: Binding<String> {
        Binding(get: { item.draft.least ?? "" }, set: { item.draft.least = $0.isEmpty ? nil : $0 })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !item.isFree, viewModel.form.priceKind != .free, viewModel.form.category != .free { minimum.id("item.at.least") }
            DealOverline(text: "Pickup")
            ListingHours(hours: $item.draft.pickup, problem: item.problems["pickup"], identifier: "privateTerms.pickup")
                .dealBox()
                .id("item.at.pickup")
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("How do they get it?")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                DealSegments(
                    choices: [false, true],
                    chosen: Binding(get: { item.draft.handsOver ?? false }, set: { item.draft.handsOver = $0 }),
                    identifier: "privateTerms.access",
                    about: "How do they get it?"
                ) { $0 ? "I\u{2019}ll hand it over" : "Left on the porch" }
            }
            .dealBox()
            DealNote(text: "A private match is collected. Delivery and loading aren\u{2019}t part of it.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("privateTerms")
    }

    private var minimum: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 0) {
                DealAmountRow(label: "Minimum after fees", placeholder: "None", text: least, identifier: "privateTerms.least")
                if item.draft.least != nil {
                    PrivateSum(
                        words: viewModel.privately.sums?.least?.line,
                        isSettled: viewModel.privately.areSumsSettled,
                        identifier: "privateTerms.sum"
                    )
                }
            }
            .dealBox()
            DealNote(text: ["Offers that leave you less are turned away.", everyOffer, "Only you see this."]
                .compactMap(\.self).joined(separator: " "))
        }
    }

    private var everyOffer: String? {
        guard item.draft.least == nil, let cents = DealMoney.cents(typed: viewModel.form.priceAmount), cents > 0 else { return nil }
        return "Left empty, that\u{2019}s every offer under \(DealMoney.text(cents: cents))."
    }
}

/// The last step of a private match: every row is the server's reading of the form, and nothing is stored before the button.
struct PrivateReviewStep: View {
    let viewModel: ListingComposeWizardViewModel

    private struct Asked: Equatable {
        let round: Int
        let allowsRunner: Bool
    }

    private var model: PrivateListingModel {
        viewModel.privately
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if case let .failed(words) = model.stage {
                DealUnread(words: words) { model.readAgain() }
            } else if let review = model.review {
                content(review).opacity(model.isSettled || model.isSending ? 1 : 0.6)
            } else {
                heading("Private match", title: viewModel.trimmedTitle)
                if case let .doing(words) = model.stage { DealNote(text: words) }
                DealSkeleton(rows: 5)
            }
        }
        .task(id: Asked(round: model.round, allowsRunner: model.allowsRunner)) { await viewModel.readPrivate() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("privateReview")
    }

    private func heading(_ label: String, title: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            PrivateLabel(words: label)
            DealHeading(text: title)
        }
    }

    @ViewBuilder
    private func content(_ review: PrivateFormReview) -> some View {
        heading(review.audienceLine, title: review.title)
        DealRowGroup(rows: rows(review), identifier: "privateReview.rows")
        if !review.facts.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                DealOverline(text: "Confirmed details")
                DealRowGroup(rows: review.facts.map { DealRowDTO(label: $0.label, value: $0.text) }, identifier: "privateReview.facts")
            }
        }
        runner(review)
        if viewModel.form.photos.count > PrivateListingModel.mostPhotos {
            DealNote(text: "A private match takes six photos: your first six go with it.")
        }
        DealCard(title: "What others see", line: review.othersSee, tone: .info, identifier: "privateReview.others")
        if model.isSettled { problems(review.problems) }
        if let problem = model.problem {
            DealCard(title: problem, tone: .warning, identifier: "privateReview.refused").id(RefusalInSight.place)
        }
    }

    /// What was chosen on the form, beside the server's reading of the rest.
    private func rows(_ review: PrivateFormReview) -> [DealRowDTO] {
        let way = viewModel.item.draft.handsOver == true ? "You hand it over" : "Left on the porch"
        let access = DealRowDTO(label: "How they get it", value: way)
        return review.rows.flatMap { $0.label == "Pickup" ? [$0, access] : [$0] }
    }

    private func runner(_ review: PrivateFormReview) -> some View {
        Toggle(isOn: Binding(
            get: { model.allowsRunner },
            set: {
                model.forgetProblem()
                model.allowsRunner = $0
            }
        )) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Someone nearby may collect it for the buyer")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(review.runnerNote ?? "Off: only the buyer collects it.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .tint(Theme.Color.primary600)
        .disabled(model.isSending)
        .dealBox()
        .accessibilityIdentifier("privateReview.runner")
    }

    private func problems(_ problems: [PrivateFormReview.Problem]) -> some View {
        ForEach(problems, id: \.line) { problem in
            if let needs = problem.needs, PrivateWays.path(of: needs) != nil {
                DealCard(title: problem.line, tone: .warning, opens: true, identifier: "privateReview.needs.\(needs)") {
                    PrivateWays.open(needs)
                }
            } else if let field = problem.field {
                DealCard(title: problem.line, tone: .warning, opens: true, identifier: "privateReview.fix.\(field)") {
                    viewModel.fix(field)
                }
            } else {
                DealCard(title: problem.line, tone: .warning)
            }
        }
    }
}

/// Under the price, for either kind: what is left of it after the card fee. In something free nothing is.
struct ListingPriceSum: View {
    let viewModel: ListingComposeWizardViewModel

    private var isSold: Bool {
        viewModel.asksItem && viewModel.form.priceKind != .free && viewModel.form.category != .free
    }

    var body: some View {
        if viewModel.isPrivate, viewModel.sumsBody != nil {
            PrivateSum(
                words: viewModel.privately.sums?.ask?.line, isSettled: viewModel.privately.areSumsSettled, identifier: "listingCompose.sum"
            )
        } else if !viewModel.isPrivate, isSold {
            YouReceive(cents: DealMoney.cents(typed: viewModel.form.priceAmount), identifier: "listingCompose.sum")
        }
    }
}

//
//  GigComposeDealSteps.swift
//  Pantopus
//
//  Post a task while `gig_scope` is on (`docs/product/deal-agent/design-revision-2.html`, 01A, and `03-seven-screens.html`,
//  11 and 13): what the job must include, the price step with "Let Pantopus handle it", and Review task with what everyone
//  sees apart from what only the poster sees. The steps before and after are the composer's own.
//

import SwiftUI

/// 11: what the job needs, tapped once; every helper answers the same rows.
struct GigIncludesStep: View {
    @Bindable var viewModel: GigComposeViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: "What must the job include?")
            DealNote(
                text: viewModel.includes.isFound
                    ? "I ticked what your description names. Tap to change it."
                    : "Tap what the job needs."
            )
            GigIncludesPicker(list: viewModel.includes, chosen: $viewModel.requirements) { await viewModel.readIncludes() }
        }
        .task(id: viewModel.form.category) { await viewModel.readIncludes() }
    }
}

/// 01A: when, how long, who names the price, and what Pantopus may do.
struct GigDealPriceStep: View {
    @Bindable var viewModel: GigComposeViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealHeading(text: viewModel.form.title)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "When", value: viewModel.whenText, opens: true, identifier: "gigPrice.when") {
                    viewModel.presentPicker(.when)
                }
                PlaceRowDivider()
                DealRow(label: "How long?", value: viewModel.lengthText, opens: true, identifier: "gigPrice.howLong") {
                    viewModel.presentPicker(.effort)
                }
            }
            DealOverline(text: "How to set the price")
            GigPriceFields(
                model: viewModel.priceStep,
                choice: Binding(get: { viewModel.form.pricing }, set: { viewModel.setPricing($0) }),
                style: viewModel.priceStyle,
                styles: viewModel.priceStyles,
                job: viewModel.priceJob,
                asksLength: false
            ) { $0.scopeWords(isLicensed: viewModel.form.category?.isLicensedWork == true) }
            if viewModel.priceStyle.hasPostersPrice, viewModel.form.pricing.length ?? .notSure == .notSure {
                DealNote(text: "Say how long it takes to see a typical price.").accessibilityIdentifier("gigPrice.noRange")
            }
            if viewModel.priceStyle.hasPostersPrice, viewModel.form.pricing.price.isEmpty {
                DealNote(text: "Enter a price to go on.").accessibilityIdentifier("gigPrice.needsPrice")
            }
            if viewModel.canHandle { handle }
        }
        // After a relaunch on this step the list isn't here yet, and the instructions name its rows.
        .task { await viewModel.readIncludes(ticks: false) }
    }

    @ViewBuilder private var handle: some View {
        let isOn = viewModel.form.instructions != nil
        DealCard(
            title: isOn ? "Your instructions" : "Let Pantopus handle it",
            line: isOn ? viewModel.instructionsLine : "Set a limit and choose when to ask you.",
            tone: .info,
            opens: true,
            identifier: "gigPrice.letPantopus"
        ) { viewModel.openInstructions() }
    }
}

/// 13: "Everyone sees this" and "Only you see this". Nothing is posted before "Post task".
struct GigDealReviewStep: View {
    @Bindable var viewModel: GigComposeViewModel
    @State private var showsMore = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Everyone sees this")
            DealCard(title: viewModel.form.title, line: facts, identifier: "gigReview.task")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "Price", value: price, opens: true, identifier: "gigReview.price") { viewModel.goTo(.budget) }
                if viewModel.asksWhatItIncludes {
                    PlaceRowDivider()
                    DealRow(label: "Included", value: viewModel.includedText, opens: true, identifier: "gigReview.included") {
                        viewModel.goTo(.includes)
                    }
                }
                PlaceRowDivider()
                DealRow(
                    label: "Category",
                    value: viewModel.form.category?.label ?? "Other",
                    opens: true,
                    identifier: "gigReview.category"
                ) { viewModel.presentPicker(.category) }
                PlaceRowDivider()
                DealRow(label: "Photos", value: photos, identifier: "gigReview.photos")
                PlaceRowDivider()
                DealRow(label: "More details", value: "Optional", opens: true, isOpen: showsMore, identifier: "gigReview.more") {
                    withAnimation(.easeInOut(duration: 0.2)) { showsMore.toggle() }
                }
            }
            if showsMore { GigComposeOptionsBlock(viewModel: viewModel) }
            words
            if let hold { DealCard(title: hold, tone: .info, identifier: "gigReview.hold") }
            if viewModel.canHandle, viewModel.form.instructions != nil {
                mine.task(id: viewModel.taskDraft) { await viewModel.readInstructionTime() }
            }
            DealNote(
                text: viewModel.form.locationMode == .virtual
                    ? "Nothing is posted until you tap Post task."
                    : "Nothing is posted until you tap Post task. Helpers see your area, never your address, until "
                    + (viewModel.priceStyle == .needNow ? "someone accepts." : "you pick one.")
            )
        }
    }

    /// "Sat · 9 AM–noon · about 1 hour · your area".
    private var facts: String {
        var parts = [viewModel.whenText]
        if let length = viewModel.form.pricing.length, length != .notSure {
            parts.append(viewModel.lengthText.prefix(1).lowercased() + viewModel.lengthText.dropFirst())
        }
        parts.append(viewModel.form.locationMode == .virtual ? "online" : "your area")
        return parts.joined(separator: " · ")
    }

    private var price: String {
        let style = viewModel.priceStyle
        let words = style.scopeWords(isLicensed: viewModel.form.category?.isLicensedWork == true)
        guard style.hasPostersPrice, let amount = viewModel.form.pricing.amount else { return words.label }
        let price = GigOwnerBidsPanel.amountLabel(amount)
        return style == .needNow ? "\(words.label) · \(price)" : "Set price · \(price)"
    }

    private var photos: String {
        let count = viewModel.form.photoIds.count
        return count == 0 ? "None" : "\(count)"
    }

    private var words: some View {
        Text(viewModel.form.description)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextStrong)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .dealBox()
            .accessibilityIdentifier("gigReview.description")
    }

    /// Need now: what will be held, on which card, before anything is posted.
    private var hold: String? {
        guard viewModel.priceStyle == .needNow, let amount = viewModel.form.pricing.amount else { return nil }
        let card = viewModel.priceStep.cards.first { $0.id == viewModel.form.pricing.cardId }.map(GigPriceStepModel.name(of:))
        return "\(GigOwnerBidsPanel.amountLabel(amount)) will be held on \(card ?? "your card") as soon as someone accepts. "
            + "If nobody does, nothing is held."
    }

    @ViewBuilder private var mine: some View {
        DealOverline(text: "Only you see this")
        DealCard(
            title: viewModel.instructionsLevel.title,
            line: viewModel.instructionsLevel.line,
            tone: .info,
            opens: true,
            identifier: "gigReview.instructions"
        ) { viewModel.openInstructions() }
        DealRowGroup(rows: viewModel.instructionRows, identifier: "gigReview.mine")
    }
}

/// On the last step: whether the instructions are on. The task is up either way.
struct GigInstructionsNote: View {
    let viewModel: GigComposeViewModel
    @State private var booking: BookingAsk?
    /// What was allowed or taken back on that page.
    @State private var said: String?

    private var compares: String {
        let what = viewModel.priceStyle == .setPrice ? "offers" : "bids"
        if viewModel.letsHandle { return "I\u{2019}ll compare the \(what) and reserve one helper within your rules." }
        return viewModel.letsNegotiate ? "I\u{2019}ll compare the bids and suggest terms as they come in."
            : "I\u{2019}ll compare the \(viewModel.priceStyle == .setPrice ? "offers" : "bids") as they come in."
    }

    var body: some View {
        switch viewModel.instructionSaver.stage {
        case .idle:
            EmptyView()
        case .saving:
            DealCard(title: "Saving your instructions\u{2026}", identifier: "gigCompose.success.instructions")
        case let .saved(ends):
            DealCard(
                title: "You\u{2019}ll pick and pay.",
                line: [compares, ends].compactMap(\.self).joined(separator: " "),
                tone: .info,
                identifier: "gigCompose.success.instructions"
            )
            booksToo
        case let .failed(why):
            notOn("I couldn\u{2019}t save your instructions.", why: why, act: DealWords.tryAgain, id: "tryAgain") {
                Task { await viewModel.startInstructions() }
            }
        case let .unread(why):
            notOn("Your instructions aren\u{2019}t on yet.", why: why, act: "See the instructions", id: "read") {
                viewModel.readInstructionsOnTask()
            }
        }
    }

    /// "Next, choose whether I may also book, and hold your card for it.": only once nothing can be undone any more.
    @ViewBuilder private var booksToo: some View {
        if let line = viewModel.instructionSaver.thenLine, viewModel.undoSecondsRemaining == 0, let id = viewModel.instructionSaver.ruleId {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let said { DealCard(title: said, tone: .good, identifier: "gigCompose.success.booking") } else {
                    DealNote(text: line)
                    DecisionButton(act: Decision.Act(id: "book", title: "Choose", style: .outlined)) { booking = BookingAsk(id: id) }
                        .accessibilityLabel("Choose. \(line)")
                        .accessibilityIdentifier("gigCompose.success.book")
                }
            }
            .asksToBook(
                $booking,
                onChange: { viewModel.readInstructionsOnTask() },
                onTask: { viewModel.pendingEvent = viewModel.createdGigId.map { .openGigDetail(gigId: $0) } },
                onEnd: { words in said = words ?? said }
            )
        }
    }

    private func notOn(_ what: String, why: String?, act: String, id: String, run: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealCard(title: "Your task is posted. \(what)", line: why, tone: .warning, identifier: "gigCompose.success.instructions")
            DecisionButton(act: Decision.Act(id: id, title: act, style: .outlined), action: run)
                .accessibilityIdentifier("gigCompose.success.instructions.\(id)")
        }
    }
}

/// A draft saved on this phone, on the first step: it opens with every choice it had, and nothing was started for it.
struct GigSavedDraftCard: View {
    let viewModel: GigComposeViewModel

    var body: some View {
        if viewModel.usesScope, let draft = viewModel.savedDraft {
            DealCard(
                title: "Go on with your draft",
                line: draft.form.title.isEmpty ? draft.form.describeText : draft.form.title,
                tone: .info,
                opens: true,
                identifier: "gigCompose.savedDraft"
            ) { viewModel.open(draft) }
        }
    }
}

/// "Any time until": the other end of the time a task can be done in, so a helper can offer an hour inside it.
struct GigWindowEndPicker: View {
    @Bindable var viewModel: GigComposeViewModel

    var body: some View {
        if let starts = viewModel.starts {
            Toggle(isOn: isOn(starts)) {
                Text("Any time until")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.primary600)
            .accessibilityIdentifier("composeGig_windowEnd_toggle")
            if let end = viewModel.windowEnd {
                DatePicker(
                    "Until",
                    selection: Binding(get: { end }, set: { set($0) }),
                    in: starts.addingTimeInterval(900)...starts.addingTimeInterval(24 * 3600),
                    displayedComponents: [.date, .hourAndMinute]
                )
                .datePickerStyle(.compact)
                .scaledFont(15)
                .tint(Theme.Color.primary600)
                .accessibilityIdentifier("composeGig_windowEnd")
            }
        } else {
            // The date above is only a suggestion until it is touched, and "Continue" waits for it.
            Text("Choose a day and a time.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("composeGig_scheduledStart_hint")
        }
    }

    private func isOn(_ starts: Date) -> Binding<Bool> {
        Binding(
            get: { viewModel.windowEnd != nil },
            set: { on in set(on ? starts.addingTimeInterval(3 * 3600) : nil) }
        )
    }

    private func set(_ end: Date?) {
        viewModel.updateForm { $0.windowEndISO = end.map(DealTimes.iso) }
    }
}

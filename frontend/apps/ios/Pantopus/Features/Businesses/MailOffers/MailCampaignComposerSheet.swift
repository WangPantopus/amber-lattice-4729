//
//  MailCampaignComposerSheet.swift
//  Pantopus
//
//  "Send local mail" (Wave E, Surface 1) as a four-step sheet: what to send, its words and offer, who gets it, then
//  the budget, the delivery morning and the prepaid checkout. A customer note skips the money: its last step is a
//  short review and a free send. The step bodies live in `MailComposer…Step.swift`.
//

import SwiftUI

@MainActor
struct MailCampaignComposerSheet: View {
    @Bindable var viewModel: MailCampaignComposerViewModel
    let onClose: @MainActor () -> Void
    @State private var asksToDiscard = false
    /// A photo dropped in is on its way here: Next waits for it.
    @State private var isLoadingDrop = false
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The sheet's width, for the ticket beside the words on a wide sheet.
    @State private var width: CGFloat = 0

    var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            if let outcome = viewModel.outcome {
                MailComposerOutcomeView(outcome: outcome, onDone: onClose)
            } else {
                // The first two steps on a wide sheet: the ticket as people will get it stays in view beside the formats
                // and then its words. The fields keep their place either way, so resizing keeps where they were scrolled
                // to and typed.
                HStack(alignment: .top, spacing: Spacing.s0) {
                    if showsTicketBeside {
                        ScrollView {
                            Group {
                                if viewModel.prefill == .loading {
                                    Shimmer(height: 220, cornerRadius: Radii.xl).accessibilityHidden(true)
                                } else if viewModel.step == .format {
                                    MailComposerFormatSample(viewModel: viewModel)
                                } else {
                                    LocalOfferTicket(model: viewModel.previewTicket)
                                        .accessibilityIdentifier("mailOffers.composer.preview")
                                }
                            }
                            .padding(Spacing.s4)
                        }
                        .frame(width: max(340, (width * 0.42).rounded()))
                        .background(Theme.Color.appSurfaceSunken)
                        Rectangle().fill(Theme.Color.appBorder).frame(width: 1)
                    }
                    ScrollView {
                        VStack(alignment: .leading, spacing: Spacing.s3) {
                            loadedBody
                        }
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s3)
                        .padding(.bottom, Spacing.s6)
                    }
                }
                if viewModel.prefill == .ready { footer }
            }
        }
        .background(Theme.Color.appBg)
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // A swipe never takes what was written with it: Close asks first.
        .interactiveDismissDisabled(viewModel.isWorking || hasUnsaved)
        .alert(viewModel.isEditingDraft ? "Discard your changes?" : "Discard this mailer?", isPresented: $asksToDiscard) {
            Button("Discard", role: .destructive) { onClose() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text(viewModel.isEditingDraft ? "Your draft stays as it was last saved." : "It hasn\u{2019}t been saved yet.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailOffers.composer")
        .closesOnEscape(enabled: !viewModel.isWorking, perform: close)
        .sendsOnCommandReturn(viewModel.primaryTitle, enabled: canGoOnByKey, isSending: viewModel.isWorking) { Task { await goOn() } }
        .acceptsDroppedPhotos(limit: 1, enabled: takesPhoto, isLoading: $isLoadingDrop) { photos in
            guard let photo = photos.first else { return }
            Task { await viewModel.uploadPhoto(photo.data) }
        }
        .task {
            async let help: Void = viewModel.loadHelp()
            await viewModel.loadSavedCampaign()
            await viewModel.loadLocations()
            await help
        }
        .onChange(of: typedWords) { _, _ in viewModel.tidyFields() }
        .onChange(of: audienceKey) { _, _ in
            if viewModel.step.rawValue >= MailComposerStep.audience.rawValue { viewModel.scheduleEstimate() }
        }
        .onChange(of: viewModel.isUnavailable) { _, gone in
            if gone { onClose() }
        }
    }

    /// The first two steps in a sheet wide enough for two columns (the shared rule): the ticket goes beside them, and its
    /// shape while a saved one is read.
    private var showsTicketBeside: Bool {
        if case .failed = viewModel.prefill { return false }
        return [.format, .offer].contains(viewModel.step) && WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    /// Everything typed that has a limit.
    private var typedWords: [String] {
        [
            viewModel.headline,
            viewModel.subline,
            viewModel.bodyText,
            viewModel.finePrintText,
            viewModel.itemLabel,
            viewModel.codePrefix,
            viewModel.ctaLabel
        ]
    }

    /// Everything the reach answer depends on.
    private var audienceKey: String {
        [
            viewModel.audienceMode,
            "\(viewModel.radiusMiles)",
            viewModel.zipText,
            viewModel.segment ?? "",
            viewModel.locationId ?? "",
            "\(viewModel.budgetCents ?? 0)"
        ].joined(separator: "|")
    }

    // MARK: - Keys and drops

    private var canGoOn: Bool {
        viewModel.canContinue && !isLoadingDrop
    }

    /// Next, or the free note's send. No key pays: funding a mailer is the button's alone.
    private var canGoOnByKey: Bool {
        canGoOn && viewModel.outcome == nil && (viewModel.step != .budget || viewModel.isNote)
    }

    private func goOn() async {
        Keyboard.close()
        await viewModel.advance()
    }

    /// The step with the photo is open, and none is on its way.
    private var takesPhoto: Bool {
        viewModel.step == .offer && viewModel.prefill == .ready && viewModel.outcome == nil && !viewModel.isUploadingPhoto
    }

    // MARK: - Header

    /// What was typed or picked, or a photo dropped here and still being read.
    private var hasUnsaved: Bool {
        viewModel.hasUnsavedAnswers || isLoadingDrop
    }

    private func close() {
        if hasUnsaved {
            asksToDiscard = true
        } else {
            onClose()
        }
    }

    private var showsBack: Bool {
        viewModel.outcome == nil && viewModel.step != .format && !viewModel.fundingStarted
    }

    private var stepLabel: String {
        guard viewModel.outcome == nil else { return "Send local mail" }
        return "Step \(viewModel.step.rawValue) of \(MailComposerStep.allCases.count)"
    }

    private var header: some View {
        VStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                if showsBack {
                    headerButton(.chevronLeft, label: "Back", identifier: "mailOffers.composer.back") { viewModel.goBack() }
                } else {
                    headerButton(.x, label: "Close", identifier: "mailOffers.composer.close", action: close)
                }
                VStack(spacing: 1) {
                    Text(stepLabel)
                        .scaledFont(11, weight: .bold)
                        .tracking(0.5)
                        .foregroundStyle(Theme.Color.business)
                    Text(viewModel.outcome == nil ? viewModel.step.title : "All set")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                if showsBack {
                    headerButton(.x, label: "Close", identifier: "mailOffers.composer.close", action: close)
                } else {
                    Color.clear.frame(width: 40, height: 40)
                }
            }
            if viewModel.outcome == nil {
                SegmentedProgressBar(
                    currentStep: viewModel.step.rawValue,
                    totalSteps: MailComposerStep.allCases.count,
                    fillColor: Theme.Color.business
                )
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    private func headerButton(
        _ icon: PantopusIcon,
        label: String,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            Icon(icon, size: 20, color: Theme.Color.appText)
                .frame(width: 40, height: 40)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .disabled(viewModel.isWorking)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }

    // MARK: - Body and footer

    /// A saved campaign is read before its fields show: a shimmer of the step, or the refusal with a retry.
    @ViewBuilder private var loadedBody: some View {
        switch viewModel.prefill {
        case .ready:
            stepBody
        case .loading:
            VStack(spacing: Spacing.s3) {
                Shimmer(height: 150, cornerRadius: Radii.lg)
                Shimmer(height: 132, cornerRadius: Radii.lg)
                Shimmer(height: 180, cornerRadius: Radii.lg)
                Shimmer(height: 132, cornerRadius: Radii.lg)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Opening your mailer")
            .accessibilityIdentifier("mailOffers.composer.loading")
        case let .failed(message):
            ErrorState(headline: "Couldn\u{2019}t open this mailer", message: message) {
                await viewModel.loadSavedCampaign()
            }
            .padding(.top, Spacing.s6)
            .accessibilityIdentifier("mailOffers.composer.loadError")
        }
    }

    @ViewBuilder private var stepBody: some View {
        // A draft a results page made says what is different, on the step it opened on.
        if let made = viewModel.madeFrom, made.step == viewModel.step {
            MailOffersNoteLine(icon: .lightbulb, text: made.said, color: Theme.Color.business)
                .accessibilityIdentifier("mailOffers.composer.madeFrom")
        }
        switch viewModel.step {
        case .format:
            MailComposerFormatStep(
                viewModel: viewModel,
                showsSample: WideLayout.isBigScreen && width > 0 && !showsTicketBeside
            )
        case .offer: MailComposerOfferStep(viewModel: viewModel, showsPreview: !showsTicketBeside)
        case .audience: MailComposerAudienceStep(viewModel: viewModel)
        case .budget: MailComposerBudgetStep(viewModel: viewModel)
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error = viewModel.errorMessage {
                MailOffersNoteLine(icon: .alertCircle, text: error, color: Theme.Color.error)
                    .accessibilityIdentifier("mailOffers.composer.error")
            } else if let note = viewModel.quietNote {
                MailOffersNoteLine(icon: .info, text: note)
                    .accessibilityIdentifier("mailOffers.composer.note")
            } else if let hint = viewModel.hint {
                Text(hint)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("mailOffers.composer.hint")
            }
            PrimaryButton(title: viewModel.primaryTitle, isLoading: viewModel.isWorking, isEnabled: canGoOn) { await goOn() }
                .accessibilityIdentifier(viewModel.step == .budget ? "mailOffers.composer.fund" : "mailOffers.composer.next")
                .padBottomActionWidth()
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }
}

// MARK: - How it ended

@MainActor
private struct MailComposerOutcomeView: View {
    let outcome: MailCampaignComposerViewModel.Outcome
    let onDone: @MainActor () -> Void

    /// On a big screen one block in the middle, Done right under its words; on a phone it is at the foot, by the thumb.
    private var isOneBlock: Bool {
        WideLayout.isBigScreen
    }

    var body: some View {
        VStack(spacing: Spacing.s4) {
            if !isOneBlock { Spacer(minLength: Spacing.s6) }
            Icon(isRefusal ? .alertTriangle : .checkCircle, size: 44, color: isRefusal ? Theme.Color.warning : Theme.Color.success)
                .frame(width: 88, height: 88)
                .background(isRefusal ? Theme.Color.warningBg : Theme.Color.successBg, in: Circle())
                .accessibilityHidden(true)
            Text(title)
                .scaledFont(20, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(detail)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: isOneBlock ? 480 : nil)
            if !isOneBlock { Spacer(minLength: Spacing.s6) }
            PrimaryButton(title: "Done") { onDone() }
                .accessibilityIdentifier("mailOffers.composer.done")
                .padBottomActionWidth()
                .padding(.top, isOneBlock ? Spacing.s2 : Spacing.s0)
        }
        .padding(Spacing.s5)
        // Fills the sheet; on the half-folded Duo the block keeps to one side of the crease.
        .centeredClearOfFold()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailOffers.composer.success")
    }

    private var isRefusal: Bool {
        outcome == .rejected
    }

    private var title: String {
        switch outcome {
        case .funded: return "Funded \u{00B7} queued for the 7:00 AM round"
        case .processing: return "Your bank payment is processing"
        case .rejected: return "This mailer can\u{2019}t be sent"
        case .confirming: return "Payment received"
        case let .noteSent(recipients, sendsLeft):
            guard let recipients else { return "Your note is on its way" }
            let sent = "Sent to \(MailOffersFormat.count(recipients)) \(recipients == 1 ? "customer" : "customers")"
            guard let sendsLeft else { return sent }
            return "\(sent) \u{00B7} \(sendsLeft) \(sendsLeft == 1 ? "note" : "notes") left this month"
        }
    }

    private var detail: String {
        switch outcome {
        case .funded:
            "Residents get exactly what you approved. Every unspent dollar refunds automatically to your card when the campaign closes."
        case .processing:
            "Delivery is scheduled as soon as it clears. There\u{2019}s nothing else you need to do."
        case .rejected:
            "It didn\u{2019}t pass our content check, so your payment was refunded in full to your card."
        case .confirming:
            "We\u{2019}re confirming it now. Check Mail & Offers in a moment to see it scheduled."
        case .noteSent:
            "It arrives with the next 7:00 AM round."
        }
    }
}

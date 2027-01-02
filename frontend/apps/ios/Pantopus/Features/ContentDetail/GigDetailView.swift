//
//  GigDetailView.swift
//  Pantopus
//
//  T2.6 gig detail. Wraps `TransactionalDetailShell`. The primary dock
//  action opens the shared `EditBidSheetView` in place-bid mode (or tips /
//  delivers / instant-accepts depending on the lifecycle); the Phase 5/5b
//  scroll footer carries the owner bids panel, active-task strip (with
//  running-late badge), changes card, payment card, and review CTA, with
//  counter / report / cancel / reschedule / no-show / running-late /
//  change-order sheets attached.
//

// swiftlint:disable file_length type_body_length

import SwiftUI
import UIKit

public struct GigDetailView: View {
    @State private var viewModel: GigDetailViewModel
    @State private var bidSheetTarget: EditBidSheetTarget?
    @State private var bidFailure = EditBidFailure()
    // What a job includes (`gig_scope`) — the bid form with answers, Compare bids and a drafted change
    @State private var deals = GigDealPages()
    @State private var deliveryTarget: DeliveryProofTarget?
    @State private var showTipSheet = false
    @State private var insights: InsightsPath?
    @State private var refundTarget: GigRefundViewModel?
    @State private var stopTarget: GigStopViewModel?
    @State private var stopLifetime: GigStopViewModel?
    @State private var authorizationTarget: GigAssignedAuthorizationViewModel?
    @State private var authorizationLifetime: GigAssignedAuthorizationViewModel?
    @State private var tipCustomAmountText = ""
    @State private var toast: ToastMessage?
    /// The toast is "Saved.": it has the way to Saved.
    @State private var toastOpensSaved = false
    // Phase 5 — lifecycle sheets
    @State private var counterTarget: GigCounterSheetTarget?
    @State private var rejectCandidate: GigBidDTO?
    /// Set while the owner is asked to check before confirming completion.
    @State private var completionPrompt: GigCompletionConfirmation?
    /// Bid whose pending counter-offer the poster is about to withdraw.
    @State private var withdrawCounterCandidate: GigBidDTO?
    // Set prices — naming a price, and the poster's yes to a new one
    @State private var namedPrice: GigNamedPrice?
    @State private var newPriceToAgree: GigChangeOrderDTO?
    @State private var showPayoutPrompt = false
    @State private var showReportSheet = false
    @State private var sendingInChat: ChatItemRef?
    @State private var showNoShowSheet = false
    @State private var isEnding = false
    @State private var isReportingProblem = false
    /// The offer whose amount is about to be held.
    @State private var pickToHold: GigBidDTO?
    @State private var reviewTarget: LeaveReviewSheetTarget?
    // Phase 5b — lifecycle completers
    @State private var runningLateTarget: GigDetailViewModel.WorkerAckTarget?
    @State private var showChangeOrderSheet = false
    /// Phase 6b — a new time for a booked task
    @State private var showRescheduleSheet = false
    /// Non-nil while the "Share to feed" composer is presented.
    @State private var shareToFeedTarget: PulseTaskShare?
    /// Wave 4 (Step 6b): post-Gig 60-second business page prompt for workers & Option A share invite for owners.
    @State private var showWorkerBusinessPrompt = false
    @State private var gigPromptDismissed = UserDefaults.standard.bool(forKey: "pantopus.wave4.gigPromptDismissed")
    @State private var invitingWorker = false
    /// The first read is done, so a change after it is news to the list this page may be open beside.
    @State private var hasLoaded = false
    @Environment(\.besideList) private var besideList
    private let onBack: @MainActor () -> Void
    private let onOpenChat: (@MainActor (InboxConversationDestination) -> Void)?
    /// The poster's profile, from the Posted By card.
    private let onOpenProfile: (@MainActor (String) -> Void)?

    /// Block 3D — preset tip amounts in cents.
    private let tipPresets = [500, 1000, 2000]

    public init(
        viewModel: GigDetailViewModel,
        onBack: @escaping @MainActor () -> Void = {},
        onOpenChat: (@MainActor (InboxConversationDestination) -> Void)? = nil,
        onOpenProfile: (@MainActor (String) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        self.onOpenChat = onOpenChat
        self.onOpenProfile = onOpenProfile
    }

    public var body: some View {
        ScrollViewReader { proxy in
            TransactionalDetailShell(
                state: viewModel.displayState,
                overflowItems: overflowItems,
                topBarAccessory: topBarAccessories,
                onBack: onBack,
                onPrimaryAction: {
                    if viewModel.leadsToDiscussion {
                        openTalk()
                    } else if viewModel.answersBelow {
                        withAnimation { proxy.scrollTo("yourBid", anchor: .center) }
                    } else {
                        presentPrimaryAction()
                    }
                },
                onSecondaryAction: { openChat() },
                onQuietAction: {
                    if viewModel.leadsToDiscussion {
                        deals.asksToBid = true
                    } else if let start = viewModel.talkStart {
                        deals.beginning = .first(start, gigId: viewModel.gigId)
                    } else if viewModel.usesScope {
                        deals.form = viewModel.formTarget(.suggest)
                    } else {
                        namedPrice = .suggestion
                    }
                },
                onRetry: { Task { await viewModel.load() } },
                onOpenCounterparty: onOpenProfile,
                onMessageCounterparty: { openChat() },
                scrollFooter: { lifecycleFooter }
            )
            .leadsWith {
                if newTimeIsAsked { newTimeCard.padding(.bottom, Spacing.s4) }
                bookingCard
                payoutSetupCard
            }
        }
        // Offers are on this page. Editing needs the poster’s form.
        .modifier(TaskInsights(path: $insights, own: ["see_offers": { _ in }]) {
            await viewModel.refreshSilently()
        })
        .safeAreaInset(edge: .bottom) {
            if viewModel.stopRecovery.available {
                Button("Task action status") { presentSavedStop() }
                    .buttonStyle(.bordered)
                    .padding(.horizontal)
                    .padding(.vertical, Spacing.s2)
                    .frame(maxWidth: .infinity)
                    .background(Theme.Color.appSurface)
                    .accessibilityIdentifier("gigDetail.stopRecovery")
            }
        }
        .onChange(of: viewModel.assignmentIdentityChanged) { _, changed in
            if changed { viewModel.retireAssignment() }
        }
        .onChange(of: assignmentScene, initial: true) { _, phase in
            if phase == .active {
                if viewModel.resumeAssignment() { Task { await viewModel.load() } }
            } else {
                viewModel.suspendAssignment()
            }
        }
        .onChange(of: viewModel.proofSession) { _, _ in
            discardProof = false
            deliveryTarget = nil
            runningLateTarget = nil
        }
        .task {
            if assignmentScene == .active { _ = viewModel.resumeAssignment() }
            // Back from a page it opened, it stands where it was and only looks for what changed.
            if hasLoaded, viewModel.usesScope { await viewModel.refreshSilently() } else { await viewModel.load() }
            hasLoaded = true
            viewModel.startRealtime()
            await viewModel.prepareRetainedTip()
        }
        .onDisappear {
            viewModel.suspendAssignment()
            viewModel.stopRealtime()
            viewModel.retireDeliveryProof()
            authorizationLifetime?.retire()
            stopLifetime?.retire()
        }
        .sendsInChat($sendingInChat)
        .hearsSaved { viewModel.heard($0) }
        .sheet(item: $bidSheetTarget) { target in
            EditBidSheetView(
                target: target,
                onSubmit: { draft in
                    // `target.bidId != nil` ⇒ the viewer already has a bid
                    // here, so this is a PUT update rather than a new POST.
                    let ok = target.isEditing
                        ? await viewModel.updateViewerBid(
                            amount: draft.amount,
                            message: draft.message,
                            proposedTime: draft.proposedTime,
                            failure: bidFailure
                        )
                        : await viewModel.placeBid(
                            amount: draft.amount,
                            message: draft.message,
                            proposedTime: draft.proposedTime,
                            failure: bidFailure
                        )
                    if ok {
                        bidSheetTarget = nil
                        toast = ToastMessage(
                            text: target.isEditing ? "Bid updated." : target.isQuote ? "Quote sent." : "Bid submitted.",
                            kind: .success
                        )
                    }
                    return ok
                },
                onCancel: { bidSheetTarget = nil },
                onSetUpPayouts: {
                    // "Go to Wallet" after a `payout_onboarding_required` refusal.
                    bidSheetTarget = nil
                    DeepLinkRouter.shared.handle(path: "/settings/payments")
                },
                failure: bidFailure
            )
            .presentationDetentsFittingContentOnIPad([.large])
        }
        .sheet(item: $deliveryTarget, onDismiss: { viewModel.retireDeliveryProof() }, content: { target in
            let hidden = assignmentScene != .active || target.id != viewModel.proofSession
                || viewModel.assignmentPending || viewModel.assignmentIdentityChanged
            DeliveryProofSheetView(
                target: target,
                onSubmit: { photos, note in
                    guard target.id == viewModel.proofSession, assignmentScene == .active else { return false }
                    return await viewModel.submitDeliveryProof(photos: photos, note: note)
                },
                onDismiss: { viewModel.retireDeliveryProof()
                    deliveryTarget = nil
                },
                failureMessage: { viewModel.deliveryProofFailureMessage }
            )
            .disabled(hidden)
            .accessibilityHidden(hidden)
            .opacity(hidden ? 0 : 1)
            .overlay {
                if hidden { assignmentCheck }
            }
        })
        .sheet(item: $runningLateTarget) { runningLateSheet($0) }
        .sheet(isPresented: $showTipSheet) { tipSheet }
        .sheet(item: $refundTarget, onDismiss: { Task { await viewModel.refreshAfterRefund() } }, content: { target in
            GigRefundView(model: target)
                // A card sized for this short form in the middle of an iPad window (the height is set: a Form or stack
                // doesn't pass its content's height to the card); the full sheet on phones, as before.
                .cardIdealHeight(520)
                .presentationDetentsFittingContentOnIPad([.large])
        })
        .sheet(
            item: $authorizationTarget,
            onDismiss: {
                authorizationLifetime?.retire()
                authorizationLifetime = nil
                Task { await viewModel.refreshAfterRefund() }
            },
            content: { target in
                GigAssignedAuthorizationView(model: target)
                    // A card sized for this short form in the middle of an iPad window (the height is set: a Form or stack
                    // doesn't pass its content's height to the card); the full sheet on phones, as before.
                    .cardIdealHeight(380)
                    .presentationDetentsFittingContentOnIPad([.large])
            }
        )
        .sheet(
            item: $stopTarget,
            onDismiss: {
                stopLifetime?.retire()
                stopLifetime = nil
                viewModel.stopRecovery.refresh()
                Task { await viewModel.refreshAfterRefund() }
            },
            content: { target in
                GigStopView(
                    model: target,
                    hasPostersPrice: viewModel.hasPostersPrice,
                    booking: viewModel.booking,
                    isPrivateVisit: viewModel.rawGig?.words?.privateVisit == true
                )
                // A card sized for this short form in the middle of an iPad window (the height is set: a Form or stack
                // doesn't pass its content's height to the card); the full sheet on phones, as before.
                .cardIdealHeight(540)
                .presentationDetentsFittingContentOnIPad([.large])
            }
        )
        .modifier(GigDealSheets(viewModel: viewModel, pages: $deals, toast: $toast, onOpenProfile: onOpenProfile))
        .modifier(GigSetPriceSheets(
            viewModel: viewModel,
            namedPrice: $namedPrice,
            newPriceToAgree: $newPriceToAgree,
            showPayoutPrompt: $showPayoutPrompt,
            payoutMessage: bidFailure.message,
            toast: $toast,
            onAgree: agreeToNewPrice
        ))
        .modifier(GigLifecycleSheets(
            viewModel: viewModel,
            counterTarget: $counterTarget,
            showReportSheet: $showReportSheet,
            showNoShowSheet: $showNoShowSheet,
            reviewTarget: $reviewTarget,
            showChangeOrderSheet: $showChangeOrderSheet,
            showRescheduleSheet: $showRescheduleSheet,
            toast: $toast
        ))
        .modifier(GigStepSheets(
            viewModel: viewModel,
            isEnding: $isEnding,
            isReportingProblem: $isReportingProblem,
            pickToHold: $pickToHold,
            toast: $toast
        ) { bid in Task { await acceptBid(bid) } })
        .confirmationDialog(
            completionPrompt?.title ?? "",
            isPresented: Binding(
                get: { completionPrompt != nil },
                set: { if !$0 { completionPrompt = nil } }
            ),
            titleVisibility: .visible,
            presenting: completionPrompt
        ) { prompt in
            Button(prompt.confirmLabel) { confirmCompletion() }
            Button("Not yet", role: .cancel) { completionPrompt = nil }
        } message: { prompt in
            Text(prompt.message)
        }
        .onChange(of: listedFacts) { old, new in
            if old != nil, new != nil { besideList?.itemChanged() }
        }
        .overlay(alignment: .bottom) { toastOverlay }
        .overlay(alignment: .top) { tipMarkers }
        .onChange(of: viewModel.tipStatus) { _, status in handleTip(status) }
        // "Share this task to the feed" — RN opens the same
        // PostTargetPicker + composer the Pulse tab uses, prefilled with
        // the task and carrying `refTaskId` (`gig/[id].tsx:1474-1481`).
        .fullScreenCover(item: $shareToFeedTarget) { share in
            PulseComposeFlowView(
                taskShare: share,
                onCancel: { shareToFeedTarget = nil },
                onPosted: { _ in
                    shareToFeedTarget = nil
                    toast = ToastMessage(text: "Shared to the feed.", kind: .success)
                }
            )
            .readableColumn()
        }
    }

    /// What My bids, My tasks and My offers show of this task: a change here (a bid placed or taken back, one accepted, a new
    /// time or price, the work confirmed) reads the rows beside it again.
    private var listedFacts: [String?]? {
        guard hasLoaded, let gig = viewModel.rawGig else { return nil }
        let bid = viewModel.viewerBid
        let mine = [bid?.status, bid?.counterStatus, bid?.bidAmount.map { String($0) }]
        let facts = [gig.title, gig.status, gig.price.map { String($0) }, gig.scheduledStart, gig.ownerConfirmedAt]
        return facts + mine + viewModel.ownerBids.flatMap { [$0.id, $0.status, $0.counterStatus] }
    }

    // MARK: - Share live status / share to feed

    /// Mint a 24h public status link and copy it to the pasteboard.
    /// Mirrors RN's `ETATracker` "Share Status" button, which copies and
    /// never opens the system share sheet.
    private func shareLiveStatus() {
        Task {
            switch await viewModel.shareLiveStatus() {
            case let .succeeded(url):
                SensitivePasteboard.copy(url)
                toast = ToastMessage(
                    text: "Live status link copied — it expires in 24 hours.",
                    kind: .success
                )
            case let .failed(message):
                toast = ToastMessage(text: message, kind: .error)
            }
        }
    }

    /// Open the Pulse composer prefilled with this task.
    private func presentShareToFeed() {
        guard let gig = viewModel.rawGig else { return }
        shareToFeedTarget = PulseTaskShare(
            taskId: gig.id,
            title: gig.title,
            body: PulseTaskShare.composeBody(
                title: gig.title,
                price: gig.price,
                description: gig.description,
                shareURL: viewModel.shareURL.absoluteString
            )
        )
    }

    /// Reject (or Pass) and Withdraw counter ask at the bid's own buttons.
    private func bidQuestions(_ bid: GigBidDTO) -> some View {
        let place = DialogPlace.button(bid.id)
        return Color.clear
            .confirmationDialog(
                isSetPrice ? "Pass on this offer?" : "Reject this bid?",
                isPresented: place.isPresented($rejectCandidate),
                titleVisibility: .visible
            ) {
                Button(isSetPrice ? "Pass" : "Reject bid", role: .destructive) { confirmReject() }
                Button(isSetPrice ? "Keep it" : "Keep bid", role: .cancel) { rejectCandidate = nil }
            } message: {
                Text(isSetPrice ? "We'll tell them." : "The bidder is notified and can't be selected afterwards.")
            }
            // RN copy verbatim (`OffersPanel.tsx:178`).
            .confirmationDialog(
                "Withdraw counter-offer?",
                isPresented: place.isPresented($withdrawCounterCandidate),
                titleVisibility: .visible
            ) {
                Button("Withdraw", role: .destructive) { confirmWithdrawCounter() }
                Button("Keep counter", role: .cancel) { withdrawCounterCandidate = nil }
            } message: {
                Text("The bid will revert to its original amount.")
            }
    }

    // MARK: - Lifecycle footer (Phase 5 / 5b)

    /// Owner bids panel → active-task panel → changes card → payment
    /// card → review CTA → Q&A.
    @ViewBuilder private var lifecycleFooter: some View {
        if case .loaded = viewModel.state {
            blockedCard
            // Launch cut #4 (Open gigs): the bids panels and task Q&A are
            // hidden; the lifecycle panels below stay.
            if viewModel.comparesBids { GigCompareEntry(viewModel: viewModel, pages: $deals) { toast = ToastMessage(text: $0, kind: $1) } }
            if viewModel.showOwnerBidsPanel, LaunchFeatures.openGigs {
                GigOwnerBidsPanel(
                    bids: viewModel.ownerBids,
                    inFlightBidId: viewModel.bidActionInFlight,
                    onAccept: { bid in
                        // What a bid leaves out is read before a yes: Compare bids has it.
                        if viewModel.comparesBids, bid.status?.lowercased() == "pending" {
                            deals.comparing = GigComparing(bidId: bid.id)
                        } else if bid.status?.lowercased() == "pending", (bid.bidAmount ?? 0) > 0 {
                            pickToHold = bid
                        } else {
                            Task { await acceptBid(bid) }
                        }
                    },
                    onCounter: { bid in
                        if deals.discusses(bid.id) {
                            // Its terms are discussed on Compare bids: a change by message would end that.
                            deals.comparing = GigComparing(bidId: bid.id)
                        } else if viewModel.usesScope {
                            deals.asking = bid
                        } else {
                            counterTarget = GigCounterSheetTarget(id: bid.id, bid: bid)
                        }
                    },
                    onReject: { bid in rejectCandidate = bid },
                    onWithdrawCounter: { bid in withdrawCounterCandidate = bid },
                    bidDialogs: { AnyView(bidQuestions($0)) },
                    onCancelPayment: { bid in Task { await cancelBidPayment(bid) } },
                    rankings: viewModel.offerRankings,
                    readError: viewModel.ownerBidsReadError,
                    onRetry: { Task { await viewModel.retryOwnerBids() } },
                    isRefreshing: viewModel.ownerBidsRefreshing,
                    style: viewModel.priceStyle,
                    comparesBids: viewModel.comparesBids,
                    compared: deals.compared
                )
            }
            if LaunchFeatures.openGigs, viewModel.viewerIsOwner {
                GigTaskInquiry(detail: viewModel, onOpenChat: onOpenChat)
            }
            // Urgent / starts-asap live stepper (RN `ActiveTaskPanel`).
            if viewModel.showFulfillmentPanel {
                GigFulfillmentPanel(
                    status: viewModel.fulfillmentStatus,
                    etaLabel: viewModel.fulfillmentEtaLabel,
                    nextAction: viewModel.nextFulfillmentAction,
                    isBusy: viewModel.fulfillmentActionInFlight
                ) { status in
                    Task {
                        await runToasting(success: "Status updated.") {
                            await viewModel.advanceFulfillment(to: status)
                        }
                    }
                }
            }
            if let talk = viewModel.helperTalk, LaunchFeatures.openGigs {
                GigHelperTalk(talk: talk, hasBid: viewModel.viewerCanEditBid) { openTalk() }
            }
            // Bidder side — on a set price, where the viewer's offer stands;
            // elsewhere "Your bid" with Update / Withdraw and, while a
            // counter-offer is live, Accept / Decline.
            if let note = viewModel.viewerOfferNote, LaunchFeatures.openGigs {
                GigViewerOfferPanel(
                    viewModel: viewModel,
                    note: note,
                    onAnswer: { deals.form = viewModel.formTarget($0) },
                    onToast: { message, isError in
                        toast = ToastMessage(text: message, kind: isError ? .error : .success)
                    }
                )
            } else if viewModel.showViewerBidPanel, LaunchFeatures.openGigs {
                GigViewerBidPanel(
                    viewModel: viewModel,
                    onEditBid: { presentUpdateBidSheet() },
                    onToast: { message, isError in
                        toast = ToastMessage(text: message, kind: isError ? .error : .success)
                    }
                )
                .id("yourBid")
            }
            if viewModel.viewerIsOwner, viewModel.rawGig?.status?.lowercased() == "open" {
                BusinessesMayAnswer(margins: EdgeInsets(top: Spacing.s4, leading: Spacing.s5, bottom: 0, trailing: Spacing.s5))
            }
            if let note = viewModel.needNowNote {
                GigNoteCard(title: "Need now", text: note, identifier: "gigDetail.needNow") {}
            }
            activePanel
            // While one waits for its answer it stands at the top of the page.
            if !newTimeIsAsked { newTimeCard }
            endingCard
            GigCasesSection(viewModel: viewModel, toast: $toast)
            if let stage = viewModel.newPriceStage {
                GigNewPriceCard(
                    viewModel: viewModel,
                    stage: stage,
                    onAsk: { namedPrice = .newTotal },
                    onTakeBack: { order in
                        Task { await runToasting(success: "You took it back.") { await viewModel.withdrawChangeOrder(orderId: order.id) } }
                    },
                    onLeave: { presentStop(.workerRelease, reason: .biggerThanDescribed) },
                    onAgree: { newPriceToAgree = $0 },
                    onKeep: { order in
                        let kept = "You're keeping it at \(GigOwnerBidsPanel.amountLabel(viewModel.rawGig?.price ?? 0))."
                        Task { await runToasting(success: kept) { await viewModel.rejectChangeOrder(orderId: order.id) } }
                    }
                )
            }
            if viewModel.showChangesSection {
                GigChangesCard(
                    orders: viewModel.listedChangeOrders,
                    inFlightOrderId: viewModel.changeOrderActionInFlight,
                    priceChangeUnavailableReason: viewModel.priceChangeUnavailableReason,
                    isOwnOrder: { viewModel.isOwnChangeOrder($0) },
                    onApprove: { order in
                        Task { await runToasting(success: "Change approved.") { await viewModel.approveChangeOrder(orderId: order.id) } }
                    },
                    onReject: { order in
                        Task { await runToasting(success: "Change rejected.") { await viewModel.rejectChangeOrder(orderId: order.id) } }
                    },
                    onWithdraw: { order in
                        Task { await runToasting(success: "Change withdrawn.") { await viewModel.withdrawChangeOrder(orderId: order.id) } }
                    },
                    onPropose: { showChangeOrderSheet = true }
                )
            }
            if viewModel.showPaymentCard, let payment = viewModel.payment {
                GigPaymentCard(payment: payment, stateInfo: viewModel.paymentStateInfo)
                if viewModel.canOpenAssignedAuthorization { authorizationButton(payment) }
                if viewModel.canOpenRefunds {
                    Button { refundTarget = viewModel.makeRefundViewModel() } label: {
                        Text("Refunds and hold releases")
                            .font(.system(size: 15, weight: .semibold))
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .pointerHighlight(outset: Spacing.s2)
                    }
                    .accessibilityIdentifier("gigDetail.refunds")
                }
            }
            if viewModel.showReviewSection {
                GigReviewSection(
                    reviewSubmitted: viewModel.reviewSubmitted,
                    revieweeName: viewModel.pendingReview?.revieweeName,
                    onLeaveReview: presentReviewSheet
                )
            }
            if viewModel.isCompletedWorker, !gigPromptDismissed {
                if showWorkerBusinessPrompt {
                    workerBusinessPromptCard
                } else {
                    Color.clear
                        .frame(height: 0)
                        .task {
                            if let res = try? await APIClient.shared.request(
                                BusinessMapEndpoints.ownerPrompt(),
                                as: BusinessOwnerPromptResponse.self
                            ), res.showGigPrompt {
                                showWorkerBusinessPrompt = true
                            }
                        }
                }
            }
            if viewModel.isCompletedOwner {
                BookAgainEntry(gigId: viewModel.gigId)
                FinishedJobHomeSave(
                    job: .task(id: viewModel.gigId),
                    margins: EdgeInsets(top: 22, leading: Spacing.s5, bottom: 0, trailing: Spacing.s5)
                )
                ownerInviteWorkerCard
                GigRepeatVisitPreview(detail: viewModel)
            }
            if LaunchFeatures.openGigs {
                GigQuestionsSection(viewModel: viewModel) { message in
                    toast = ToastMessage(text: message, kind: .error)
                }
            }
        }
    }

    /// Whoever blocked the other side: the way out of a task they still share.
    @ViewBuilder private var blockedCard: some View {
        if let blocked = viewModel.rawGig?.words?.blocked {
            GigBlockedCard(blocked: blocked) { step in
                switch step {
                case "end": isEnding = true
                case "leave": presentStop(.workerRelease)
                default: presentStop(.cancel)
                }
            }
        }
    }

    @ViewBuilder private var activePanel: some View {
        if let phase = viewModel.activePhase, viewModel.showActivePanel {
            let target = viewModel.workerAckTarget
            GigActiveTaskPanel(
                phase: phase,
                showWorkerAck: target != nil && viewModel.showWorkerAck,
                canStartTask: viewModel.canStartTask,
                canConfirmCompletion: viewModel.canConfirmCompletion,
                confirmingCompletion: viewModel.confirmingCompletion,
                noShowEligible: viewModel.noShowEligible,
                runningLateLabel: viewModel.runningLateLabel,
                canReportRunningLate: target != nil && viewModel.canReportRunningLate,
                // Its card has it, first on the page.
                canReleaseAssignment: viewModel.canReleaseAssignment && viewModel.booking?.cancel == nil,
                canRemindWorker: viewModel.canRemindWorker,
                reminderCooldownEnds: viewModel.workerReminderCooldownEnds,
                confirmNote: viewModel.rawGig?.words?.confirmNote,
                moneyLines: [viewModel.payoutLine, viewModel.helperPayment?.holdNote].compactMap { $0 },
                problemIsReported: viewModel.problemIsReported,
                onWorkerAck: {
                    guard let target, assignmentScene == .active else { return }
                    Task { await runToasting(success: "Your update was saved.") { await viewModel.sendWorkerAck(target) } }
                },
                onStartTask: { startTask() },
                onConfirmCompletion: { completionPrompt = viewModel.completionConfirmation() },
                onReportNoShow: { showNoShowSheet = true },
                onRunningLate: { runningLateTarget = target },
                onCantMakeIt: { presentStop(.workerRelease) },
                onRemindWorker: { Task { await remindWorker() } },
                onReportProblem: reportsProblem,
                onEndTask: suggestsEnding
            )
        }
    }

    private var reportsProblem: (@MainActor () -> Void)? {
        guard viewModel.canReportProblem else { return nil }
        return { isReportingProblem = true }
    }

    private var suggestsEnding: (@MainActor () -> Void)? {
        guard viewModel.rawGig?.words?.ending?.allows("ask") == true else { return nil }
        return { isEnding = true }
    }

    /// Booked by Pantopus itself: it stands first for both of them, with the way out.
    @ViewBuilder private var bookingCard: some View {
        if let booking = viewModel.booking {
            BookedByItselfCard(gigId: viewModel.gigId, booking: booking, badge: viewModel.viewerBid?.badge, zone: viewModel.taskZone) {
                presentStop(viewModel.viewerIsOwner ? .reopenBidding : .workerRelease)
            }
            .padding(.horizontal, Spacing.s5)
            .padding(.bottom, Spacing.s4)
            .task(id: booking.nextChange) { await viewModel.readWhenBookingChanges() }
        }
    }

    private var newTimeIsAsked: Bool {
        viewModel.rawGig?.words?.newTime?.state == "asked"
    }

    @ViewBuilder private var newTimeCard: some View {
        if let newTime = viewModel.rawGig?.words?.newTime {
            GigNewTimeCard(newTime: newTime, onSuggest: { showRescheduleSheet = true }, onAnswer: { answer in
                let outcome = await viewModel.answerNewTime(answer)
                if case .done = outcome { toast = ToastMessage(text: GigDetailViewModel.newTimeWords(answer), kind: .success) }
                return outcome
            })
        }
    }

    /// Picked for a paid task, and no bank account yet.
    @ViewBuilder private var payoutSetupCard: some View {
        if let setup = viewModel.rawGig?.words?.payoutSetup {
            PayoutSetupCard(setup: setup, gigId: viewModel.gigId) { isReady in
                if isReady { toast = ToastMessage(text: "Your bank account is added.", kind: .success) }
                await viewModel.refreshSilently()
            }
            .padding(.horizontal, Spacing.s5)
            .padding(.top, Spacing.s4)
            .padding(.bottom, Spacing.s4)
        }
    }

    @ViewBuilder private var endingCard: some View {
        if let ending = viewModel.rawGig?.words?.ending {
            GigEndingCard(ending: ending) { answer in
                let outcome = await viewModel.answerEnding(answer)
                if case let .done(over) = outcome {
                    toast = ToastMessage(text: GigDetailViewModel.answeredWords(answer, over: over), kind: .success)
                }
                return outcome
            }
        }
    }

    /// The first hold as a quiet link; an amount that has to be held again as the page's next step.
    @ViewBuilder private func authorizationButton(_ payment: GigPaymentDTO) -> some View {
        let open: @MainActor () -> Void = {
            authorizationLifetime = viewModel.makeAssignedAuthorizationViewModel()
            authorizationTarget = authorizationLifetime
        }
        if let again = payment.holdAgain {
            let amount = GigPaymentCard.centsLabel(payment.amountTotal ?? 0)
            GigNoteButton(
                title: again == "renew" ? "Renew the hold" : "Hold \(amount) again",
                identifier: "gigDetail.holdAgain",
                action: open
            )
            .padding(.horizontal, Spacing.s5)
            .padding(.top, Spacing.s2)
        } else {
            Button(action: open) { Text("Payment authorization").pointerHighlight(outset: Spacing.s2) }
                .accessibilityIdentifier("gigDetail.authorization")
        }
    }

    private var workerBusinessPromptCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.store, size: 20, strokeWidth: 2, color: Theme.Color.primaryTint)
                    .padding(Spacing.s2)
                    .background(RoundedRectangle(cornerRadius: Radii.md).fill(Theme.Color.primary50))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Offer this to more people nearby?")
                        .pulseFont(sized: 15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    Text("Create your free Pantopus business page in 60 seconds so people nearby can find and hire you.")
                        .pulseFont(sized: 13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: 0)
                Button {
                    gigPromptDismissed = true
                    UserDefaults.standard.set(true, forKey: "pantopus.wave4.gigPromptDismissed")
                } label: {
                    Icon(.x, size: 16, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                        .pointerHighlight(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss")
            }
            Button {
                DeepLinkRouter.shared.handle(path: "/businesses/new")
            } label: {
                Text("Create free business page")
                    .pulseFont(sized: 14, weight: .semibold)
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Spacing.s2)
                    .background(RoundedRectangle(cornerRadius: Radii.md).fill(Theme.Color.primarySolid))
                    .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
        }
        .padding(Spacing.s4)
        .background(RoundedRectangle(cornerRadius: Radii.lg).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder, lineWidth: 1))
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityIdentifier("gigDetail.workerBusinessPrompt")
    }

    private var ownerInviteWorkerCard: some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Loved their work?")
                    .pulseFont(sized: 14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text("Send them a free link to list their services on Pantopus.")
                    .pulseFont(sized: 12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: 0)
            Button { invitingWorker = true } label: {
                Text("Invite")
                    .pulseFont(sized: 13, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryTint)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s2)
                    .background(RoundedRectangle(cornerRadius: Radii.md).fill(Theme.Color.primary50))
                    .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .systemShareSheet(isPresented: $invitingWorker, detents: [.medium, .large]) {
                BusinessMapOpen.inviteText(name: viewModel.pendingReview?.revieweeName ?? "").map { [$0] } ?? []
            }
        }
        .padding(Spacing.s4)
        .background(RoundedRectangle(cornerRadius: Radii.lg).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder, lineWidth: 1))
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityIdentifier("gigDetail.ownerInviteWorker")
    }

    private func presentSavedStop() {
        stopLifetime = viewModel.stopRecovery.makeRecoveryModel()
        stopTarget = stopLifetime
        if stopTarget == nil { viewModel.stopRecovery.refresh() }
    }

    private func presentStop(_ action: GigStopAction, reason: GigStopReason? = nil) {
        stopLifetime = viewModel.makeStopViewModel(action: action)
        stopLifetime?.openingReason = reason
        stopTarget = stopLifetime
        if stopTarget == nil { toast = ToastMessage(text: "Reopen this task in your current session to continue.", kind: .error) }
    }

    /// Run a `String?`-error VM action, toasting either way.
    private func runToasting(success: String, _ action: () async -> String?) async {
        if let error = await action() {
            toast = ToastMessage(text: error, kind: .error)
        } else {
            toast = ToastMessage(text: success, kind: .success)
        }
    }

    private var isSetPrice: Bool {
        viewModel.priceStyle == .setPrice
    }

    private func acceptBid(_ bid: GigBidDTO) async {
        await showOutcome(viewModel.acceptBid(bidId: bid.id), picked: bid.bidder?.resolvedDisplayName)
    }

    /// The poster's yes to a new price: the first amount goes back, then the usual accept and payment step.
    private func agreeToNewPrice(_ order: GigChangeOrderDTO) {
        Task {
            guard let outcome = await viewModel.agreeToNewPrice(orderId: order.id) else { return }
            showOutcome(outcome, picked: order.requester?.resolvedDisplayName)
        }
    }

    private func showOutcome(_ outcome: GigDetailViewModel.BidAcceptOutcome, picked name: String?) {
        switch outcome {
        case .accepted:
            toast = ToastMessage(
                text: viewModel.hasPostersPrice ? "You picked \(name ?? "them")." : "Bid accepted — task assigned.", kind: .success
            )
        case .canceled:
            toast = ToastMessage(text: "Payment canceled.", kind: .error)
        case let .failed(message):
            toast = ToastMessage(text: message, kind: .error)
        }
    }

    private func cancelBidPayment(_ bid: GigBidDTO) async {
        switch await viewModel.cancelBidAcceptance(bidId: bid.id) {
        case .canceled: toast = ToastMessage(text: "Payment setup canceled.", kind: .success)
        case .accepted:
            toast = ToastMessage(
                text: viewModel.hasPostersPrice ? "They're already picked." : "Bid acceptance already confirmed.", kind: .success
            )
        case let .failed(message): toast = ToastMessage(text: message, kind: .error)
        }
    }

    /// Poster's "Remind worker" nudge. The server owns the cooldown, so
    /// both outcomes are toasted verbatim from the view-model.
    private func remindWorker() async {
        switch await viewModel.remindWorker() {
        case let .success(message):
            toast = ToastMessage(text: message, kind: .success)
        case let .failure(message):
            toast = ToastMessage(text: message, kind: .error)
        }
    }

    private func confirmCompletion() {
        completionPrompt = nil
        Task {
            switch await viewModel.confirmCompletion() {
            case .confirmed: toast = ToastMessage(text: "Completion confirmed.", kind: .success)
            case let .failed(message): toast = ToastMessage(text: message, kind: .error)
            case .ignored: break
            }
        }
    }

    private func confirmReject() {
        guard let bid = rejectCandidate else { return }
        rejectCandidate = nil
        let done = isSetPrice ? "You passed on their offer." : "Bid rejected."
        Task { await runToasting(success: done) { await viewModel.rejectBid(bidId: bid.id) } }
    }

    private func confirmWithdrawCounter() {
        guard let bid = withdrawCounterCandidate else { return }
        withdrawCounterCandidate = nil
        Task {
            await runToasting(success: "Counter-offer withdrawn.") {
                await viewModel.withdrawCounter(bidId: bid.id)
            }
        }
    }

    private func presentReviewSheet() {
        guard let gig = viewModel.rawGig else { return }
        reviewTarget = LeaveReviewSheetTarget(
            id: "review-\(gig.id)",
            gigId: gig.id,
            revieweeId: viewModel.pendingReview?.revieweeId ?? "",
            gigTitle: gig.title,
            revieweeName: viewModel.pendingReview?.revieweeName
        )
    }

    // MARK: - Top bar (share + bookmark) & overflow

    /// Share (universal link) + bookmark toggle. Hidden until loaded.
    private var topBarAccessories: AnyView? {
        // Launch cut #4 (Open gigs): task share links and bookmarks are hidden.
        guard case .loaded = viewModel.state, LaunchFeatures.openGigs else { return nil }
        return AnyView(
            HStack(spacing: Spacing.s1) {
                ShareLink(item: viewModel.shareURL) {
                    Icon(.share, size: 18, strokeWidth: 2, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Share task")
                .accessibilityIdentifier("gigDetail.share")
                Button {
                    let saving = !viewModel.isSaved
                    Task {
                        let ok = await viewModel.toggleSave()
                        toastOpensSaved = ok && saving
                        toast = if ok {
                            ToastMessage(text: saving ? "Saved." : "Removed from Saved.", kind: saving ? .success : .neutral)
                        } else {
                            ToastMessage(
                                text: saving ? "Couldn't save this task. Try again." : "Couldn't take it off Saved. Try again.",
                                kind: .error
                            )
                        }
                    }
                } label: {
                    Icon(
                        .bookmark,
                        size: 18,
                        strokeWidth: 2,
                        color: viewModel.isSaved ? Theme.Color.primaryInk : Theme.Color.appText
                    )
                    .frame(width: 36, height: 36)
                    .contentShape(Rectangle())
                    .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel(viewModel.isSaved ? "Saved — tap to unsave" : "Save task")
                .accessibilityIdentifier("gigDetail.save")
            }
        )
    }

    /// Report (everyone) + Cancel task (owner of a live gig).
    private var overflowItems: [ContentDetailOverflowItem] {
        guard case .loaded = viewModel.state else { return [] }
        var items = [
            ContentDetailOverflowItem(label: "Send in a chat", icon: .send, identifier: "gigDetail.sendInChat") {
                sendingInChat = ChatItemRef(kind: "task", id: viewModel.gigId)
            },
            ContentDetailOverflowItem(
                label: "Share to feed",
                icon: .megaphone,
                identifier: "gigDetail.shareToFeed"
            ) {
                presentShareToFeed()
            },
            ContentDetailOverflowItem(label: "Report task", icon: .flag, identifier: "gigDetail.report") {
                showReportSheet = true
            }
        ]
        if LaunchFeatures.openGigs, let path = viewModel.insightsPath {
            items.insert(
                ContentDetailOverflowItem(label: "View insights", icon: .barChart3, identifier: "gigDetail.insights") {
                    insights = InsightsPath(path: path)
                },
                at: 0
            )
        }
        // Launch cut #4 (Open gigs): advertising a task, in the feed or a chat, is hidden.
        if !LaunchFeatures.openGigs { items.removeAll { ["gigDetail.shareToFeed", "gigDetail.sendInChat"].contains($0.identifier) } }
        if viewModel.canShareLiveStatus {
            items.insert(
                ContentDetailOverflowItem(
                    label: "Share live status",
                    icon: .navigation,
                    identifier: "gigDetail.shareLiveStatus"
                ) {
                    shareLiveStatus()
                },
                at: 0
            )
        }
        // Launch cut #4 (Open gigs): "Replace worker" reopens bidding.
        if viewModel.canReplaceWorker, LaunchFeatures.openGigs, viewModel.booking?.cancel == nil {
            items.append(
                ContentDetailOverflowItem(
                    label: "Replace worker",
                    icon: .refreshCw,
                    identifier: "gigDetail.replaceWorker",
                    role: .destructive
                ) {
                    presentStop(.reopenBidding)
                }
            )
        }
        // All terminal task actions enter the same current-term recovery sheet.
        if viewModel.canCloseTask {
            items.append(
                ContentDetailOverflowItem(
                    label: "Close task",
                    icon: .trash2,
                    identifier: "gigDetail.close",
                    role: .destructive
                ) {
                    presentStop(.close)
                }
            )
        }
        if viewModel.canSuggestNewTime {
            items.append(ContentDetailOverflowItem(label: "Suggest a new time", icon: .calendar, identifier: "gigDetail.reschedule") {
                showRescheduleSheet = true
            })
        }
        if viewModel.canCancelTask {
            items.append(
                ContentDetailOverflowItem(
                    label: "Cancel task",
                    icon: .ban,
                    identifier: "gigDetail.cancel",
                    role: .destructive
                ) {
                    presentStop(.cancel)
                }
            )
        }
        return items
    }

    // MARK: - Tip (Block 3D)

    private var tipSheet: some View {
        VStack(spacing: Spacing.s4) {
            Icon(.handCoins, size: 32, color: Theme.Color.primaryInk)
            Text("Send a tip")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(viewModel.tipMessage)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            HStack(spacing: Spacing.s3) {
                ForEach(tipPresets, id: \.self) { cents in
                    Button { selectTip(cents) } label: {
                        Text("$\(cents / 100)")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(maxWidth: .infinity)
                            .frame(height: 48)
                            .background(Theme.Color.primary50)
                            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                            .pointerLift()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("tip.amount.\(cents)")
                    .disabled(!viewModel.mayChooseTip)
                }
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Custom amount")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                HStack(spacing: Spacing.s2) {
                    Text("$")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                    TextField("0.00", text: $tipCustomAmountText)
                        .disabled(viewModel.hasTipOriginal || viewModel.tipBusy)
                        .keyboardType(.decimalPad)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityLabel("Custom tip amount in dollars")
                        .accessibilityIdentifier("tip.amount.customInput")
                }
                .padding(.horizontal, Spacing.s3)
                .frame(height: 48)
                .typesInFieldOnTap()
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
            Button {
                if let cents = customTipCents {
                    selectTip(cents)
                }
            } label: {
                Text(viewModel.hasTipOriginal ? viewModel.tipActionTitle : "Send custom tip")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(customTipCents == nil ? Theme.Color.appTextMuted : Theme.Color.appTextInverse)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(customTipCents == nil ? Theme.Color.appSurfaceSunken : Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift()
            }
            .disabled(customTipCents == nil || (!viewModel.mayChooseTip && !viewModel.mayContinueTip))
            .buttonStyle(.plain)
            .accessibilityIdentifier("tip.amount.customSubmit")
            Button {
                showTipSheet = false
                if viewModel.mayCancelTip { Task { await viewModel.cancelOriginalTip() } }
            } label: {
                Text(viewModel.mayCancelTip ? "Cancel tip" : "Not now").pointerHighlight(outset: Spacing.s2)
            }
            .disabled(viewModel.tipBusy)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .buttonStyle(.plain)
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity)
        .presentationDetentsFittingContentOnIPad([.height(410)])
        .presentationBackground(Theme.Color.appSurface)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tip.amount")
        // The amount is empty again when the sheet opens.
        .keepsTypedWords(!viewModel.hasTipOriginal && !tipCustomAmountText.isEmpty)
        // Esc is "Not now", never "Cancel tip", and no key sends a tip.
        .closesOnEscape("Not Now", enabled: tipSheetClosesByKey) { showTipSheet = false }
        .task {
            await viewModel.prepareTip()
            if let amount = viewModel.tipOriginalAmount { tipCustomAmountText = String(format: "%.2f", Double(amount) / 100) }
        }
    }

    private var tipSheetClosesByKey: Bool {
        !viewModel.mayCancelTip && !viewModel.tipBusy && (viewModel.hasTipOriginal || tipCustomAmountText.isEmpty)
    }

    private var customTipCents: Int? {
        if let amount = viewModel.tipOriginalAmount { return amount }
        let cleaned = tipCustomAmountText
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "$", with: "")
            .replacingOccurrences(of: ",", with: "")
        guard let dollars = Double(cleaned), dollars.isFinite, dollars >= 0.5, dollars <= 999_999.99 else { return nil }
        return max(50, Int((dollars * 100).rounded()))
    }

    /// Zero-size anchors so UI tests can assert each tip stage (+ the
    /// instant-accept affordance, whose button is the shared dock primary).
    @ViewBuilder private var tipMarkers: some View {
        if viewModel.canInstantAccept {
            Color.clear.frame(width: 0, height: 0).accessibilityIdentifier("gigDetail.instantAccept")
        }
        if viewModel.canTip {
            Color.clear.frame(width: 0, height: 0).accessibilityIdentifier("tip.affordance")
        }
        if viewModel.tipStatus == .sending {
            Color.clear.frame(width: 0, height: 0).accessibilityIdentifier("tip.paymentSheet")
        }
        if viewModel.tipStatus == .succeeded {
            Color.clear.frame(width: 0, height: 0).accessibilityIdentifier("tip.success")
        }
    }

    private func selectTip(_ cents: Int) {
        showTipSheet = false
        tipCustomAmountText = ""
        Task { await viewModel.sendTip(amountCents: cents) }
    }

    private func handleTip(_ status: GigDetailViewModel.TipStatus) {
        switch status {
        case .idle, .sending:
            break
        case .succeeded:
            // Keep the .succeeded marker live for tests; the toast fires once.
            toast = ToastMessage(text: "Tip sent — thank you!", kind: .success)
        case .canceled:
            viewModel.clearTipStatus()
        case let .failed(message):
            toast = ToastMessage(text: message, kind: .error)
            viewModel.clearTipStatus()
        }
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast {
            ToastView(message: toast, action: toastOpensSaved ? SavedDoor.toastAction("tasks") : nil)
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: toastOpensSaved ? 6 : 2.5) {
                    self.toast = nil
                    toastOpensSaved = false
                }
                .accessibilityIdentifier("gig-detail-toast")
        }
    }

    /// Dock primary routes to: the tip sheet when the poster can tip a
    /// completed gig (Block 3D); the Delivery Proof sheet for the assigned
    /// worker on an in-progress task; instant accept on `instant_accept`
    /// open gigs; a yes to a set price; the *update*-bid sheet when the
    /// viewer already bid; otherwise the place-bid sheet.
    private func presentPrimaryAction() {
        guard case let .loaded(content) = viewModel.displayState, content.dock.primary.enabled else { return }
        if viewModel.canTip {
            tipCustomAmountText = ""
            showTipSheet = true
        } else if viewModel.canMarkDelivered {
            presentDeliveryProof()
        } else if viewModel.canStartTask {
            startTask()
        } else if viewModel.canInstantAccept {
            acceptNow()
        } else if isSetPrice {
            sayYes()
        } else if viewModel.viewerCanEditBid {
            presentUpdateBidSheet()
        } else {
            presentBidSheet()
        }
    }

    /// Need now: the first person who accepts has it, and reads whether the money is held.
    private func acceptNow() {
        Task {
            if let error = await viewModel.instantAccept() {
                toast = ToastMessage(text: error, kind: .error)
            } else {
                toast = ToastMessage(text: viewModel.needNowNote ?? "You're on the task — it's yours.", kind: .success)
            }
        }
    }

    /// "I'll do it for $40".
    private func sayYes() {
        if viewModel.usesScope { return deals.form = viewModel.formTarget(.yes) }
        bidFailure.clear()
        Task {
            if await viewModel.makeOffer(failure: bidFailure) {
                toast = ToastMessage(text: viewModel.viewerOfferNote ?? "We told them.", kind: .success)
            } else if bidFailure.needsPayoutSetup {
                showPayoutPrompt = true
            } else if let message = bidFailure.message {
                toast = ToastMessage(text: message, kind: .error)
            }
        }
    }

    /// The helper's own discussion of the terms.
    private func openTalk() {
        deals.talking = viewModel.helperTalk.map { GigTalking(talkId: $0.id) }
    }

    private func presentBidSheet() {
        guard let gig = viewModel.rawGig else { return }
        if viewModel.usesScope {
            Task {
                if await viewModel.learnsOfDiscussion() { deals.asksToBid = true } else { deals.form = viewModel.formTarget() }
            }
            return
        }
        viewModel.keepReadKey()
        bidSheetTarget = EditBidSheetTarget(
            id: "new-bid-\(gig.id)",
            gigId: gig.id,
            gigTitle: gig.title,
            bidId: nil,
            isQuote: viewModel.priceStyle == .quotes
        )
    }

    /// The same sheet in edit mode, pre-filled with the viewer's live bid.
    /// `bidId != nil` flips the submit path to `PUT .../bids/:bidId`.
    private func presentUpdateBidSheet() {
        guard let gig = viewModel.rawGig, let bid = viewModel.viewerBid else { return }
        if viewModel.isDiscussing { return deals.asksToBid = true }
        if viewModel.usesScope { return deals.form = viewModel.formTarget() }
        viewModel.keepReadKey()
        bidSheetTarget = EditBidSheetTarget(
            id: "edit-bid-\(bid.id)",
            gigId: gig.id,
            gigTitle: gig.title,
            bidId: bid.id,
            initialAmount: bid.bidAmount,
            initialMessage: bid.message,
            initialProposedTime: bid.proposedTime
        )
    }

    @Environment(\.scenePhase) private var assignmentScene

    @State private var discardProof = false

    @ViewBuilder private var assignmentStatus: some View {
        if case .error = viewModel.state {
            Text("Couldn’t check this assignment.")
            Button("Try again") { Task { await viewModel.load() } }
        } else {
            ProgressView("Checking assignment…")
        }
    }

    private var assignmentCheck: some View {
        VStack(spacing: Spacing.s3) {
            assignmentStatus
            Button("Close", role: .cancel) { discardProof = true }
        }
        .confirmationDialog("Discard the photos and note for this task?", isPresented: $discardProof, titleVisibility: .visible) {
            Button("Discard and close", role: .destructive) {
                viewModel.retireDeliveryProof()
                deliveryTarget = nil
            }
            Button("Keep draft", role: .cancel) {}
        }
    }

    private func runningLateSheet(_ target: GigDetailViewModel.WorkerAckTarget) -> some View {
        let hidden = assignmentScene != .active || target != viewModel.workerAckTarget
            || viewModel.assignmentPending || viewModel.assignmentIdentityChanged || !viewModel.canReportRunningLate
        return GigRunningLateSheet(
            onSubmit: { etaMinutes, note in
                guard target == runningLateTarget, target == viewModel.workerAckTarget, assignmentScene == .active else {
                    return "Check this assignment before sending an update."
                }
                let error = await viewModel.sendWorkerAck(target, etaMinutes: etaMinutes, note: note)
                if error == nil {
                    toast = ToastMessage(text: "Your delay was saved.", kind: .success)
                }
                return error
            },
            onDismiss: { runningLateTarget = nil }
        )
        .disabled(hidden)
        .accessibilityHidden(hidden)
        .opacity(hidden ? 0 : 1)
        .overlay {
            if hidden {
                VStack(spacing: Spacing.s3) {
                    assignmentStatus
                    Button("Back", role: .cancel) { runningLateTarget = nil }
                }
            }
        }
        .onChange(of: viewModel.workerAckTarget, initial: true) { _, current in
            if !viewModel.assignmentPending, current != target { runningLateTarget = nil }
        }
    }

    private func presentDeliveryProof() {
        guard assignmentScene == .active, !viewModel.assignmentPending, viewModel.canMarkDelivered,
              let gig = viewModel.rawGig else { return }
        deliveryTarget = DeliveryProofTarget(
            id: viewModel.proofSession,
            gigId: gig.id,
            gigTitle: gig.title,
            paid: (gig.price ?? 0) > 0,
            photoRequired: gig.words?.photoRequired == true
        )
    }

    /// The assigned worker starts the task, from the dock or the Task progress panel.
    private func startTask() {
        Task {
            switch await viewModel.startTask() {
            case .confirmed: toast = ToastMessage(text: "Task started.", kind: .success)
            case let .failed(message): toast = ToastMessage(text: message, kind: .error)
            case .ignored: break
            }
        }
    }

    private func openChat() {
        Task {
            guard let destination = await viewModel.resolveChatDestination() else {
                if let message = viewModel.chatFailureMessage { toast = ToastMessage(text: message, kind: .error) }
                return
            }
            onOpenChat?(destination)
        }
    }
}

// MARK: - Phase 5 — lifecycle sheets

/// Bundles the counter / report / cancel / no-show / review sheets so
/// `GigDetailView.body` stays readable. All mutations route through the
/// view-model; results surface via the shared toast binding.
private struct GigLifecycleSheets: ViewModifier {
    let viewModel: GigDetailViewModel
    @Binding var counterTarget: GigCounterSheetTarget?
    @Binding var showReportSheet: Bool
    @Binding var showNoShowSheet: Bool
    @Binding var reviewTarget: LeaveReviewSheetTarget?
    @Binding var showChangeOrderSheet: Bool
    @Binding var showRescheduleSheet: Bool
    @Binding var toast: ToastMessage?

    func body(content: Content) -> some View {
        phase5bSheets(phase5Sheets(content))
    }

    /// Phase 5 — counter / report / cancel / no-show / review.
    private func phase5Sheets(_ content: Content) -> some View {
        content
            .sheet(item: $counterTarget) { target in
                GigCounterSheet(
                    target: target,
                    onSubmit: { amount, message in
                        let error = await viewModel.counterBid(
                            bidId: target.bid.id,
                            amount: amount,
                            message: message
                        )
                        if error == nil {
                            toast = ToastMessage(text: "Counter-offer sent.", kind: .success)
                        }
                        return error
                    },
                    onDismiss: { counterTarget = nil }
                )
            }
            .sheet(isPresented: $showReportSheet) {
                GigReportSheet(
                    onSubmit: { reason, details in
                        let result = await viewModel.reportGig(reason: reason, details: details)
                        toast = ToastMessage(text: result.message, kind: result.success ? .success : .error)
                        showReportSheet = false
                    },
                    onDismiss: { showReportSheet = false }
                )
            }
            .sheet(isPresented: $showNoShowSheet) {
                GigNoShowSheet(
                    consequences: viewModel.noShowConsequences,
                    onConfirm: { description in
                        if let error = await viewModel.reportNoShow(description: description) {
                            toast = ToastMessage(text: error, kind: .error)
                        } else {
                            toast = ToastMessage(text: "No-show reported. The task was cancelled.", kind: .success)
                        }
                        showNoShowSheet = false
                    },
                    onDismiss: { showNoShowSheet = false }
                )
            }
            .sheet(item: $reviewTarget) { target in
                LeaveReviewSheetView(
                    target: target,
                    onSubmit: { draft in
                        if let error = await viewModel.submitReview(rating: draft.rating, comment: draft.comment) {
                            toast = ToastMessage(text: error, kind: .error)
                            return false
                        }
                        toast = ToastMessage(text: "Review submitted. Thanks!", kind: .success)
                        reviewTarget = nil
                        return true
                    },
                    onCancel: { reviewTarget = nil }
                )
                .presentationDetentsFittingContentOnIPad([.medium, .large])
            }
    }

    /// Phase 5b — running-late + propose-a-change; Phase 6b — reschedule.
    private func phase5bSheets(_ content: some View) -> some View {
        content
            .sheet(isPresented: $showRescheduleSheet) {
                GigRescheduleSheet(
                    rule: viewModel.rawGig?.words?.newTime?.rule,
                    startsWith: viewModel.newTimeToBeginWith,
                    onSubmit: { newStart, note in
                        if case let .failed(message) = await viewModel.suggestNewTime(newStart, note: note) { return message }
                        toast = ToastMessage(text: "Your suggestion is out.", kind: .success)
                        return nil
                    },
                    onDismiss: { showRescheduleSheet = false }
                )
            }
            .sheet(isPresented: $showChangeOrderSheet) {
                GigChangeOrderSheet(
                    priceChangeUnavailableReason: viewModel.priceChangeUnavailableReason,
                    onSubmit: { type, description, amountChange, timeChangeMinutes in
                        let error = await viewModel.proposeChangeOrder(
                            type: type,
                            description: description,
                            amountChange: amountChange,
                            timeChangeMinutes: timeChangeMinutes
                        )
                        if error == nil {
                            toast = ToastMessage(text: "Change request sent.", kind: .success)
                        }
                        return error
                    },
                    onDismiss: { showChangeOrderSheet = false }
                )
            }
    }
}

//
//  GigSetPriceSections.swift
//  Pantopus
//
//  The task page on a price the poster set (docs/product/gigs-set-prices):
//  the helper's own offer, the line after a Need now accept, the helper's
//  one ask for a new price before starting, and the form both use to name a
//  price. They render in `GigDetailView`'s scroll footer; the view-model
//  owns every request.
//

import SwiftUI

// MARK: - The helper's own offer

/// "You said yes to $40. They have until Thu 9:40 PM to pick."
struct GigViewerOfferPanel: View {
    let viewModel: GigDetailViewModel
    let note: String
    /// Opens the bid form instead, where a yes answers what the job includes (`gig_scope`).
    var onAnswer: (@MainActor (BidFormTarget.Kind) -> Void)?
    /// `(message, isError)` — routed to the host's toast.
    let onToast: @MainActor (String, Bool) -> Void

    @State private var confirmsTakingBack = false
    @State private var failure = EditBidFailure()

    var body: some View {
        GigNoteCard(title: "Your offer", text: byLine == nil ? words : "", identifier: "gigDetail.yourOffer") {
            if let byLine {
                // Who speaks stands first: "I said yes to $70."
                VStack(alignment: .leading, spacing: 3) {
                    WrittenByPantopus(line: byLine)
                    Text(words)
                        .scaledFont(13.5)
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("gigDetail.yourOffer.text")
                }
            }
            DealBadgeLabel(badge: viewModel.viewerBid?.badge)
            GigNotBooked(viewModel: viewModel)
            if viewModel.viewerBidIsOutdated, let onAnswer {
                GigNoteButton(title: "Check your offer", identifier: "gigDetail.yourOffer.check") {
                    onAnswer(viewModel.viewerBid?.isSuggestedPrice == true ? .suggest : .yes)
                }
            }
            if byLine != nil, viewModel.viewerCanEditBid, !viewModel.viewerBidIsOutdated, !isReserved, let onAnswer {
                // Changed by hand, it is theirs: Pantopus doesn't withdraw it any more.
                GigNoteButton(title: "Change it", isQuiet: true, identifier: "gigDetail.yourOffer.change") {
                    onAnswer(viewModel.viewerBid?.isSuggestedPrice == true ? .suggest : .yes)
                }
            }
            if viewModel.canTakePostedPrice, let price = viewModel.rawGig?.price {
                GigNoteButton(
                    title: "Do it for \(GigOwnerBidsPanel.amountLabel(price)) instead",
                    identifier: "gigDetail.yourOffer.postedPrice"
                ) { if viewModel.usesScope, let onAnswer { onAnswer(.yes) } else { takePostedPrice(price) } }
            }
            if viewModel.canTakeBackOffer {
                GigNoteButton(
                    title: viewModel.usesScope ? "Withdraw offer" : "Take it back",
                    isQuiet: true,
                    isRed: viewModel.usesScope,
                    identifier: "gigDetail.yourOffer.takeBack"
                ) {
                    confirmsTakingBack = true
                }
            }
        }
        .disabled(viewModel.viewerBidActionInFlight)
        .task { await GigRoom.hearReservations { await viewModel.refreshSilently() } }
        .confirmationDialog(
            viewModel.usesScope ? "Withdraw your offer?" : "Take back your offer?",
            isPresented: $confirmsTakingBack,
            titleVisibility: .visible
        ) {
            Button(viewModel.usesScope ? "Withdraw offer" : "Take it back", role: .destructive) { takeBack() }
            Button("Keep it", role: .cancel) {}
        } message: {
            if isReserved { Text("You\u{2019}re reserved. Withdrawing ends that, and they\u{2019}re told. It\u{2019}s free.") }
        }
    }

    private var byLine: String? {
        viewModel.viewerBid?.byLine
    }

    private var isReserved: Bool {
        viewModel.viewerReservation != nil
    }

    private var words: String {
        viewModel.viewerBidIsOutdated ? "The task changed. Check your offer.\n\(note)" : note
    }

    private func takePostedPrice(_ price: Double) {
        Task {
            failure.clear()
            if await viewModel.updateViewerBid(amount: price, message: nil, failure: failure) {
                onToast("You said yes to \(GigOwnerBidsPanel.amountLabel(price)).", false)
            } else if let message = failure.message {
                onToast(message, true)
            }
        }
    }

    private func takeBack() {
        Task {
            if let error = await viewModel.withdrawViewerBid() {
                onToast(error, true)
            } else {
                onToast(viewModel.usesScope ? "Offer withdrawn." : "You took back your offer.", false)
            }
        }
    }
}

// MARK: - Bigger than described

/// The helper's one ask for a new price before starting, for whichever party is looking.
struct GigNewPriceCard: View {
    let viewModel: GigDetailViewModel
    let stage: GigNewPriceStage
    let onAsk: @MainActor () -> Void
    let onTakeBack: @MainActor (GigChangeOrderDTO) -> Void
    let onLeave: @MainActor () -> Void
    let onAgree: @MainActor (GigChangeOrderDTO) -> Void
    let onKeep: @MainActor (GigChangeOrderDTO) -> Void

    private var price: String {
        GigOwnerBidsPanel.amountLabel(viewModel.rawGig?.price ?? 0)
    }

    var body: some View {
        Group {
            switch stage {
            case .canAsk:
                Button("Bigger than described?", action: onAsk)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .buttonStyle(.plain)
                    .padding(.top, Spacing.s2)
                    .accessibilityIdentifier("gigDetail.newPrice.ask")
            case let .waiting(ask) where viewModel.viewerIsWorker:
                card("You asked for \(viewModel.newTotal(ask)). Waiting for an answer.") {
                    GigNoteButton(title: "Take it back", isQuiet: true, identifier: "gigDetail.newPrice.takeBack") { onTakeBack(ask) }
                }
            case let .waiting(ask):
                posterCard(ask, mayKeep: true)
            case let .agreed(ask) where viewModel.viewerIsWorker:
                card("New price agreed: \(viewModel.newTotal(ask)). Wait until the new amount is held before you start.") {}
            case let .agreed(ask):
                // The yes is saved and the first amount is on its way back: agreeing again picks up where it stopped.
                posterCard(ask, mayKeep: false)
            case .kept:
                card("They're keeping it at \(price). You can do it for that, or leave without a mark against you.") {
                    GigNoteButton(title: "Leave this task", isQuiet: true, identifier: "gigDetail.newPrice.leave", action: onLeave)
                }
            }
        }
        .disabled(viewModel.changeOrderActionInFlight != nil)
        .opacity(viewModel.changeOrderActionInFlight == nil ? 1 : 0.6)
    }

    private func card(_ text: String, @ViewBuilder buttons: @escaping () -> some View) -> some View {
        GigNoteCard(title: "Bigger than described", text: text, identifier: "gigDetail.newPrice", buttons: buttons)
    }

    private func posterCard(_ ask: GigChangeOrderDTO, mayKeep: Bool) -> some View {
        let name = ask.requester?.resolvedDisplayName ?? "Your helper"
        let total = viewModel.newTotal(ask)
        return GigNoteCard(title: "\(name) asks for \(total)", text: ask.description ?? "", identifier: "gigDetail.newPrice") {
            // A yes that has begun to let the first amount go runs to its end, also where the price can't change any more.
            if mayKeep, viewModel.keepsPrice {
                Text("Price changes aren\u{2019}t available for this task. It keeps its agreed price.")
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("gigDetail.newPrice.keepsPrice")
            } else {
                GigNoteButton(title: "Agree to \(total)", identifier: "gigDetail.newPrice.agree") { onAgree(ask) }
            }
            if mayKeep {
                GigNoteButton(title: "Keep \(price)", isQuiet: true, identifier: "gigDetail.newPrice.keep") { onKeep(ask) }
            }
        }
    }
}

// MARK: - Card and buttons

/// A titled line with its buttons, in the task page's card style.
struct GigNoteCard<Buttons: View>: View {
    let title: String
    let text: String
    let identifier: String
    @ViewBuilder let buttons: () -> Buttons

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(title)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            if !text.isEmpty {
                Text(text)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("\(identifier).text")
            }
            buttons()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

struct GigNoteButton: View {
    let title: String
    var isQuiet = false
    /// It ends something.
    var isRed = false
    let identifier: String
    let action: @MainActor () -> Void

    private var ink: Color {
        isRed ? Theme.Color.error : isQuiet ? Theme.Color.primaryInk : Theme.Color.appTextInverse
    }

    private var fill: Color {
        isRed ? Theme.Color.errorBg : isQuiet ? Theme.Color.primary50 : Theme.Color.primarySolid
    }

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(ink)
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(fill)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - Naming a price

/// What the form is for: a helper's one other price on an open task, or the new total of a job that is bigger than
/// described. Both must be more than the task's price and say why.
enum GigNamedPrice: String, Identifiable {
    case suggestion, newTotal

    var id: String {
        rawValue
    }

    var title: String {
        self == .suggestion ? "Suggest a different price" : "Bigger than described?"
    }

    var priceLabel: String {
        self == .suggestion ? "Your price" : "The new total"
    }

    var note: String {
        self == .suggestion ? "You can do this once. They'll say yes or pass." : "You can ask once, before you start."
    }

    var sendLabel: String {
        self == .suggestion ? "Send suggestion" : "Ask for this price"
    }
}

struct GigNamedPriceSheet: View {
    let purpose: GigNamedPrice
    /// The task's price; the one named here is more.
    let price: Double
    /// Answers the sentence to show when it was refused, or nil once sent.
    let onSubmit: @MainActor (Double, String) async -> String?
    let onDismiss: @MainActor () -> Void

    @State private var amountText = ""
    @State private var reason = ""
    @State private var isSending = false
    @State private var refusal: String?

    private var choice: GigPriceChoice {
        GigPriceChoice(price: amountText.replacingOccurrences(of: ",", with: ""))
    }

    private var amount: Double? {
        choice.amount.flatMap { $0 > price ? $0 : nil }
    }

    private var trimmedReason: String {
        reason.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text(purpose.title)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                PantopusTextField(
                    "\(purpose.priceLabel) (more than \(GigOwnerBidsPanel.amountLabel(price)))",
                    text: $amountText,
                    isRequired: true,
                    keyboardType: .decimalPad,
                    identifier: "gigDetail.priceSheet.amount",
                    leadingText: "$"
                )
                PantopusTextField("Why?", text: $reason, isRequired: true, identifier: "gigDetail.priceSheet.reason", axis: .vertical)
                Text(purpose.note)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let refusal {
                    Text(refusal)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("gigDetail.priceSheet.error")
                }
                HStack(spacing: Spacing.s2) {
                    SheetButton(
                        title: "Cancel",
                        style: .ghost,
                        enabled: !isSending,
                        identifier: "gigDetail.priceSheet.cancel",
                        action: onDismiss
                    )
                    SheetButton(
                        title: isSending ? "Sending…" : purpose.sendLabel,
                        style: .primary,
                        enabled: amount != nil && !trimmedReason.isEmpty && !isSending,
                        identifier: "gigDetail.priceSheet.submit"
                    ) { send() }
                }
            }
            .padding(Spacing.s5)
        }
        .presentationDetentsFittingContentOnIPad([.medium, .large])
        // While it is being sent it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(false, isBusy: isSending)
        .accessibilityIdentifier("gigDetail.priceSheet")
    }

    private func send() {
        guard let amount, !isSending else { return }
        isSending = true
        refusal = nil
        Task {
            refusal = await onSubmit(amount, trimmedReason)
            isSending = false
            if refusal == nil { onDismiss() }
        }
    }
}

/// The forms and questions of a set price, kept out of `GigDetailView.body`.
struct GigSetPriceSheets: ViewModifier {
    let viewModel: GigDetailViewModel
    @Binding var namedPrice: GigNamedPrice?
    @Binding var newPriceToAgree: GigChangeOrderDTO?
    @Binding var showPayoutPrompt: Bool
    /// Why the yes was refused, when the helper has to set up payouts first.
    let payoutMessage: String?
    @Binding var toast: ToastMessage?
    let onAgree: @MainActor (GigChangeOrderDTO) -> Void

    private var newTotal: String {
        newPriceToAgree.map { viewModel.newTotal($0) } ?? ""
    }

    func body(content: Content) -> some View {
        content
            .sheet(item: $namedPrice) { purpose in
                GigNamedPriceSheet(
                    purpose: purpose,
                    price: viewModel.rawGig?.price ?? 0,
                    onSubmit: { amount, reason in await send(purpose, amount: amount, reason: reason) },
                    onDismiss: { namedPrice = nil }
                )
            }
            .confirmationDialog(
                "Agree to \(newTotal)?",
                isPresented: Binding(get: { newPriceToAgree != nil }, set: { if !$0 { newPriceToAgree = nil } }),
                titleVisibility: .visible,
                presenting: newPriceToAgree
            ) { order in
                Button("Agree to \(viewModel.newTotal(order))") { onAgree(order) }
                Button("Not yet", role: .cancel) {}
            } message: { order in
                Text(
                    "We'll release the \(GigOwnerBidsPanel.amountLabel(viewModel.rawGig?.price ?? 0)) "
                        + "and ask you to approve \(viewModel.newTotal(order))."
                )
            }
            .alert("Add your bank account first", isPresented: $showPayoutPrompt) {
                Button("Go to Wallet") { DeepLinkRouter.shared.handle(path: "/settings/payments") }
                Button("Not now", role: .cancel) {}
            } message: {
                Text(payoutMessage ?? "")
            }
    }

    /// Answers the sentence to show when it was refused, or nil once sent.
    private func send(_ purpose: GigNamedPrice, amount: Double, reason: String) async -> String? {
        switch purpose {
        case .suggestion:
            let failure = EditBidFailure()
            guard await viewModel.makeOffer(suggesting: amount, reason: reason, failure: failure) else {
                return failure.message ?? "Couldn't send it. Try again in a moment."
            }
            toast = ToastMessage(text: "You suggested \(GigOwnerBidsPanel.amountLabel(amount)).", kind: .success)
            return nil
        case .newTotal:
            if let error = await viewModel.askForNewPrice(total: amount, reason: reason) { return error }
            toast = ToastMessage(text: "You asked for \(GigOwnerBidsPanel.amountLabel(amount)).", kind: .success)
            return nil
        }
    }
}

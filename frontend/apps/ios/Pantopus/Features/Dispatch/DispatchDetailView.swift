//
//  DispatchDetailView.swift
//  Pantopus
//
//  One request (Track A Sub-Wave 2A), drawn for whoever reads it. The requester: where it stands, the quotes side by
//  side while one can be picked, who is doing it and when once booked, the proof when they say it's done, and
//  "Confirm complete", "Something's wrong" and cancel. An invited business: the area, about how far and the allowed
//  facts (never a street or a name), "Send a quote" or a private pass. A released business: a kind line. The business
//  doing it: the address and access note only while the server unlocks them (D2-INV-2), "On my way" and "Done".
//  Opened from Needs you, a notification, Orders & receipts, the Quotes tab or right after sending; it reads again on
//  every arrival, on coming back to the app and on pull to refresh.
//

import SwiftUI

struct DispatchDetailView: View {
    @State private var model: DispatchDetailModel
    @State private var picking: DispatchQuoteDTO?
    @State private var quoting: QuoteSendViewModel?
    @State private var editsAccess = false
    @State private var asksAttention = false
    /// Ask Pantopus about this request (addendum `ta-ai` B: `context: { surface: 'dispatch', id }`).
    @State private var askTopic: AIAskTopic?
    @State private var asksCancel = false
    @State private var asksDone = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.besideList) private var besideList
    private let onBack: @MainActor () -> Void

    /// Opens the business's chat with the customer over this page, so Back comes back to the job; nil goes by its link.
    var onOpenBusinessChat: (@MainActor (_ businessId: String, _ roomId: String) -> Void)?

    init(dispatchId: String, businessId: String? = nil, onBack: @escaping @MainActor () -> Void) {
        _model = State(initialValue: DispatchDetailModel(dispatchId: dispatchId, businessId: businessId))
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: Self.title(model.dispatch), onBack: onBack, action: nil)
            content
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .navigationBarHiddenUnlessBesideList()
        .accessibilityIdentifier("dispatch.detail")
        .task { await model.load() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await model.load() } }
        }
        // Beside its list: the row shows where it stands now.
        .onChange(of: model.dispatch?.status) { before, now in
            if before != nil, now != nil { besideList?.itemChanged() }
        }
        .onChange(of: model.passed) { _, passed in
            if passed {
                NotificationCenter.default.post(name: .dispatchInvitesChanged, object: nil)
                onBack()
            }
        }
        .sheet(item: $picking) { quote in
            DispatchApproveSheet(quote: quote, model: model) { picking = nil }
        }
        .sheet(item: $quoting) { form in
            QuoteSendSheet(
                viewModel: form,
                onSent: { _ in quoting = nil },
                onDismiss: { quoting = nil },
                onOpenPayouts: {
                    quoting = nil
                    DeepLinkRouter.shared.handle(path: "/app/businesses/\(form.businessId)/dashboard?tab=payments")
                },
                onAnswered: { answer in
                    quoting = nil
                    NotificationCenter.default.post(name: .dispatchInvitesChanged, object: nil)
                    Task { await model.quoted(answer.dispatch) }
                }
            )
        }
        .sheet(isPresented: $editsAccess) {
            DispatchAccessSheet(model: model, business: model.dispatch?.fulfiller?.shownName) { editsAccess = false }
        }
        .alert("Something's wrong?", isPresented: $asksAttention) {
            Button("Tell Pantopus") { Task { await model.attention() } }
            Button("Not now", role: .cancel) {}
        } message: {
            Text("The Pantopus team looks into it and holds payment to the business until it's sorted. You can write to them next.")
        }
        .sheet(isPresented: $asksDone) {
            DispatchDoneSheet(model: model) { asksDone = false }
        }
        .alert(item: $model.depositPaid) { refusal in
            Alert(
                title: Text("The deposit is paid"),
                message: Text(refusal.message),
                primaryButton: .default(Text(refusal.roomId == nil ? "OK" : "Message them")) {
                    if let room = refusal.roomId { DeepLinkRouter.shared.handle(path: "/chat/\(room)") }
                },
                secondaryButton: .default(Text("Something's wrong")) {
                    asksAttention = true
                }
            )
        }
        .dispatchToast($model.toast)
        .askPantopus($askTopic)
    }

    private static func title(_ dispatch: DispatchDTO?) -> String {
        if dispatch?.dispatchKind == "item" {
            // A private match is named by its thing, as a listing is (drawing 43).
            if dispatch?.isPrivateMatch == true, let name = dispatch?.goods?.item?.itemSpecs?.title, !name.isEmpty { return name }
            guard dispatch?.role == "requester" else { return "Item" }
            return dispatch?.goods?.item?.side == "want" ? "Looking for" : "Your item"
        }
        return switch dispatch?.role {
        case "fulfiller": "Job"
        case "invited", "released": dispatch?.asksPeople == true ? "Asked of you" : "Quote request"
        default: "Request"
        }
    }

    private func cancelDialog(at place: DialogPlace) -> DispatchCancelDialog {
        DispatchCancelDialog(place: place, isAsked: $asksCancel, words: cancelWords, asksWhy: model.dispatch?.role == "requester") {
            await model.cancel(reason: $0)
        }
    }

    private var cancelWords: String {
        guard let dispatch = model.dispatch else { return "" }
        if dispatch.role == "fulfiller" { return "The customer is told. A paid deposit goes back to them in full first." }
        if dispatch.fulfiller != nil { return "\(dispatch.fulfiller?.shownName ?? "The business") is told." }
        return "Nothing has been charged."
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            DispatchDetailLoading()
        case .unavailable:
            EmptyState(
                icon: .info,
                headline: "This request isn't available",
                subcopy: "It may have closed, or it isn't yours to see."
            )
            .centeredClearOfFold()
            .accessibilityIdentifier("dispatch.detail.unavailable")
        case let .failed(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load this request",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.load() }
            )
            .centeredClearOfFold()
        case let .loaded(dispatch):
            loaded(dispatch)
        }
    }

    @ViewBuilder
    private func loaded(_ dispatch: DispatchDTO) -> some View {
        if WideLayout.mayBeBigScreen {
            DispatchDetailPanes(
                splits: dispatch.hasMoreToShow,
                cards: dispatch.hasQuotesToPick && model.owedDeposit == nil ? dispatch.openQuotes.count : 0,
                onRefresh: { await model.load() },
                panel: { room in
                    header(dispatch)
                    about(dispatch, in: room)
                },
                page: { page(dispatch, in: $0) },
                bar: { actions(dispatch, isBeside: $0) }
            )
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) { page(dispatch, in: .phone) }
                    .padding(Spacing.s4)
            }
            .refreshable { await model.load() }
            .safeAreaInset(edge: .bottom, spacing: 0) { actions(dispatch) }
        }
    }

    /// What the request is about, in the panel beside its page: the job or the item; for whoever does it, where and when.
    @ViewBuilder
    private func about(_ dispatch: DispatchDTO, in room: DispatchRoom) -> some View {
        if dispatch.dispatchKind == "item" {
            if let specs = dispatch.goods?.item?.itemSpecs { GoodsItemPanel(dispatch: dispatch, specs: specs, room: room.width) }
        } else if dispatch.role == "invited" {
            invitePanel(dispatch)
        } else if dispatch.role == "fulfiller" {
            booked(dispatch)
        } else if let scope = dispatch.scope {
            DispatchJobPanel(scope: scope, isMine: true)
        }
    }

    /// All of it in a phone's order; beside the panel, what the panel doesn't hold.
    @ViewBuilder
    private func page(_ dispatch: DispatchDTO, in room: DispatchRoom) -> some View {
        // Beside the panel the quotes may take all of the page; a card of words keeps to a column.
        let textWidth = room.isBeside ? ContentDetailBeside.bodyReadingWidth : nil
        if !room.isBeside { header(dispatch) }
        if dispatch.dispatchKind == "item" {
            // 2C: an item, a want or a rental, with its own steps.
            GoodsItemSection(dispatch: dispatch, model: model, room: room)
        } else {
            switch dispatch.role {
            case "invited", "released":
                if !room.isBeside { invitePanel(dispatch) }
            default:
                if dispatch.hasQuotesToPick {
                    DispatchQuotesSection(quotes: dispatch.openQuotes, room: room.width) { picking = $0 }
                }
                Group { requesterAndJob(dispatch, in: room) }
                    .frame(maxWidth: textWidth, alignment: .leading)
            }
            let isMine = dispatch.role == "requester"
            Group {
                DispatchHelpSection(dispatch: dispatch, model: model)
                if let scope = dispatch.scope, dispatch.role != "released", !(isMine && room.isBeside) {
                    DispatchJobPanel(scope: scope, isMine: isMine, photoSize: 150)
                }
            }
            .frame(maxWidth: textWidth, alignment: .leading)
        }
    }

    @ViewBuilder
    private func requesterAndJob(_ dispatch: DispatchDTO, in room: DispatchRoom) -> some View {
        if dispatch.role == "requester", dispatch.status == "routing", !dispatch.hasQuotesToPick {
            DispatchWaitingPanel(dispatch: dispatch)
        }
        if let owed = model.owedDeposit {
            DispatchPanel(identifier: "dispatch.detail.deposit") {
                DispatchNote(
                    text: "Pay the \(owed.amountText ?? "deposit") deposit to book \(dispatch.fulfiller?.shownName ?? "them").",
                    icon: .creditCard,
                    tint: Theme.Color.warning
                )
                PrimaryButton(title: "Pay the deposit", isLoading: model.working == "deposit") { await model.payOwedDeposit() }
                    .accessibilityIdentifier("dispatch.detail.payDeposit")
            }
        }
        // Booked: the requester once a business is chosen or a person said yes; the one doing it always.
        let isDoer = dispatch.role == "fulfiller"
        let hasDoer = dispatch.fulfiller != nil || dispatch.help?.fulfillerPerson != nil
        if (isDoer && !room.isBeside) || (!isDoer && hasDoer) {
            booked(dispatch)
        }
        if let proof = dispatch.completionProof, !proof.isEmpty {
            DispatchProofPanel(proof: proof, isMine: isDoer)
        }
        DispatchHomeSave(dispatch: dispatch) { await model.load() }
        if dispatch.role == "requester", !DispatchStatusLook.isClosed(dispatch.status ?? "") {
            AskPantopusBox(
                title: "Ask Pantopus about this request",
                spokenLabel: "Ask Pantopus about this request",
                identifier: "dispatch.detail.ask"
            ) { askTopic = .dispatch(id: dispatch.id, title: dispatch.title) }
        }
        if let support = dispatch.attention?.supportUrl.flatMap(URL.init(string:)) {
            DispatchPanel(identifier: "dispatch.detail.attention") {
                DispatchNote(
                    text: "The Pantopus team is looking into this. Payment to the business is on hold meanwhile.",
                    icon: .lifeBuoy,
                    tint: Theme.Color.error
                )
                GhostButton(title: "Contact Pantopus support") { openURL(support) }
                    .accessibilityIdentifier("dispatch.detail.support")
            }
        }
    }
}

// MARK: - The panels

extension DispatchDetailView {
    private func header(_ dispatch: DispatchDTO) -> some View {
        DispatchPanel(identifier: "dispatch.detail.header") {
            HStack(alignment: .top, spacing: Spacing.s3) {
                // Its name is the page's own and stands with its photo: here is what it is (drawing 43).
                if dispatch.isPrivateMatch {
                    PrivateLabel(words: dispatch.role == "requester" ? "Private match" : "Private match \u{00B7} From a verified home")
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    Text(dispatch.title)
                        .scaledFont(18, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if let words = dispatch.statusWords {
                    StatusChip(words, variant: DispatchStatusLook.variant(dispatch.status ?? dispatch.invite?.status ?? ""))
                        .accessibilityIdentifier("dispatch.detail.status")
                }
            }
            if let text = dispatch.statusText ?? dispatch.invite?.statusText, !text.isEmpty {
                Text(text)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("dispatch.detail.statusText")
            }
            if let note = dispatch.note, !note.isEmpty { DispatchOutcomeNote(text: note) }
            let place = [dispatch.areaLabel, dispatch.distanceText].compactMap { $0 }.filter { !$0.isEmpty }
            if !place.isEmpty, dispatch.address?.shown == nil {
                HStack(spacing: 6) {
                    Icon(.mapPin, size: 13, color: Theme.Color.appTextMuted)
                        .accessibilityHidden(true)
                    Text(place.joined(separator: " \u{00B7} "))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("dispatch.detail.area")
            }
            if dispatch.licenseRequired {
                DispatchNote(text: "Licensed pros only.", icon: .badgeCheck, tint: Theme.Color.success)
            }
        }
    }

    /// An invited business: what it may know before quoting, and its two choices; a released one: a kind line.
    private func invitePanel(_ dispatch: DispatchDTO) -> some View {
        DispatchPanel(identifier: "dispatch.detail.invite") {
            if dispatch.role == "released" || dispatch.invite?.status == "released" || dispatch.invite?.status == "expired" {
                DispatchNote(
                    text: dispatch.invite?.statusText ?? "This request was filled. Thanks for looking at it. Nothing else is needed.",
                    icon: .heart
                )
                .accessibilityIdentifier("dispatch.detail.released")
            } else {
                DispatchNote(
                    text: dispatch.asksPeople
                        ? "Only you can see this request. You see the area and the job; their street and name come once you're helping."
                        : "Only you can see this request. You see the area and the job; their street and name come once they book you.",
                    icon: .lock
                )
                if let quote = dispatch.invite?.quoteText, !quote.isEmpty {
                    QuoteAmountRow(label: "Your quote", text: quote)
                }
                if let window = dispatch.invite?.proposedWindow?.shown {
                    QuoteAmountRow(label: "You proposed", text: window)
                }
            }
        }
    }

    /// Who is doing it, when, for how much, and (only where unlocked) where and how to get in.
    private func booked(_ dispatch: DispatchDTO) -> some View {
        DispatchPanel(identifier: "dispatch.detail.booked") {
            DispatchHeading(text: dispatch.role == "fulfiller" ? "The job" : "Booked")
            if let business = dispatch.fulfiller, dispatch.role == "requester" {
                DispatchBusinessLine(business: business)
            }
            if let customer = dispatch.customer, dispatch.role == "fulfiller" {
                QuoteAmountRow(label: dispatch.asksPeople ? "For" : "Customer", text: customer.shownName)
            }
            if let when = dispatch.scheduledWindow?.shown { QuoteAmountRow(label: "When", text: when) }
            if let price = dispatch.priceText, !price.isEmpty { QuoteAmountRow(label: "Price", text: price) }
            if let deposit = dispatch.depositText, !deposit.isEmpty { QuoteAmountRow(label: "Deposit", text: deposit) }
            if let address = dispatch.address?.shown {
                VStack(alignment: .leading, spacing: 4) {
                    DispatchHeading(text: "Address")
                    Text(address)
                        .scaledFont(14.5)
                        .foregroundStyle(Theme.Color.appText)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("dispatch.detail.address")
            }
            accessRows(dispatch)
            if let room = dispatch.roomId, !room.isEmpty {
                GhostButton(title: dispatch.role == "fulfiller" && !dispatch.asksPeople ? "Message the customer" : "Message them") {
                    // A business's team writes from the business's own inbox.
                    if dispatch.role == "fulfiller", let business = model.businessId {
                        if let onOpenBusinessChat {
                            onOpenBusinessChat(business, room)
                        } else {
                            DeepLinkRouter.shared.handle(path: "/app/businesses/\(business)/chat/\(room)")
                        }
                    } else {
                        DeepLinkRouter.shared.handle(path: "/chat/\(room)")
                    }
                }
                .accessibilityIdentifier("dispatch.detail.message")
            }
        }
    }

    @ViewBuilder
    private func accessRows(_ dispatch: DispatchDTO) -> some View {
        if let access = dispatch.access {
            if let note = access.instructions, !note.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    DispatchHeading(text: "How to get in")
                    Text(note)
                        .scaledFont(14.5)
                        .foregroundStyle(Theme.Color.appText)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("dispatch.detail.access")
            } else if let kind = access.kind {
                QuoteAmountRow(label: "Getting in", text: DispatchAccessKind(rawValue: kind)?.label ?? kind)
            }
            if ["scheduled", "in_motion"].contains(dispatch.status ?? ""), let window = DispatchAccessKind.windowWords(
                access,
                role: dispatch.role
            ) {
                DispatchNote(text: window, icon: .keyRound)
            }
        }
        if dispatch.role == "requester", ["scheduled", "in_motion"].contains(dispatch.status ?? "") {
            if dispatch.status == "scheduled" {
                let words = dispatch.access?.hasInstructions == true ? "Change how to get in" : "Add how to get in"
                GhostButton(title: words) { editsAccess = true }
                    .accessibilityIdentifier("dispatch.detail.editAccess")
            }
            if dispatch.access?.hasInstructions == true {
                // Locking the home again never needs the job called off.
                GhostButton(title: "Wipe the note now", isLoading: model.working == "access") { await model.lockNow() }
                    .accessibilityIdentifier("dispatch.detail.lockNow")
            }
        }
    }

    // MARK: - The buttons

    @ViewBuilder
    private func actions(_ dispatch: DispatchDTO, isBeside: Bool = false) -> some View {
        let buttons = dispatch.actions
        // Under each other in the panel, where two beside each other are too narrow for their words.
        let pair = isBeside
            ? AnyLayout(VStackLayout(spacing: Spacing.s2))
            : AnyLayout(HStackLayout(spacing: Spacing.s2))
        // An item's steps are its own (the generic routes answer USE_GOODS_ROUTE on one).
        if buttons.hasBarButtons, dispatch.dispatchKind != "item" {
            VStack(spacing: Spacing.s2) {
                if buttons.quote, let target = DispatchQuoteTarget(dispatch: dispatch, actingBusinessId: model.businessId) {
                    PrimaryButton(title: dispatch.invite?.quoteId == nil ? "Send a quote" : "Change your quote") {
                        // Wave C's own quote form (sales tax stays off, as in a chat whose business settings aren't read).
                        let form = QuoteSendViewModel(businessId: target.businessId, customer: nil, offersTax: false)
                        form.dispatch = target
                        quoting = form
                    }
                    .accessibilityIdentifier("dispatch.detail.quote")
                }
                if buttons.accept || (dispatch.invite?.help?.pool != nil && buttons.decline) {
                    PrimaryButton(title: "I can help", isLoading: model.working == "accept") { await model.accept() }
                        .accessibilityIdentifier("dispatch.detail.accept")
                }
                if buttons.decline {
                    GhostButton(
                        title: dispatch.invite?.help?.pool == nil ? "Pass on this one" : "Not this time",
                        isLoading: model.working == "decline"
                    ) { await model.decline() }
                        .accessibilityIdentifier("dispatch.detail.decline")
                }
                if buttons.confirm {
                    PrimaryButton(title: "Confirm complete", isLoading: model.working == "confirm") { await model.confirm() }
                        .accessibilityIdentifier("dispatch.detail.confirm")
                }
                if buttons.markInMotion {
                    PrimaryButton(title: "On my way", isLoading: model.working == "start") { await model.start() }
                        .accessibilityIdentifier("dispatch.detail.start")
                }
                if buttons.reportDone {
                    PrimaryButton(title: "Done", isLoading: model.working == "report_done") { asksDone = true }
                        .accessibilityIdentifier("dispatch.detail.reportDone")
                }
                if buttons.attention || buttons.cancel {
                    pair {
                        if buttons.attention {
                            GhostButton(title: "Something's wrong", isLoading: model.working == "attention") { asksAttention = true }
                                .accessibilityIdentifier("dispatch.detail.attention")
                        }
                        if buttons.cancel {
                            GhostButton(title: "Cancel", isLoading: model.working == "cancel") { asksCancel = true }
                                .accessibilityIdentifier("dispatch.detail.cancel")
                                .dialogsOpenHere { $0.modifier(cancelDialog(at: .button("cancel"))) }
                        }
                    }
                }
            }
            .padBottomActionWidth()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(alignment: .top) {
                Theme.Color.appSurface
                    .overlay(alignment: .top) { Divider() }
                    .ignoresSafeArea(edges: .bottom)
            }
        }
    }
}

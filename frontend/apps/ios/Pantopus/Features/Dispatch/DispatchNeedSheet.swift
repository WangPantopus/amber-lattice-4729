//
//  DispatchNeedSheet.swift
//  Pantopus
//
//  "What do you need?" (Track A Sub-Wave 2A): the person says it in their own words; the draft comes back with the
//  1-tap rebook of a business they paid before, or 2–3 claimed local businesses to ask privately (ticked by the
//  server, theirs to change), or a local shop to buy it from (Wave D's storefront). Nothing goes to any business until
//  they tap Send. There is never an empty board (D2-INV-4): with nobody to ask, it says so calmly, and offers "Post a
//  task" while Open Gigs is on (paid help from people nearby is Gigs', the founder, 2026-12-23). After sending, the
//  request opens here and its quotes arrive in Needs you.
//

import SwiftUI

struct DispatchNeedSheet: View {
    /// Where the sheet's own stack goes: the request once sent, or the Pulse ask or a task when nobody can take it.
    enum Route: Hashable {
        case request(String)
        case pulseAsk(String)
        case task(String)
    }

    @State private var model: DispatchNeedModel
    @State private var path: [Route] = []
    /// 2C: "Snap & Forget" selling, from the ask.
    @State private var selling = false
    /// The Pulse ask under way: the sheet's own, so its words and photos stay when an iPad's window narrows.
    @State private var pulseAsk: PulseComposeSession?
    /// What the step shows is this tall: an iPad's card is as tall. The first step's usual height until it is measured.
    @State private var height: CGFloat = 440
    @FocusState private var typing: Bool
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    let onClose: @MainActor () -> Void

    /// The card's height under a page opened in it: the request, the Pulse ask.
    private static let openedHeight: CGFloat = 900

    init(homeId: String?, prompt: String = "", onClose: @escaping @MainActor () -> Void) {
        _model = State(initialValue: DispatchNeedModel(homeId: homeId, prompt: prompt))
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack(path: $path) {
            // On a wide sheet the request, or the other ways to go, stand beside the step.
            QuoteFormBeside(identifier: "dispatch.need", contentHeight: $height, hasResult: hasBeside) { isBeside in
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    content(isBeside: isBeside)
                }
                .animation(.snappy(duration: 0.2), value: model.step)
            } result: {
                beside
            } bar: {
                bar
            }
            .background(Theme.Color.appBg)
            .navigationTitle("What do you need?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(isSent ? "Done" : "Cancel", action: onClose)
                        .accessibilityIdentifier("dispatch.need.close")
                }
            }
            .navigationDestination(for: Route.self) { route in
                switch route {
                case let .request(id):
                    DispatchDetailView(dispatchId: id) { path.removeAll() }
                        .toolbar(.hidden, for: .navigationBar)
                        .pushedPage(id)
                case let .pulseAsk(text):
                    // D2-INV-4: nobody to ask, so a calm ask in the Pulse composer, which first asks where it goes.
                    PulseComposeFlowView(
                        prefillFeedIntent: .ask,
                        prefillBody: text,
                        session: pulseAsk,
                        onCancel: { path.removeAll() },
                        onPosted: { _ in onClose() }
                    )
                    .toolbar(.hidden, for: .navigationBar)
                case let .task(words):
                    GigComposeWizardView(words: words) { gigId in
                        onClose()
                        DeepLinkRouter.shared.handle(path: "/gigs/\(gigId)")
                    }
                    .toolbar(.hidden, for: .navigationBar)
                }
            }
        }
        .quoteCardHeight(path.isEmpty ? height : Self.openedHeight)
        // Page-wide on an iPad and only as tall as the step. Phones keep their sheet.
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
        .keepsTypedWords(!closesFreely, isBusy: model.step == .drafted || model.isSending)
        .accessibilityIdentifier("dispatch.need")
        .closesOnEscape(isSent ? "Done" : "Cancel", enabled: path.isEmpty && closesFreely, perform: onClose)
        // One key for every step, so held down it can't go on from one to the next.
        .sendsOnCommandReturn(
            model.step == .drafted ? "Send" : "Continue",
            enabled: path.isEmpty && canGoOn,
            isSending: model.step == .drafting || model.isSending
        ) { Task { await goOn() } }
        .takesDroppedPhotos(into: model.photos, enabled: path.isEmpty && model.step == .asking)
        .onChange(of: model.isOff) { _, off in if off { onClose() } }
        .sheet(isPresented: $selling) {
            GoodsSellSheet(homeId: model.homeId, onClose: { selling = false }, onOpenItem: { id in
                selling = false
                path.append(.request(id))
            })
        }
        .onAppear { if model.step == .asking { typing = true } }
    }

    private var isSent: Bool {
        if case .sent = model.step { return true }
        return false
    }

    /// Cancel drops the words, the photos and the draft without asking, so Esc is Cancel only while there are none.
    private var closesFreely: Bool {
        isSent || (model.step == .asking && model.prompt.isEmpty && model.photos.photos.isEmpty && !model.photos.isSending)
    }

    /// There is something to stand beside the step on a wide sheet.
    private var hasBeside: Bool {
        switch model.step {
        case .asking, .drafting: DispatchFlags.shared.isOn
        case .drafted: model.draft != nil
        case let .sent(dispatch): dispatch.scope != nil
        }
    }

    /// Beside the step: the other ways to go, then the request while they choose who to ask, and once it went out.
    @ViewBuilder private var beside: some View {
        switch model.step {
        case .asking, .drafting:
            LivePreviewHeading(text: "Buying, selling or borrowing")
            ways
        case .drafted:
            if let draft = model.draft {
                LivePreviewHeading(text: "Your request")
                jobPanel(draft)
            }
        case let .sent(dispatch):
            if let scope = dispatch.scope { DispatchJobPanel(scope: scope, isMine: true) }
        }
    }

    @ViewBuilder
    private func content(isBeside: Bool) -> some View {
        switch model.step {
        case .asking, .drafting:
            asking(isBeside: isBeside)
        case .drafted:
            drafted(isBeside: isBeside)
        case let .sent(dispatch):
            DispatchNeedSentPanel(routeMode: dispatch.routeMode) { path.append(.request(dispatch.id)) }
            if WideLayout.isBigScreen, !isBeside, let scope = dispatch.scope { DispatchJobPanel(scope: scope, isMine: true) }
        }
        if let problem = model.problem {
            DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                .accessibilityIdentifier("dispatch.need.problem")
            if model.needsHome, let rootTabs {
                GhostButton(title: rootTabs.hasHome ? "Verify your home" : "Add your home") {
                    onClose()
                    rootTabs.openHomeToVerify()
                }
                .accessibilityIdentifier("dispatch.need.addHome")
            }
        }
    }

    // MARK: - Asking

    private func asking(isBeside: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Say it in your own words. Pantopus finds the right local business and asks privately.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            TextField("My gutters are overflowing, need someone this week", text: $model.prompt, axis: .vertical)
                .scaledFont(16)
                .lineLimit(WideLayout.isBigScreen ? 5...12 : 3...8)
                .focused($typing)
                .disabled(model.step == .drafting)
                .padding(Spacing.s3)
                .typesInFieldOnTap($typing)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(typing ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityIdentifier("dispatch.need.prompt")
            DispatchPhotoTrayView(tray: model.photos, label: "Add photos (optional)")
            if DispatchFlags.shared.isOn, !isBeside {
                if WideLayout.isBigScreen {
                    ways
                } else {
                    GhostButton(title: "Sell, lend or give away something") { selling = true }
                        .accessibilityIdentifier("dispatch.need.sell")
                    GhostButton(title: "Find one near me to buy, rent or borrow", isEnabled: model.canDraft) { await findNearby() }
                        .accessibilityIdentifier("dispatch.need.find")
                }
            }
            DispatchNote(text: "Businesses see your area and the job, never your street or your name, until you pick one.", icon: .lock)
        }
    }

    private var ways: some View {
        DispatchNeedWays(canFind: model.canDraft, onSell: { selling = true }, onFind: { await findNearby() })
    }

    private func findNearby() async {
        typing = false
        await model.findNearby()
    }
}

extension DispatchNeedSheet {
    // MARK: - The draft

    @ViewBuilder
    private func drafted(isBeside: Bool) -> some View {
        if model.draft == nil, let goods = model.goods {
            // Looking for something near them, without a job draft.
            DispatchNeedGoodsPanel(
                goods: goods,
                isSending: model.isSending,
                onPutUp: { selling = true },
                onOpen: { path.append(.request($0)) },
                onWatch: { await model.watchForOne() }
            )
            GhostButton(title: "Change what I'm looking for") { model.editWords() }
                .accessibilityIdentifier("dispatch.need.findEdit")
        }
        if let draft = model.draft {
            if !isBeside { jobPanel(draft) }
            if let shop = draft.storefrontHandoff {
                storefront(shop)
            }
            if let crew = draft.help?.crewDay {
                DispatchNeedCrewDayCard(crew: crew, model: model)
            }
            if let goods = model.goods, goods.goodsNext != nil || !goods.matches.isEmpty || goods.watchOffer != nil {
                DispatchNeedGoodsPanel(
                    goods: goods,
                    isSending: model.isSending,
                    onPutUp: { selling = true },
                    onOpen: { path.append(.request($0)) },
                    onWatch: { await model.watchForOne() }
                )
            }
            if model.asksPeople {
                DispatchNeedPeoplePanel(model: model)
            } else if let rebook = draft.rebook, !model.showsOthers {
                rebookCard(rebook)
            } else if !model.pickable.isEmpty {
                picker
            } else if draft.storefrontHandoff == nil {
                nobody(draft)
            }
        }
    }

    private func jobPanel(_ draft: DispatchDraftResponse) -> some View {
        DispatchPanel(identifier: "dispatch.need.job") {
            HStack(alignment: .firstTextBaseline) {
                Text(draft.dispatch?.title ?? "Your request")
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Button { model.editWords() } label: { Text("Edit").pointerHighlight(outset: Spacing.s2) }
                    .scaledFont(14, weight: .medium)
                    .accessibilityIdentifier("dispatch.need.edit")
            }
            if let scope = draft.dispatch?.scope {
                if let summary = scope.summary, !summary.isEmpty, summary != draft.dispatch?.title {
                    Text(summary)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                DispatchScopeRows(scope: scope)
                if !scope.photos.isEmpty { DispatchPhotoStrip(photos: scope.photos) }
            }
            if draft.licenseRequired || draft.dispatch?.licenseRequired == true {
                DispatchNote(
                    text: "This work needs a licensed pro, so only licensed businesses are asked.",
                    icon: .badgeCheck,
                    tint: Theme.Color.success
                )
                .accessibilityIdentifier("dispatch.need.licensed")
            }
        }
    }

    private func storefront(_ shop: DispatchStorefrontHandoffDTO) -> some View {
        DispatchPanel(identifier: "dispatch.need.storefront") {
            DispatchHeading(text: "Buy it nearby")
            Text("\(shop.business?.shownName ?? "A local shop") has this.")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(shop.items.prefix(4)) { item in
                Button {
                    open(item.deepLink ?? shop.link)
                } label: {
                    QuoteAmountRow(label: item.name, text: item.priceText ?? "")
                        .contentShape(Rectangle())
                        .pointerRowHover(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("dispatch.need.shopItem.\(item.id)")
            }
            PrimaryButton(title: "Open their shop") { open(shop.link) }
                .accessibilityIdentifier("dispatch.need.openShop")
            if !model.pickable.isEmpty || model.draft?.rebook != nil {
                DispatchNote(text: "Or ask local businesses for quotes below.", icon: .info)
            }
        }
    }

    /// Wave D's storefront takes it from here, on its own page: never a second checkout.
    private func open(_ link: String) {
        guard link.hasPrefix("/") else { return }
        onClose()
        DeepLinkRouter.shared.handle(path: link)
    }

    private func rebookCard(_ rebook: DispatchCandidateDTO.Business) -> some View {
        DispatchPanel(identifier: "dispatch.need.rebook") {
            DispatchHeading(text: "Book them again")
            DispatchBusinessLine(candidate: rebook)
            whenPicker
            PrimaryButton(title: "Ask \(rebook.business.shownName) for a quote", isLoading: model.isSending) {
                await model.sendRebook()
            }
            .accessibilityIdentifier("dispatch.need.rebookSend")
            if !model.otherBusinesses.isEmpty {
                GhostButton(title: "Get other quotes instead") { model.showOthers() }
                    .accessibilityIdentifier("dispatch.need.others")
            }
        }
    }

    private var picker: some View {
        DispatchPanel(identifier: "dispatch.need.picker") {
            DispatchHeading(text: "Ask up to \(DispatchNeedModel.mostPicked) businesses")
            VStack(spacing: 0) {
                ForEach(Array(model.pickable.enumerated()), id: \.element.id) { index, business in
                    if index > 0 { Divider() }
                    pickRow(business)
                }
            }
            whenPicker
            if model.picked.count == 1, model.draft?.licenseRequired == false {
                Toggle("Let others near you join this crew's day", isOn: $model.startsCrewDay)
                    .scaledFont(14.5)
                    .tint(Theme.Color.primary600)
                    .accessibilityIdentifier("dispatch.need.crewDayStart")
                if model.startsCrewDay {
                    DatePicker("The day (8 AM to 4 PM)", selection: $model.crewDate, in: Self.crewDays, displayedComponents: .date)
                        .accessibilityIdentifier("dispatch.need.crewDate")
                }
            }
            DispatchNote(
                text: "Nothing is sent until you tap Send. They see your area and the job, never your street or your name.",
                icon: .lock
            )
        }
    }

    private func pickRow(_ candidate: DispatchCandidateDTO.Business) -> some View {
        let on = model.isPicked(candidate.id)
        return Button {
            model.toggle(candidate.id)
        } label: {
            HStack(alignment: .center, spacing: Spacing.s3) {
                DispatchBusinessLine(candidate: candidate)
                Icon(on ? .checkCircle : .circle, size: 22, strokeWidth: 2, color: on ? Theme.Color.primary600 : Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHover(cornerRadius: Radii.md)
        .disabled(!model.canPick(candidate.id))
        .opacity(model.canPick(candidate.id) ? 1 : 0.5)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("dispatch.need.pick.\(candidate.id)")
    }

    /// When they'd like it, unless the draft already says.
    @ViewBuilder private var whenPicker: some View {
        if model.draftWindowLabel == nil {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                DispatchHeading(text: "When")
                DispatchChipRow {
                    ForEach(DispatchNeedModel.When.allCases) { choice in
                        let on = model.when == choice
                        Button { model.when = on ? nil : choice } label: {
                            Text(choice.label)
                                .scaledFont(13.5, weight: .medium)
                                .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                                .padding(.horizontal, Spacing.s3)
                                .frame(minHeight: 36)
                                .background(on ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken, in: Capsule())
                                .contentShape(Capsule())
                                .pointerLift(cornerRadius: Radii.pill)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .accessibilityIdentifier("dispatch.need.when.\(choice.rawValue)")
                    }
                }
            }
        }
    }

    /// Nobody to ask yet: the server's calm Pulse ask, never an empty list (D2-INV-4).
    private func nobody(_ draft: DispatchDraftResponse) -> some View {
        DispatchPanel(identifier: "dispatch.need.nobody") {
            DispatchNote(text: "No local business on Pantopus can take this one yet.", icon: .info)
            if let text = draft.fallback?.text, !text.isEmpty {
                Text(text)
                    .scaledFont(14.5)
                    .foregroundStyle(Theme.Color.appText)
                    .padding(Spacing.s3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .fixedSize(horizontal: false, vertical: true)
                PrimaryButton(title: "Ask on Pulse") {
                    pulseAsk = PulseComposeSession()
                    path.append(.pulseAsk(text))
                }
                .accessibilityIdentifier("dispatch.need.pulseAsk")
            }
            // Not for something to buy, nor for work a licence covers: a task like that takes bids only from licensed
            // businesses. It starts from the scrubbed summary, not the words as typed: a task is public.
            if LaunchFeatures.openGigs, !draft.licenseRequired, draft.suggestedRoute != "wave_d_storefront" {
                Text("Want to pay someone for it? Post a task and people nearby send offers.")
                    .scaledFont(13.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                GhostButton(title: "Post a task") { path.append(.task(draft.dispatch?.scope?.summary ?? "")) }
                    .accessibilityIdentifier("dispatch.need.postTask")
            }
        }
    }

    // MARK: - The bar

    /// How many businesses the picker's Send goes to; nil while the step has no picker.
    private var askedCount: Int? {
        guard model.step == .drafted, model.draft?.rebook == nil || model.showsOthers, !model.pickable.isEmpty else { return nil }
        return model.pickable.filter { model.isPicked($0.id) }.count
    }

    private var canGoOn: Bool {
        switch model.step {
        case .asking, .drafting: model.canDraft
        case .drafted: askedCount ?? 0 > 0
        case .sent: false
        }
    }

    /// What the bar's button does in this step.
    private func goOn() async {
        guard model.step == .drafted else {
            typing = false
            return await model.makeDraft()
        }
        if model.startsCrewDay, askedCount == 1 { await model.startCrewDay() } else { await model.sendPicked() }
    }

    @ViewBuilder private var bar: some View {
        switch model.step {
        case .asking, .drafting:
            barFrame {
                PrimaryButton(title: "Continue", isLoading: model.step == .drafting, isEnabled: canGoOn) { await goOn() }
                    .accessibilityIdentifier("dispatch.need.continue")
            }
        case .drafted:
            if let count = askedCount {
                barFrame {
                    PrimaryButton(
                        title: count == 1 ? "Send to 1 business" : "Send to \(count) businesses",
                        isLoading: model.isSending,
                        isEnabled: canGoOn
                    ) { await goOn() }
                        .accessibilityIdentifier("dispatch.need.send")
                }
            }
        case .sent:
            EmptyView()
        }
    }
}

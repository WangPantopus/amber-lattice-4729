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
    @FocusState private var typing: Bool
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    let onClose: @MainActor () -> Void

    init(homeId: String?, prompt: String = "", onClose: @escaping @MainActor () -> Void) {
        _model = State(initialValue: DispatchNeedModel(homeId: homeId, prompt: prompt))
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    content
                }
                .padding(Spacing.s4)
                .animation(.snappy(duration: 0.2), value: model.step)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle("What do you need?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(isSent ? "Done" : "Cancel", action: onClose)
                        .accessibilityIdentifier("dispatch.need.close")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { bar }
            .navigationDestination(for: Route.self) { route in
                switch route {
                case let .request(id):
                    DispatchDetailView(dispatchId: id) { path.removeAll() }
                        .toolbar(.hidden, for: .navigationBar)
                case let .pulseAsk(text):
                    // D2-INV-4: nobody to ask, so a calm ask in the existing Pulse composer, theirs to edit or drop. As
                    // from every other door, they first pick where it goes: a post for people nearby needs a place.
                    PulseComposeFlowView(
                        prefillFeedIntent: .ask,
                        prefillBody: text,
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
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled(model.step == .drafted || model.isSending)
        .accessibilityIdentifier("dispatch.need")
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

    @ViewBuilder private var content: some View {
        switch model.step {
        case .asking, .drafting:
            asking
        case .drafted:
            drafted
        case let .sent(dispatch):
            sent(dispatch)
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

    private var asking: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Say it in your own words. Pantopus finds the right local business and asks privately.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            TextField("My gutters are overflowing, need someone this week", text: $model.prompt, axis: .vertical)
                .scaledFont(16)
                .lineLimit(3...8)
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
            if DispatchFlags.shared.isOn {
                GhostButton(title: "Sell, lend or give away something") { selling = true }
                    .accessibilityIdentifier("dispatch.need.sell")
                GhostButton(title: "Find one near me to buy, rent or borrow", isEnabled: model.canDraft) {
                    typing = false
                    await model.findNearby()
                }
                .accessibilityIdentifier("dispatch.need.find")
            }
            DispatchNote(text: "Businesses see your area and the job, never your street or your name, until you pick one.", icon: .lock)
        }
    }
}

extension DispatchNeedSheet {
    // MARK: - The draft

    @ViewBuilder private var drafted: some View {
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
            jobPanel(draft)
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
                Button("Edit") { model.editWords() }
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
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s2) {
                        ForEach(DispatchNeedModel.When.allCases) { choice in
                            let on = model.when == choice
                            Button(choice.label) { model.when = on ? nil : choice }
                                .scaledFont(13.5, weight: .medium)
                                .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                                .padding(.horizontal, Spacing.s3)
                                .frame(minHeight: 36)
                                .background(on ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken, in: Capsule())
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(on ? .isSelected : [])
                                .accessibilityIdentifier("dispatch.need.when.\(choice.rawValue)")
                        }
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
                PrimaryButton(title: "Ask on Pulse") { path.append(.pulseAsk(text)) }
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

    // MARK: - Sent

    /// What happens next, by who was asked.
    private static func sentNote(_ routeMode: String?) -> String {
        switch routeMode {
        case "favor": "We'll tell you when someone says yes. Nobody sees who else was asked."
        case "individual_paid": "Held on your card. We'll tell you when someone says yes; you pay when it's done."
        case "crew_day": "The crew prices the day. Nothing is booked until you approve it."
        case let mode? where mode.hasPrefix("item_"): "Watching quietly. You'll hear when one comes up near you."
        default: "Quotes show up in Needs you on Today as they arrive. Nothing is booked until you pick one."
        }
    }

    private func sent(_ dispatch: DispatchDTO) -> some View {
        DispatchPanel(identifier: "dispatch.need.sent") {
            HStack(spacing: Spacing.s3) {
                Icon(.checkCircle, size: 22, strokeWidth: 2.2, color: Theme.Color.success)
                    .accessibilityHidden(true)
                Text("Sent privately")
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            Text(Self.sentNote(dispatch.routeMode))
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            GhostButton(title: "See your request") { path.append(.request(dispatch.id)) }
                .accessibilityIdentifier("dispatch.need.open")
        }
    }

    // MARK: - The bar

    @ViewBuilder private var bar: some View {
        switch model.step {
        case .asking, .drafting:
            barFrame {
                PrimaryButton(title: "Continue", isLoading: model.step == .drafting, isEnabled: model.canDraft) {
                    typing = false
                    await model.makeDraft()
                }
                .accessibilityIdentifier("dispatch.need.continue")
            }
        case .drafted:
            let list = model.pickable
            if model.draft?.rebook == nil || model.showsOthers, !list.isEmpty {
                let count = list.filter { model.isPicked($0.id) }.count
                barFrame {
                    PrimaryButton(
                        title: count == 1 ? "Send to 1 business" : "Send to \(count) businesses",
                        isLoading: model.isSending,
                        isEnabled: count > 0
                    ) {
                        if model.startsCrewDay, count == 1 { await model.startCrewDay() } else { await model.sendPicked() }
                    }
                    .accessibilityIdentifier("dispatch.need.send")
                }
            }
        case .sent:
            EmptyView()
        }
    }

    private func barFrame(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(alignment: .top) {
                Theme.Color.appSurface
                    .overlay(alignment: .top) { Divider() }
                    .ignoresSafeArea(edges: .bottom)
            }
    }

    /// A Crew Day is within the next five days.
    private static var crewDays: ClosedRange<Date> {
        let calendar = Calendar.current
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date())) ?? Date()
        return tomorrow...(calendar.date(byAdding: .day, value: 4, to: tomorrow) ?? tomorrow)
    }
}

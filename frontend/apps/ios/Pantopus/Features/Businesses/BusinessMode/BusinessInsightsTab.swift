//
//  BusinessInsightsTab.swift
//  Pantopus
//
//  Business Mode's Customers · Insights: the screen the dashboard opens from its numbers, with the same ways on from it
//  (share the page's link, a Business Moment, nearby Pulse asks, Mail & Offers), each only where the person may.
//

import SwiftUI

struct BusinessInsightsTab: View {
    let context: BusinessTabContext
    /// The server lists the business among those the person may post Moments for; a failed read keeps the last answer.
    @State private var canShareMoment = false
    @State private var composer: MomentsComposerModel?
    @State private var toast: ToastMessage?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    var body: some View {
        BusinessInsightsView(
            businessId: context.businessId,
            shareText: context.shareText,
            onBack: {},
            actions: actions,
            embedded: true
        )
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await readMomentOption() }
        .fullScreenCover(isPresented: Binding(
            get: { composer != nil },
            set: { if !$0 { composer = nil } }
        )) {
            if let model = composer {
                MomentsComposer(model: model) {
                    composer = nil
                    guard model.hasPosted else { return }
                    let what = model.isBusinessMode ? "Business Moment" : "Moment"
                    toast = ToastMessage(text: "Your \(what) is on its way to the map.", kind: .success)
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s8)
                    .dismissToast(after: toast) { self.toast = nil }
            }
        }
    }

    /// What the page's buttons open. The server already left out what this person's role can't do.
    private var actions: BizInsightsActions {
        let id = context.businessId
        let push = context.push
        var actions = BizInsightsActions()
        actions.customers = { push(.businessCustomers(businessId: id, filter: "all")) }
        actions.money = { push(.businessMoney(businessId: id)) }
        actions.statement = { push(.businessStatement(businessId: id)) }
        actions.item = { push(.businessCatalog(businessId: id, itemId: $0)) }
        actions.asks = openAsks
        if LaunchFeatures.publicScheduling {
            actions.booking = { push(.scheduling(.hub(owner: .business(id: id)))) }
        }
        actions.shareMoment = shareMoment
        if let tabs {
            actions.reviews = { tabs.openBusinessTab(.businessCustomers, subTab: .reviews) }
        }
        if let sendMailer {
            actions.sendMailer = sendMailer
            actions.offer = { push(.businessMailOffers(businessId: id, starts: "coupon")) }
            actions.note = { push(.businessMailOffers(businessId: id, starts: "customer_note")) }
        }
        return actions
    }

    private var shareMoment: (@MainActor () -> Void)? {
        guard canShareMoment else { return nil }
        return { composer = MomentsComposerModel(initialBusinessId: context.businessId) }
    }

    /// Nearby Pulse asks are the inbox's Mentions.
    private var openAsks: (@MainActor () -> Void)? {
        guard context.access?.allows(.inbox) == true else { return nil }
        return { context.push(.businessInbox(businessId: context.businessId, section: .mentions)) }
    }

    private var sendMailer: (@MainActor () -> Void)? {
        let mailOffers = NavigationDrawerDestination.businessMailOffers
        guard mailOffers.isAvailableAtLaunch, mailOffers.isSwitchedOn, mailOffers.isAllowed(by: context.access) else { return nil }
        return { context.push(.businessMailOffers(businessId: context.businessId)) }
    }

    private func readMomentOption() async {
        guard let reply = try? await MomentsAPI.send(MomentsEndpoints.businessOptions, as: BusinessMomentsOptionsResponse.self)
        else { return }
        canShareMoment = reply.enabled && reply.businesses.contains { $0.id == context.businessId }
    }
}

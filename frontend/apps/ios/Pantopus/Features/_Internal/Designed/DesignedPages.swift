//
//  DesignedPages.swift
//  Pantopus
//
//  Debug builds only: the designed pages that aren't Today itself (`DesignedToday.swift`), shown with made-up content.
//

#if DEBUG

import SwiftUI
import UserNotifications

/// Everything that needs the person, by when.
struct DesignedNeedsList: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NeedsYouPage(model: NeedsYouNowModel(showing: DesignedDays.veryBusy), onBack: { dismiss() }, onOpen: { _ in }, onAct: { _, _ in })
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
    }
}

/// "Taken care of" with a regular coffee: the list, and beside or over it the one that was tapped.
struct DesignedCareView: View {
    var decision: Decision?
    var waitsForRefund = false
    @State private var opened: String?
    @State private var over = false
    @State private var shown: Decision?
    @Environment(\.dismiss) private var dismiss

    private struct Row: Identifiable {
        let id: String
        let look: NeedsYouLook
        let title: String
        let line: String
        var badge: String?
    }

    private var rows: [Row] {
        [
            Row(
                id: "coffee",
                look: DesignedDecisions.coffee,
                title: "Oat cortado",
                line: waitsForRefund ? "Waits for your refund" : "Tomorrow, pickup 7:42",
                badge: "Weekdays"
            ),
            Row(id: "walk", look: DesignedDecisions.people, title: "Saturday walk", line: "Checking the rain again Friday at 8"),
            Row(
                id: "golf",
                look: NeedsYouLook(.flag, Theme.Color.home, Theme.Color.homeBg),
                title: "Friday golf",
                line: "Under $60. We\u{2019}ll ask first."
            ),
            Row(
                id: "bins",
                look: NeedsYouLook(.trash, Theme.Color.home, Theme.Color.homeBg),
                title: "Bins on Wednesday",
                line: "Sam said yes"
            )
        ]
    }

    var body: some View {
        ListBesideDetail(opened: $opened) { beside in
            VStack(spacing: 0) {
                TakenCareTopBar(
                    title: TakenCareSentences.title,
                    onBack: { dismiss() },
                    button: TakenCareTopBar.Button(title: TakenCareSentences.pauseAll, icon: .pause) {}
                )
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        TakenCareHeading(title: TakenCareSentences.comingUp)
                        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                            ForEach(rows) { row in
                                if row.id != rows.first?.id { TakenCareDivider() }
                                TakenCareRow(
                                    look: row.look,
                                    title: row.title,
                                    line: row.line,
                                    badge: row.badge,
                                    isOpen: beside && opened == row.id,
                                    identifier: "designed.care"
                                ) {
                                    if beside { opened = row.id } else { over = true }
                                }
                            }
                        }
                        TakenCareHeading(
                            title: TakenCareSentences.doneToday,
                            action: TakenCareHeading.Action(title: TakenCareSentences.earlier, identifier: "designed.earlier") {}
                        )
                        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                            TakenCareRow(
                                look: DesignedDecisions.coffee,
                                title: "Oat cortado",
                                line: "Picked up at 7:42 \u{00B7} $6.25",
                                identifier: "designed.receipt"
                            ) { shown = DesignedDecisions.receipt }
                            TakenCareDivider()
                            TakenCareRow(
                                look: NeedsYouLook.of("task"),
                                title: "Sam\u{2019}s sports bag",
                                line: "Out by the door at 7:31",
                                identifier: "designed.receipt"
                            ) {}
                        }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.bottom, Spacing.s10)
                }
            }
            .onChange(of: beside, initial: true) { _, beside in
                if beside, opened == nil, decision == nil { opened = "coffee" }
            }
        } detail: { _ in
            coffee { opened = nil }
        } placeholder: {
            Color.clear
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(isPresented: $over) {
            coffee { over = false }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
        }
        .decision($shown) { decision, tap in shown = DesignedFlow.next(decision, tap) }
        .opensDesigned(decision, in: $shown)
    }

    private func coffee(onBack: @escaping () -> Void) -> some View {
        RegularThingView(thing: DesignedDays.coffee, onBack: onBack) { tap in
            switch tap {
            case .change: shown = DesignedDecisions.change
            case .open: shown = DesignedDecisions.receipt
            default: break
            }
        }
    }
}

/// Ask Pantopus: a question, and one card that answers it.
struct DesignedAskView: View {
    enum Answer {
        case card, looking, nothingFits
    }

    let answer: Answer
    @State private var decision: Decision?
    @State private var stopped = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            TakenCareTopBar(title: "Ask Pantopus", onBack: { dismiss() })
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text("Lunch before my 1 o\u{2019}clock, something light")
                        .scaledFont(16)
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.vertical, Spacing.s3)
                        .background(Theme.Color.primarySolid, in: UnevenRoundedRectangle(
                            topLeadingRadius: 20, bottomLeadingRadius: 20, bottomTrailingRadius: 6, topTrailingRadius: 20
                        ))
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .padding(.leading, 46)
                    switch answer {
                    case .card: card
                    case .looking: looking
                    case .nothingFits: nothing
                    }
                }
                .padding(Spacing.s4)
            }
            bottom
        }
        .background(Theme.Color.appBg)
        .readableColumn()
        .toolbar(.hidden, for: .navigationBar)
        .decision($decision) { shown, tap in decision = DesignedFlow.next(shown, tap) }
    }

    @ViewBuilder private var card: some View {
        Text("Here\u{2019}s one that fits.").scaledFont(16).foregroundStyle(Theme.Color.appText)
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            DecisionView(decision: inCard, choice: .constant(nil)) { tap in decision = DesignedFlow.next(DesignedDecisions.lunch, tap) }
                .padding(.vertical, Spacing.s4)
        }
    }

    private var inCard: Decision {
        var lunch = DesignedDecisions.lunch
        lunch.ifNothing = nil
        return lunch
    }

    private var looking: some View {
        HStack(spacing: Spacing.s3) {
            if !stopped { ProgressView().tint(Theme.Color.magic) }
            Text(stopped ? "Stopped. Nothing was ordered." : "Looking for lunch near work\u{2026}")
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private var nothing: some View {
        PlaceGroupSurface(horizontalPadding: 18) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Nothing fits in 45 minutes").scaledFont(19, weight: .semibold).foregroundStyle(Theme.Color.appText)
                Text("Harbor Deli is the nearest fit, but you\u{2019}d be back at 1:10, after your 1:00 meeting starts.")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.bottom, Spacing.s2)
                NeedsYouActs(acts: [
                    NeedsYouActLabel(title: "See Harbor Deli", isMain: false) {},
                    NeedsYouActLabel(title: "Change my ask", isMain: false) {}
                ])
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 18)
        }
    }

    @ViewBuilder private var bottom: some View {
        if answer == .looking, !stopped {
            TakenCareWideButton(title: "Stop", identifier: "designed.stop") { stopped = true }
                .padding(Spacing.s4)
        } else {
            HStack {
                Text("Ask for anything").scaledFont(16).foregroundStyle(Theme.Color.appTextMuted)
                Spacer()
                Icon(.arrowUp, size: 18, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    .frame(width: 40, height: 40)
                    .background(Theme.Color.primarySolid, in: Circle())
            }
            .padding(.leading, Spacing.s5)
            .padding(.trailing, Spacing.s2)
            .frame(minHeight: 56)
            .background(Theme.Color.appSurface, in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1))
            .padding(Spacing.s4)
            .accessibilityHidden(true)
        }
    }
}

/// A business's own Home: the same card, in its violet.
struct DesignedCafeHome: View {
    var opens: Decision?
    @State private var decision: Decision?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let quick: [(icon: PantopusIcon, title: String)] = [
        (.creditCard, "Take payment"), (.circleSlash, "Mark sold out"), (.fileText, "Send invoice"), (.camera, "Post a Moment")
    ]

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Button { dismiss() } label: { Icon(.menu, size: 22, color: Theme.Color.appText).frame(width: 44, height: 44) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Back")
                VStack(alignment: .leading, spacing: 1) {
                    Text("Mill Caf\u{E9}").scaledFont(22, weight: .bold).foregroundStyle(Theme.Color.appText)
                    Text("Open for orders").scaledFont(14, weight: .semibold).foregroundStyle(Theme.Color.business)
                }
                Spacer(minLength: 0)
                Icon(.messageCircle, size: 21, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .padding(Spacing.s2)
            .background(Theme.Color.businessBg)
            ScrollView {
                WideColumns {
                    needs.placeColumn(.leading, order: 0)
                    tiles.placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .wideColumnsScreen()
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .decision($decision) { _, _ in decision = nil }
        .opensDesigned(opens, in: $decision)
    }

    private var needs: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(NeedsYouSentences.title)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .padding(.vertical, 10)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 14) {
                        NeedsYouPicture(look: .of("business_orders"), size: 46)
                        VStack(alignment: .leading, spacing: 4) {
                            Text("2 new orders").scaledFont(19, weight: .semibold).foregroundStyle(Theme.Color.appText)
                            Text("The oldest has waited 4 minutes").scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    NeedsYouActs(
                        acts: [NeedsYouActLabel(title: "See the orders", isMain: true) {}],
                        fill: Theme.Color.businessSolid
                    )
                }
                .padding(.vertical, Spacing.s4)
                PlaceRowDivider()
                Button { decision = DesignedDecisions.tableForCafe } label: {
                    HStack {
                        Text("A table for 7 on Saturday?").scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    }
                    .frame(minHeight: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            TakingCareLine(words: "Pantopus is taking care of 2 things", isPaused: false) {}
                .padding(.top, Spacing.s2)
        }
    }

    private var tiles: some View {
        // Two by two on a phone as well; one under the other at the largest text sizes.
        LazyVGrid(
            columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: typeSize.isAccessibilitySize ? 1 : 2),
            spacing: 10
        ) {
            ForEach(Self.quick, id: \.title) { item in
                VStack(alignment: .leading, spacing: 10) {
                    Icon(item.icon, size: 21, color: Theme.Color.business)
                    Text(item.title).scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            }
        }
        .padding(.top, Spacing.s4)
    }
}

/// The lock screen's three notices, sent by this phone to itself, so they are seen where they will really be.
enum DesignedNotices {
    static let category = "DESIGNED_COFFEE"

    struct Notice {
        let title: String
        let body: String
        var hasButtons = false
    }

    static let first = Notice(
        title: "We\u{2019}ll order your coffee at 7:30",
        body: "Oat cortado, Mill Caf\u{E9}, pickup 7:42. Skip by 7:25 if you don\u{2019}t want it.",
        hasButtons: true
    )
    static let ready = Notice(title: "Your coffee is ready", body: "Mill Caf\u{E9}. Your first meeting is at 9:00.")
    static let refused = Notice(
        title: "No coffee this morning", body: "Mill Caf\u{E9} couldn\u{2019}t take your order. You weren\u{2019}t charged."
    )

    /// In five seconds, time enough to lock the screen. The same id each time: one notice for one thing, updated in place.
    static func send(_ notice: Notice) async {
        let center = UNUserNotificationCenter.current()
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
        var categories = await center.notificationCategories()
        categories.insert(UNNotificationCategory(
            identifier: category,
            actions: [
                UNNotificationAction(identifier: "DESIGNED_SKIP", title: "Skip today", options: []),
                UNNotificationAction(identifier: "DESIGNED_CHANGE", title: "Change", options: [.foreground])
            ],
            intentIdentifiers: []
        ))
        center.setNotificationCategories(categories)
        let content = UNMutableNotificationContent()
        content.title = notice.title
        content.body = notice.body
        if notice.hasButtons { content.categoryIdentifier = category }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)
        await NotificationLine.add(UNNotificationRequest(identifier: "designed.coffee", content: content, trigger: trigger))
    }
}

#endif

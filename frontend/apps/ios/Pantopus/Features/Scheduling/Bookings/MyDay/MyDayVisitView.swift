//
//  MyDayVisitView.swift
//  Pantopus
//
//  One visit of My day: when it is, how long, and where, until it ends. It is read again every 15 seconds, so one that
//  was moved, canceled or given to somebody else goes. The page closes when the visit ends or the app is left.
//

import SwiftUI

struct MyDayVisitView: View {
    @State private var model: MyDayVisitModel
    private let businessId: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    init(businessId: String, stop: MyDayStop) {
        _model = State(wrappedValue: MyDayVisitModel(businessId: businessId, stop: stop))
        self.businessId = businessId
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            BizTopBar(title: title) { dismiss() }
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    MyDayBusinessName(businessId: businessId)
                    content
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s4)
            }
            .refreshable { await Task { await model.read() }.value }
        }
        .readableColumnBesideFoldWhereAlone()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await model.read()
                try? await Task.sleep(for: .seconds(15))
            }
        }
        // Back with the signal: the first good answer decides again.
        .onChange(of: NetworkMonitor.shared.isOnline) { _, isOnline in
            if isOnline { Task { await model.read() } }
        }
        .task(id: model.stop) {
            // One that is over already was opened to look back: it has no address, and stays.
            let left = model.stop.end.timeIntervalSinceNow
            guard left > 0 else { return }
            try? await Task.sleep(for: .seconds(left))
            if !Task.isCancelled { close() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { close() }
        }
        .onDisappear { model.clear() }
        .accessibilityIdentifier("scheduling.myDayVisit")
    }

    private func close() {
        model.clear()
        dismiss()
    }

    private var title: String {
        if case let .shown(row, _, _) = model.phase { return row.title }
        return "Visit"
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .checking:
            BizCard(padding: Self.inset) {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Shimmer(width: 110, height: 13)
                    Shimmer(width: 190, height: 20)
                    Shimmer(width: 150, height: 13)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Checking this visit")
        case let .shown(row, checked, isOld):
            if isOld {
                BizNote(tone: .warning, icon: .wifiOff, text: "No connection. Last checked \(clock(checked)).")
                    .accessibilityIdentifier("scheduling.myDayVisit.lastChecked")
            }
            details(row)
        case .changed:
            BizCard(padding: Self.inset) {
                Text("This visit has changed. Check My day for the latest schedule.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityIdentifier("scheduling.myDayVisit.changed")
        case .denied:
            MyDayProblem(text: "You don't have access to this team's schedule.") { await model.retry() }
        case .failed:
            MyDayProblem(text: "We couldn't check this visit.") { await model.retry() }
        }
    }

    /// The weekday too, when that was on another day.
    private func clock(_ time: Date) -> String {
        MyDayTime.clock(time, on: SchedulingTime.isoDay(Date(), tz: model.tz), tz: model.tz)
    }

    private static let inset = EdgeInsets(top: Spacing.s4, leading: Spacing.s4, bottom: Spacing.s4, trailing: Spacing.s4)

    private func details(_ row: MyDayRow) -> some View {
        BizCard(padding: Self.inset) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(MyDayTime.name(of: model.stop.day, tz: model.tz))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(MyDayTime.range(row.start, row.end, on: model.stop.day, tz: model.tz))
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("\(MyDayTime.length(row.start, row.end)) · \(MyDayTime.zoneName(model.tz))")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if let place = row.visit?.whereText, !place.isEmpty, row.end > Date() {
                    Divider().padding(.vertical, Spacing.s1)
                    HStack(alignment: .top, spacing: Spacing.s4) {
                        Text("Where")
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Text(place)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.trailing)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                    }
                    .font(.system(size: 14))
                    .accessibilityIdentifier("scheduling.myDayVisit.where")
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}

//
//  CrewDayKeptReport.swift
//  Pantopus
//
//  A report that is still on this phone, where its worker can't miss it: on the stop, on the day and on the list of days,
//  also when nothing of them could be read.
//

import SwiftUI

/// Every kept report of a list or a day, first on its page.
struct CrewDayKeptReports: View {
    /// One day's or one stop's; all of them on the list of days.
    var dayId: String?
    var homeId: String?
    var homes: [CrewDayHomeDTO] = []
    @State private var opened: CrewDayReport?

    private static func kept(_ dayId: String?, _ homeId: String?) -> [CrewDayReport] {
        CrewDayReports.shared.mine.filter { (dayId == nil || $0.dayId == dayId) && (homeId == nil || $0.homeId == homeId) }
    }

    /// Also while one is being read: it may go meanwhile, and its sheet then says so.
    static func any(dayId: String? = nil, homes: [CrewDayHomeDTO] = []) -> Bool {
        !kept(dayId, nil).isEmpty || CrewDayReports.shared.reading != nil || CrewDayKeptStops.any(dayId: dayId, homes: homes)
    }

    var body: some View {
        let kept = Self.kept(dayId, homeId)
        if !kept.isEmpty || opened != nil || CrewDayKeptStops.any(dayId: dayId, homeId: homeId, homes: homes) {
            VStack(spacing: Spacing.s3) {
                // Stopped work comes before finished work.
                CrewDayKeptStops(dayId: dayId, homeId: homeId, homes: homes)
                ForEach(kept) { report in
                    let state = CrewDayReportWords(report)
                    CrewDayRowButton(icon: state.icon, identifier: "crewDay.keptReport", onOpen: { opened = report }, content: {
                        Text(state.title).scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                        Text(report.place).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
                    })
                }
            }
            .environment(\.mainButtonKind, .business)
            .onChange(of: opened) { _, report in CrewDayReports.shared.reading = report?.homeId }
            .onDisappear { if opened != nil { CrewDayReports.shared.reading = nil } }
            .sheet(item: $opened) { report in
                CrewDayKeptReportSheet(homeId: report.homeId) { opened = nil }
            }
        }
    }
}

/// Business Mode itself didn't load, and only its Home is on the bar: one way to what this phone keeps of Crew Day's work
/// for this business. It names no home and no address; the page it opens shows what the person may still see.
struct CrewDayKeptWork: View {
    let businessId: String
    let onOpen: @MainActor () -> Void

    private var isKept: Bool {
        let store = CrewDayReports.shared
        guard let account = store.account else { return false }
        let routes = store.routes.filter { $0.account == account }
        if routes.contains(where: { $0.businessId == businessId && !$0.stops.isEmpty }) { return true }
        // A report or a stop names no business: one whose route is no longer kept shows too.
        let elsewhere = Set(routes.filter { $0.businessId != nil && $0.businessId != businessId }.map(\.dayId))
        return (store.mine.map(\.dayId) + store.stops.mine.map(\.dayId)).contains { !elsewhere.contains($0) }
    }

    var body: some View {
        if isKept {
            CrewDayRowButton(icon: .smartphone, identifier: "crewDay.keptWork", onOpen: onOpen) {
                Text("Crew Day work kept on this phone").scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                Text("Open it to report a problem or finished work.").scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
            }
            .environment(\.mainButtonKind, .business)
            .padding(Spacing.s4)
            .padBottomActionWidth()
        }
    }
}

extension View {
    /// Under a Business Mode page whose own access read failed (`shows`): see `CrewDayKeptWork`.
    func crewDayKeptWork(of businessId: String, shows: Bool, onOpen: @escaping @MainActor () -> Void) -> some View {
        safeAreaInset(edge: .bottom, spacing: Spacing.s0) {
            if shows { CrewDayKeptWork(businessId: businessId, onOpen: onOpen) }
        }
    }
}

/// Where a kept report stands, in the same words everywhere.
@MainActor
struct CrewDayReportWords {
    let title: String
    let words: String
    let tone: String
    let icon: PantopusIcon

    init(_ report: CrewDayReport) {
        let count = report.photos.count == 1 ? "1 photo" : "\(report.photos.count) photos"
        switch report.stage {
        case .draft:
            title = "Report started, not sent"
            words = "It's on this device only. Open the stop to finish it."
            (tone, icon) = ("neutral", .pencil)
        case .waiting where CrewDayReports.shared.stops.stop(of: report.homeId)?.isWaiting == false:
            title = "Report on this device"
            words = "Read the response to your stop, then open the report to review and send it."
            (tone, icon) = ("warn", .smartphone)
        case .waiting where CrewDayReports.shared.sending == report.homeId:
            title = "Sending \(count)"
            words = "Keep the app open if you can. If it stops, we try again when you open it."
            (tone, icon) = ("info", .uploadCloud)
        case .waiting where CrewDayReports.shared.needsWayIn(report.homeId):
            title = "Saved on this device, not sent"
            words = "\(CrewDaySkippedWords.title). \(CrewDaySkippedWords.words) Don't delete the app before that."
            (tone, icon) = ("warn", .smartphone)
        case .waiting where CrewDayReports.shared.behind.contains(report.homeId):
            title = "Saved on this device, not sent"
            words = "Something else has to happen at this home first. Your report goes by itself once it can."
            (tone, icon) = ("warn", .smartphone)
        case .waiting:
            title = "Saved on this device, not sent"
            words = "The household hasn't been told yet. It goes by itself when you're online or open the app again. Don't delete the "
                + "app before that."
            (tone, icon) = ("warn", .smartphone)
        case .needsYou:
            title = "Your report didn't go through"
            words = (report.said.map { "\($0) " } ?? "") + "The household hasn't been told. Your photos are still on this device."
            (tone, icon) = ("warn", .alertCircle)
        case .offRoute:
            title = "This route isn't yours any more"
            words = "The report wasn't sent, and the address is closed on your device. If you did this work, tell your manager. "
                + "Your photos stay here until you remove them."
            (tone, icon) = ("neutral", .info)
        }
    }
}

/// Where a report stands and what can be done about it.
struct CrewDayReportCard: View {
    let report: CrewDayReport
    /// Opens it again to change it, where its stop is open.
    var onEdit: (@MainActor () -> Void)?

    var body: some View {
        let state = CrewDayReportWords(report)
        CrewDayStateCard(tone: state.tone, title: state.title, words: state.words) {
            if [.waiting, .needsYou].contains(report.stage), !CrewDayReports.shared.stops.waits(report.homeId) {
                PrimaryButton(
                    title: report.stage == .waiting ? "Try sending now" : "Send it again",
                    isLoading: CrewDayReports.shared.sending == report.homeId
                ) { CrewDayReports.shared.sendAgain(report) }
                    .accessibilityIdentifier("crewDay.report.send")
                if let onEdit, CrewDayReports.shared.sending != report.homeId {
                    GhostButton(title: "Change the report") { onEdit() }.accessibilityIdentifier("crewDay.report.edit")
                }
            }
        }
        .accessibilityIdentifier("crewDay.report.kept")
    }
}

/// One kept report, also when its stop can't be read: no signal after the app was closed, or a route that went to others.
struct CrewDayKeptReportSheet: View {
    let homeId: String
    let onClose: @MainActor () -> Void
    @State private var asksToRemove = false

    var body: some View {
        let reports = CrewDayReports.shared
        CrewDaySheet(title: "Your report", closes: "Close", detents: [.large], onClose: onClose) {
            if let report = reports.report(of: homeId) {
                CrewDayWords(text: report.place, isQuiet: true)
                CrewDayReportCard(report: report)
                CrewDayPanel(title: "In this report") {
                    photos(of: report)
                    if !report.summary.isEmpty { CrewDayWords(text: report.summary) }
                    CrewDayRows(rows: [
                        .init(label: "Finished", value: report.finishedAt.map { StorefrontTime.clock($0) } ?? "Not yet"),
                        .init(label: "Received by Pantopus", value: "Not confirmed yet")
                    ])
                }
                if reports.sending != homeId {
                    CrewDayQuietButton(title: "Remove it from this device") { asksToRemove = true }
                        .confirmationDialog("Remove this report?", isPresented: $asksToRemove, titleVisibility: .visible) {
                            Button("Remove it", role: .destructive) {
                                reports.remove(report)
                                onClose()
                            }
                        } message: {
                            Text("Its photos and note go for good, and it is never sent.")
                        }
                        .accessibilityIdentifier("crewDay.report.remove")
                }
            } else if reports.sent.contains(homeId) {
                CrewDayStateCard(
                    tone: "good",
                    title: reports.reportedBefore.contains(homeId) ? "Already reported" : "Sent and received",
                    words: reports.reportedBefore.contains(homeId)
                        ? "This stop was already reported. The household sees the first report."
                        : "The household can see it now."
                )
                .accessibilityIdentifier("crewDay.report.sent")
                PrimaryButton(title: "Done") { onClose() }
            }
        }
        .environment(\.mainButtonKind, .business)
    }

    private func photos(of report: CrewDayReport) -> some View {
        LazyVGrid(
            columns: [GridItem(.adaptive(minimum: 92, maximum: 140), spacing: Spacing.s2)],
            alignment: .leading,
            spacing: Spacing.s2
        ) {
            ForEach(Array(report.photos.enumerated()), id: \.element.id) { index, photo in
                Color.clear
                    .aspectRatio(1, contentMode: .fit)
                    .overlay {
                        if let picture = CrewDayReports.shared.photo(photo, of: report) {
                            Image(uiImage: picture).resizable().scaledToFill().allowsHitTesting(false)
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityElement()
                    .accessibilityLabel("Photo \(index + 1), \(photo.path == nil ? "on this device" : "received")")
            }
        }
    }
}

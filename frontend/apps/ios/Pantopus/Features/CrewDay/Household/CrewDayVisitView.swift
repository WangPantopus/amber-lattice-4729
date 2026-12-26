//
//  CrewDayVisitView.swift
//  Pantopus
//
//  One household's visit: the agreement as it stands, what happens next, whose move it is and by when, and the private
//  conversation. Everything it says and offers is the server's; an action this app doesn't know is left out.
//

import SwiftUI

struct CrewDayVisitView: View {
    @State private var model: CrewDayVisitModel
    @State private var photos: CrewDayPhotoTray?
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen
    private static let top = "crewDay.top"
    private static let thread = "crewDay.thread"

    init(visitId: String, reviews: Bool, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayVisitModel(id: visitId, reviews: reviews))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Your visit", onBack: onBack, action: nil, scalesType: true)
            if let visit = model.visit {
                ScrollViewReader { proxy in
                    CrewDayColumns(onRefresh: model.load) { sections(visit, proxy: proxy) }
                        .onChange(of: model.stepped) { withAnimation { proxy.scrollTo(Self.top, anchor: UnitPoint(x: 0.5, y: 0.05)) } }
                }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This visit isn't available") { await model.load() }
            }
        }
        .readsAgain { await model.load() }
        .crewDayToast($model.toast)
        .sheet(item: $model.sheet) { sheet in
            if let visit = model.visit { CrewDayVisitSheet(sheet: sheet, visit: visit, model: model) }
        }
        .onChange(of: model.visit?.request != nil && Self.takesPhotos(model.visit), initial: true) { _, takes in
            guard takes, photos == nil, let visit = model.visit else { return }
            photos = CrewDayPhotoTray(place: .price(visitId: visit.id), most: 3, kept: visit.request?.photos ?? [])
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.visit")
    }

    private static func takesPhotos(_ visit: CrewDayVisitDTO?) -> Bool {
        ["price_pending", "waitlisted"].contains(visit?.status ?? "")
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> some View {
        let day = visit.day
        header(visit).id(Self.top).crewDaySection(.leading, 0)
        CrewDayStateCard(tone: visit.state.tone, title: visit.state.title, words: visit.state.body, deadline: visit.state.deadlineLine) {
            if let progress = day.card?.progress { CrewDayProgress(committed: progress.committed, needed: progress.needed) }
        }
        .crewDaySection(.leading, 1)
        if let work = visit.work { finished(work).crewDaySection(.leading, 2) }
        if let problem = visit.problem { report(problem).crewDaySection(.leading, 3) }
        steps(visit, proxy: proxy).crewDaySection(.leading, 4)
        if visit.quote != nil || visit.agreement != nil { price(visit).crewDaySection(.leading, 5) }
        included(visit).crewDaySection(.leading, 6)
        if let photos, Self.takesPhotos(visit) { pricePhotos(photos).crewDaySection(.leading, 7) }
        if let crew = day.crew {
            CrewDayPanel { CrewDayCrewLine(crew: crew, onOpen: opener(of: crew)) }.crewDaySection(.trailing, 8)
        }
        CrewDayPanel(title: "Messages with \(crewName(visit))", identifier: Self.thread) {
            CrewDayThread(items: visit.thread, side: .household, other: crewName(visit), canWrite: visit.canMessage) { await model.send($0)
            }
        }
        .id(Self.thread)
        .crewDaySection(.trailing, 9)
        if visit.calendar != nil || (day.canShare && day.card == nil) { keeping(visit).crewDaySection(.trailing, 10) }
        if visit.status == "paid" { remind(visit).crewDaySection(.trailing, 11) }
    }

    private func crewName(_ visit: CrewDayVisitDTO) -> String {
        visit.day.crew?.name ?? "the crew"
    }

    private func opener(of crew: CrewDayCrewDTO) -> (@MainActor () -> Void)? {
        guard let username = crew.username, !username.isEmpty else { return nil }
        return { open(.business(username: username)) }
    }

    private func header(_ visit: CrewDayVisitDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("\(visit.day.streetLabel), \(visit.day.city)")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(visit.day.title)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            CrewDayWhen(text: visit.visit.text, isOff: visit.visit.off)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func finished(_ work: CrewDayVisitDTO.Work) -> some View {
        CrewDayPanel(title: "The finished work", identifier: "crewDay.work") {
            CrewDayPhotoGrid(photos: work.photos, label: "Photo of the finished work", leads: true)
            if let summary = work.summary { CrewDayWords(text: summary) }
        }
    }

    private func report(_ problem: CrewDayVisitDTO.Problem) -> some View {
        CrewDayPanel(title: "Your report", identifier: "crewDay.report") {
            Text(problem.kindLabel).scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
            if let note = problem.note { CrewDayWords(text: note) }
            CrewDayPhotoGrid(photos: problem.photos, label: "Photo from your report")
            if let outcome = problem.outcomeText, !outcome.isEmpty {
                CrewDayWords(text: outcome)
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .accessibilityIdentifier("crewDay.report.outcome")
            }
        }
    }

    /// What the household can do now, the most useful first. While the day still needs homes, sharing it comes first.
    private func steps(_ visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> some View {
        VStack(spacing: Spacing.s3) {
            if model.sheet == nil { CrewDayProblemNote(text: model.problem) }
            if visit.day.card != nil, visit.day.canShare {
                VStack(spacing: 6) {
                    CrewDayShareButton(offer: visit.day, isMain: true)
                    note("Only the public invitation is shared.").multilineTextAlignment(.center)
                }
            }
            ForEach(visit.actions) { action in
                if let perform = perform(action.key, visit: visit, proxy: proxy) {
                    CrewDayActionButton(action: action, busy: model.busy, perform: perform)
                    if action.key == "approve_extra", let hold = visit.extra?.holdText { note(hold) }
                }
            }
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func perform(_ key: String, visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> (@MainActor () -> Void)? {
        switch key {
        case "receipt":
            guard let receipt = visit.receipt, receipt.path != nil, !receipt.invoiceId.isEmpty else { return nil }
            return { open(.invoice(id: receipt.invoiceId)) }
        case "ask_another_day":
            return { withAnimation { proxy.scrollTo(Self.thread, anchor: .top) } }
        default:
            return model.step(for: key)
        }
    }

    /// Before reserving, the price; after it, the agreement and its card.
    private func price(_ visit: CrewDayVisitDTO) -> some View {
        let items = visit.quote?.items ?? visit.agreement?.items ?? []
        let total = visit.quote?.totalCents ?? visit.agreement?.totalCents ?? 0
        let tax = visit.quote?.taxCents ?? visit.agreement?.taxCents ?? 0
        var rows: [CrewDayRows.Row] = []
        if let address = visit.address { rows.append(.init(label: "Your home", value: address.short)) }
        rows += CrewDayPriceRows.rows(items: items, total: total, tax: tax)
        if let agreement = visit.agreement { rows.append(.init(label: agreement.cardText, value: agreement.cardStatus)) }
        return CrewDayPanel(title: visit.agreement == nil ? "Your price" : "Your agreement", identifier: "crewDay.price") {
            CrewDayRows(rows: rows)
            if let scope = visit.quote?.scope ?? visit.agreement?.scope, !scope.isEmpty { CrewDayWords(text: scope) }
        }
    }

    private func included(_ visit: CrewDayVisitDTO) -> some View {
        CrewDayPanel(title: "What's included") {
            CrewDayChecks(items: visit.day.included)
            if !visit.day.excluded.isEmpty { CrewDayLabelled(label: "Extra:", text: visit.day.excluded.joined(separator: ". ") + ".") }
            if visit.work == nil, let prep = visit.day.prepNote, !prep.isEmpty { CrewDayLabelled(label: "Before the visit:", text: prep) }
        }
    }

    private func pricePhotos(_ tray: CrewDayPhotoTray) -> some View {
        CrewDayPanel(title: "Photos for your price", identifier: "crewDay.pricePhotos") {
            CrewDayWords(text: "Optional. They help the crew price your home. Only the crew and Pantopus see them.", isQuiet: true)
            CrewDayPhotoPicker(tray: tray) {
                Task { await model.run("photos", CrewDayEndpoints.photos(visit: model.id, paths: tray.paths)) }
            }
        }
    }

    /// The calendar and the invitation.
    private func keeping(_ visit: CrewDayVisitDTO) -> some View {
        FittingColumns(minimum: 200, spacing: Spacing.s2) {
            if visit.calendar != nil {
                CrewDayIconButton(title: "Add to calendar", icon: .calendarPlus) { model.open(.calendar) }
                    .accessibilityIdentifier("crewDay.calendar")
            }
            if visit.day.canShare, visit.day.card == nil { CrewDayShareButton(offer: visit.day) }
        }
    }

    private func remind(_ visit: CrewDayVisitDTO) -> some View {
        CrewDayChoice(
            title: "Remind me next season",
            detail: "We ask first. Nothing is ever booked for you.",
            isBox: true,
            isOn: visit.remindNextSeason
        ) {
            Task { await model.run("remind", CrewDayEndpoints.remind(visit: visit.id, isOn: !visit.remindNextSeason)) }
        }
        .disabled(model.busy != nil)
        .accessibilityIdentifier("crewDay.remind")
    }
}

/// A price as it is shown everywhere: its lines, then the total with the tax inside it.
enum CrewDayPriceRows {
    static func rows(items: [CrewDayLineDTO], total: Int, tax: Int) -> [CrewDayRows.Row] {
        let under = tax > 0 ? "Includes \(CrewDayMoney.text(tax)) sales tax" : nil
        return items.map { .init(label: $0.label, value: $0.priceCents.map(CrewDayMoney.text) ?? "") }
            + [.init(label: "Total", value: CrewDayMoney.text(total), isStrong: true, under: under)]
    }
}

/// Only the public invitation is ever shared: never a private price, an address or who has booked.
struct CrewDayShareButton: View {
    let offer: CrewDayOfferDTO
    var isMain = false
    var title = "Share with a neighbor"
    @State private var isSharing = false

    var body: some View {
        Group {
            if isMain {
                PrimaryButton(title: title) { isSharing = true }
            } else {
                CrewDayIconButton(title: title, icon: .share) { isSharing = true }
            }
        }
        .systemShareSheet(isPresented: $isSharing) { Self.items(offer) }
        .accessibilityIdentifier("crewDay.share")
    }

    static func items(_ offer: CrewDayOfferDTO) -> [Any] {
        let words = "\(offer.title), \(offer.dateText), \(offer.windowText). See what's included and check a price for your home."
        return URL(string: offer.shareUrl).map { [words, $0] } ?? [words]
    }
}

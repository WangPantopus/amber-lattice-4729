//
//  QuoteSendViewModel.swift
//  Pantopus
//
//  The draft behind the quote sheet (business Wave C): one line at the start
//  (what, price), everything else asked for with one tap. The server says what
//  the customer pays and what the business gets as the draft changes
//  (`…/quotes/preview`), and one `client_request_id` goes with a draft across
//  its retries, so a lost answer or a second tap never sends two. "Change
//  quote" starts from the quote as it was sent; sending it replaces that one.
//

import Foundation
import Logging
import Observation

@Observable
@MainActor
final class QuoteSendViewModel: Identifiable {
    /// What can be added to a quote, hidden until asked for.
    enum Extra: String, CaseIterable, Identifiable {
        case deposit
        case when
        case note
        case goodUntil
        case tax

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .deposit: "Deposit"
            case .when: "When"
            case .note: "Note"
            case .goodUntil: "Good until"
            case .tax: "Sales tax"
            }
        }

        /// What VoiceOver says for its chip.
        var spoken: String {
            switch self {
            case .deposit: "Add a deposit"
            case .when: "Add a time"
            case .note: "Add a note"
            case .goodUntil: "Change how long it's good for"
            case .tax: "Add sales tax"
            }
        }
    }

    enum Phase: Equatable {
        case ready
        /// Reading the quote being changed.
        case loading
        case failed(message: String)
    }

    let businessId: String
    /// Nil while answering a quote request (Track A dispatch): who asked comes only with the quote.
    let customer: InvoiceRecipientDTO?
    /// The quote this one will replace.
    let replacing: BusinessQuoteCardDTO?
    /// A private quote request this quote answers (`POST /api/dispatch/invites/:id/respond`), instead of a customer.
    var dispatch: DispatchQuoteTarget?

    private(set) var phase: Phase

    // MARK: Draft

    /// A line filled from one of the business's services remembers which, and the lines of a quote being changed all
    /// remember its service. A line emptied out is a new line: what is typed into it next isn't the service it held.
    var lines = [QuoteDraftLine()] {
        didSet { dropServices { $0.isBlank } }
    }

    private(set) var extras: Set<Extra> = []
    var depositText = ""
    var taxText = ""
    var note = ""
    var visits: QuoteVisitTerms?
    var startAt: Date
    /// Minutes; nil for no set length.
    var duration: Int?
    var goodUntil: Date
    /// A changed quote's own title, when it isn't only its first line's words.
    private(set) var title: String?

    /// The business's services, to fill the line with one tap.
    private(set) var services: [BusinessCatalogItemDTO] = []

    // MARK: The server's answers

    /// For the draft as priced so far; nil until a line has a price.
    private(set) var preview: BusinessQuotePreviewResponse?
    private(set) var isPreviewing = false
    private(set) var previewError: String?
    /// Where the business is: its 9:00 AM is what the sheet's times mean.
    private(set) var timeZone = TimeZone.current
    /// The server has said where that is; until then the sheet's times are the phone's.
    @ObservationIgnored private var knowsTimeZone = false
    private(set) var isSending = false
    private(set) var sendError: String?

    let offersTax: Bool
    private let api: APIClient
    private let logger = Logger(label: "app.pantopus.ios.QuoteSend")
    @ObservationIgnored private var previewTask: Task<Void, Never>?
    @ObservationIgnored private var hasLoaded = false
    /// The draft a request id was made for: a retry of it keeps the id.
    @ObservationIgnored private var pending: (draft: SendBusinessQuoteRequest, id: String)?

    init(
        businessId: String,
        customer: InvoiceRecipientDTO?,
        replacing: BusinessQuoteCardDTO? = nil,
        offersTax: Bool,
        api: APIClient = .shared
    ) {
        self.businessId = businessId
        self.customer = customer
        self.replacing = replacing
        self.offersTax = offersTax
        self.api = api
        phase = replacing == nil ? .ready : .loading
        let now = Date()
        goodUntil = Calendar.current.date(byAdding: .day, value: 14, to: now) ?? now
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: now) ?? now
        startAt = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) ?? tomorrow
    }

    var isChange: Bool {
        replacing != nil
    }

    /// Something is written: a stray swipe doesn't lose it, only Cancel does.
    var isWritten: Bool {
        phase == .ready && (visits != nil || !extras.isEmpty || lines.contains { !$0.isBlank })
    }

    func load() async {
        guard !hasLoaded else { return }
        hasLoaded = true
        if let replacing {
            await loadQuote(replacing.id)
        } else {
            async let zone: Void = loadTimeZone()
            // Cut short, or it failed: the next opening reads again.
            if await !loadServices() { hasLoaded = false }
            await zone
            if !knowsTimeZone { hasLoaded = false }
        }
    }

    func retry() async {
        hasLoaded = false
        phase = replacing == nil ? .ready : .loading
        await load()
    }

    private func loadQuote(_ id: String) async {
        do {
            let sent: BusinessQuoteDetailResponse = try await api.request(BusinessQuotesEndpoints.quote(id: id))
            guard let change = sent.change, !change.lineItems.isEmpty else {
                // Accepted, replaced or closed since the card was drawn.
                phase = .failed(message: "This quote can't be changed any more.")
                return
            }
            // Its days and times are the business's.
            if let zone = sent.card.timeZone.flatMap(TimeZone.init(identifier:)) { adopt(zone) }
            fill(from: change)
            phase = .ready
        } catch {
            hasLoaded = false
            guard !Task.isCancelled else { return }
            phase = .failed(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load this quote."))
        }
    }

    private func fill(from change: BusinessQuoteChangeDTO) {
        // The quote doesn't say which line its service was for: each line it came with keeps it.
        lines = change.lineItems.map {
            QuoteDraftLine(
                what: $0.description,
                price: QuoteDraft.typed($0.amountCents),
                quantity: $0.quantity,
                serviceId: change.catalogItemId
            )
        }
        // A title of its own stays; one that is only the first line's words (the server keeps 120 of them) follows
        // that line.
        let first = lines[0].what
        let isFirstLine = change.title == first || change.title.map { $0.utf16.count >= 120 && first.hasPrefix($0) } == true
        title = isFirstLine ? nil : change.title
        if let cents = change.depositCents, cents > 0 {
            depositText = QuoteDraft.typed(cents)
            extras.insert(.deposit)
        }
        if let cents = change.taxCents, cents > 0 {
            taxText = QuoteDraft.typed(cents)
            extras.insert(.tax)
        }
        if let start = QuoteTime.date(change.startAt) {
            startAt = start
            duration = change.durationMin
            extras.insert(.when)
        }
        if let words = change.note, !words.isEmpty {
            note = words
            extras.insert(.note)
        }
        if let last = QuoteTime.day(change.expiresAt, in: timeZone) {
            goodUntil = last
            extras.insert(.goodUntil)
        }
    }

    /// Services fill the first line while nothing is typed in it.
    var showsServices: Bool {
        !isChange && !services.isEmpty && lines.count == 1 && lines[0].isBlank
    }

    func use(_ service: BusinessCatalogItemDTO) {
        // A price range leaves the price to type.
        let hasOnePrice = (service.priceMaxCents ?? 0) <= (service.priceCents ?? 0)
        var line = lines[0]
        line.what = service.name
        line.price = hasOnePrice ? service.priceCents.map(QuoteDraft.typed) ?? "" : ""
        line.serviceId = service.id
        lines[0] = line
    }

    func addLine() {
        guard lines.count < 20 else { return }
        lines.append(QuoteDraftLine())
    }

    func removeLine(_ id: UUID) {
        guard lines.count > 1 else { return }
        lines.removeAll { $0.id == id }
    }

    var offeredExtras: [Extra] {
        Extra.allCases.filter { !extras.contains($0) && ($0 != .tax || offersTax) }
    }

    func has(_ extra: Extra) -> Bool {
        extras.contains(extra)
    }

    func add(_ extra: Extra) {
        extras.insert(extra)
    }

    func remove(_ extra: Extra) {
        extras.remove(extra)
        switch extra {
        case .deposit: depositText = ""
        case .tax: taxText = ""
        case .note: note = ""
        case .when: duration = nil
        case .goodUntil: break
        }
    }

    /// The lengths offered, with the changed quote's own.
    var durations: [Int] {
        QuoteTime.durations(with: duration)
    }

    /// A deposit can't be asked for before payouts are set up; a quote without one can.
    var needsPayouts: Bool {
        extras.contains(.deposit) && preview?.payoutsReady == false
    }

    var depositError: String? {
        guard extras.contains(.deposit) else { return nil }
        if case let .failure(error) = QuoteDraft.amount(depositText, named: "deposit") { return error.message }
        return preview?.depositError
    }

    // MARK: - What the money is

    /// Changes whenever something the preview depends on changes.
    var previewInput: String {
        let typed = lines.map { "\($0.price)|\($0.quantity)" }.joined(separator: ";")
        return "\(phase)#\(typed)#\(extras.contains(.tax) ? taxText : "")#\(extras.contains(.deposit) ? depositText : "")"
    }

    /// Asks the server again about 300 ms after the last change. With no price typed there is nothing to say.
    func schedulePreview() {
        previewTask?.cancel()
        guard phase == .ready else { return }
        let items = QuoteDraft.pricedItems(lines)
        guard !items.isEmpty else {
            preview = nil
            previewError = nil
            isPreviewing = false
            return
        }
        let body = BusinessQuotePreviewRequest(
            customerUserId: customer?.id,
            lineItems: items,
            taxCents: try? QuoteDraft.amount(extras.contains(.tax) ? taxText : "", named: "sales tax").get(),
            depositCents: try? QuoteDraft.amount(extras.contains(.deposit) ? depositText : "", named: "deposit").get()
        )
        // An answer to a "What do you need?" request is priced for that requester on the server.
        let endpoint = dispatch?.previewEndpoint(items: items, taxCents: body.taxCents, depositCents: body.depositCents)
            ?? BusinessQuotesEndpoints.preview(businessId: businessId, body: body)
        isPreviewing = true
        previewTask = Task { [weak self, api] in
            do {
                try await Task.sleep(for: .milliseconds(300))
                let answer: BusinessQuotePreviewResponse = try await api.request(endpoint)
                guard !Task.isCancelled, let self else { return }
                preview = answer
                previewError = nil
                isPreviewing = false
                if let zone = answer.timeZone.flatMap(TimeZone.init(identifier:)) { adopt(zone) }
            } catch {
                guard !Task.isCancelled, let self else { return }
                // No figures rather than another draft's.
                preview = nil
                previewError = MoneyErrorBody.message(for: error, fallback: "Couldn't work out the fees. Try again.")
                isPreviewing = false
            }
        }
    }

    // MARK: - Sending

    /// `POST …/quotes`. The sent quote, or nil when it stays (the sentence is in `sendError`).
    func send() async -> BusinessQuoteSentResponse? {
        guard !isSending, phase == .ready else { return nil }
        sendError = nil
        let draft: SendBusinessQuoteRequest
        switch makeDraft() {
        case let .failure(error):
            sendError = error.message
            return nil
        case let .success(made):
            draft = made
        }
        if pending?.draft != draft { pending = (draft, UUID().uuidString.lowercased()) }
        guard let requestId = pending?.id else { return nil }
        var body = draft
        body.clientRequestId = requestId
        isSending = true
        defer { isSending = false }
        do {
            let sent: BusinessQuoteSentResponse = try await api.request(
                BusinessQuotesEndpoints.send(businessId: businessId, body: body)
            )
            pending = nil
            return sent
        } catch {
            sendError = MoneyErrorBody.message(for: error, fallback: "Couldn't send this quote. Try again.")
            // A service since deleted has no field to take it out of: the next send goes without it.
            if MoneyErrorBody.from(error)?.field == "catalog_item_id" { dropServices { _ in true } }
            return nil
        }
    }
}

private extension QuoteSendViewModel {
    func makeDraft() -> Result<SendBusinessQuoteRequest, DraftError> {
        guard let customer else { return .failure(DraftError("Check this quote and try again.")) }
        do {
            let items = try QuoteDraft.items(lines).get()
            let deposit = try QuoteDraft.amount(extras.contains(.deposit) ? depositText : "", named: "deposit").get()
            let tax = try QuoteDraft.amount(extras.contains(.tax) ? taxText : "", named: "sales tax").get()
            if let noteProblem { return .failure(DraftError(noteProblem)) }
            let hasTime = extras.contains(.when)
            return .success(SendBusinessQuoteRequest(
                customerUserId: customer.id,
                title: title,
                lineItems: items,
                taxCents: tax,
                depositCents: deposit,
                startAt: hasTime ? QuoteTime.text(startAt) : nil,
                durationMin: hasTime ? duration : nil,
                note: customerNote,
                expiresAt: extras.contains(.goodUntil) ? QuoteTime.dayText(goodUntil, in: timeZone) : nil,
                catalogItemId: quotedServiceId,
                replacesQuoteId: replacing?.id,
                clientRequestId: ""
            ))
        } catch let error as DraftError {
            return .failure(error)
        } catch {
            return .failure(DraftError("Check this quote and try again."))
        }
    }
}

// MARK: - Answering a quote request (Track A dispatch)

extension QuoteSendViewModel {
    /// The same draft, as a quote to whoever asked; nil when it stays (the sentence is in `sendError`).
    func sendAnswer() async -> DispatchRespondResponse? {
        guard let dispatch, !isSending, phase == .ready else { return nil }
        sendError = nil
        let made = DispatchQuoteBody.make(from: self, target: dispatch)
        guard case var .success(body) = made else {
            sendError = made.problem
            return nil
        }
        if let noteProblem {
            sendError = noteProblem
            return nil
        }
        body.quoteScopeNotes = customerNote
        body.clientRequestId = dispatch.requestId(for: body)
        isSending = true
        defer { isSending = false }
        do {
            let answer: DispatchRespondResponse = try await api.request(DispatchEndpoints.respond(inviteId: dispatch.inviteId, body: body))
            dispatch.sent()
            return answer
        } catch {
            sendError = DispatchFailure.message(error, fallback: "Couldn't send this quote. Try again.")
            return nil
        }
    }
}

// MARK: - The business's services, and where it is

private extension QuoteSendViewModel {
    /// The featured ones first. Best effort: without them the line is typed. False when they couldn't be read.
    func loadServices() async -> Bool {
        do {
            let answer: BusinessCatalogItemsResponse = try await api.request(
                BusinessesEndpoints.catalogItems(businessId: businessId, status: "active")
            )
            let named = answer.items.filter { !$0.name.isEmpty && $0.kind != "donation" }
            services = named.filter { $0.isFeatured == true } + named.filter { $0.isFeatured != true }
            return true
        } catch {
            logger.debug("services not read: \(error)")
            return false
        }
    }

    /// Where the business is, known before a price is typed: an empty preview says it. Best effort; until it
    /// answers the sheet's times are the phone's.
    func loadTimeZone() async {
        let body = BusinessQuotePreviewRequest(customerUserId: customer?.id, lineItems: [], taxCents: nil, depositCents: nil)
        let answer: BusinessQuotePreviewResponse? = try? await api.request(
            BusinessQuotesEndpoints.preview(businessId: businessId, body: body)
        )
        if let zone = answer?.timeZone.flatMap(TimeZone.init(identifier:)) { adopt(zone) }
    }

    /// The sheet's days and times are the business's. Until a time is asked for, the one offered is 9:00 AM tomorrow
    /// there. A time or a last day picked on a new quote before the place was known keeps what its clock said.
    func adopt(_ zone: TimeZone) {
        let phone = timeZone
        let picksWerePhones = !knowsTimeZone && replacing == nil
        timeZone = zone
        knowsTimeZone = true
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        if !extras.contains(.when) {
            let tomorrow = calendar.date(byAdding: .day, value: 1, to: Date()) ?? Date()
            startAt = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) ?? tomorrow
        } else if picksWerePhones {
            startAt = Self.sameClock(startAt, from: phone, in: calendar)
        }
        if picksWerePhones, extras.contains(.goodUntil) { goodUntil = Self.sameClock(goodUntil, from: phone, in: calendar) }
    }

    /// The same day and time on the clock, where `calendar` is.
    static func sameClock(_ date: Date, from zone: TimeZone, in calendar: Calendar) -> Date {
        var before = calendar
        before.timeZone = zone
        let clock = before.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        return calendar.date(from: clock) ?? date
    }

    /// The service the quote is for: the first line's that still has one. Words typed over a line keep its service;
    /// removing the line or emptying it drops it.
    var quotedServiceId: String? {
        lines.first { !$0.isBlank && $0.serviceId != nil }?.serviceId
    }

    /// Takes the service off the lines that match.
    func dropServices(where matches: (QuoteDraftLine) -> Bool) {
        guard lines.contains(where: { $0.serviceId != nil && matches($0) }) else { return }
        lines = lines.map { line in
            guard line.serviceId != nil, matches(line) else { return line }
            var cleared = line
            cleared.serviceId = nil
            return cleared
        }
    }
}

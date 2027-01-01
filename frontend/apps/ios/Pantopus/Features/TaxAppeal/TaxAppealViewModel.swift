//
//  TaxAppealViewModel.swift
//  Pantopus
//
//  "Tax appeal" (founder, 2026-12-26): whether the county values a home too high, and what its owner can do about it. The
//  server decides what is on the page. The packet is paid for on Stripe's page in the browser, which Apple allows in the
//  United States store without an entitlement (guideline 3.1.1(a)); on the way back the server asks Stripe, so nothing
//  here ever takes a payment's word for it.
//

import Foundation
import Observation
import StoreKit

@Observable
@MainActor
final class TaxAppealViewModel {
    enum State: Equatable {
        case loading
        case loaded(TaxAppealPageDTO)
        case error(message: String)
    }

    struct Notice: Equatable {
        let text: String
        var isError = false
    }

    /// A downloaded packet, for the share sheet on its own button.
    struct SharedPacket: Identifiable, Equatable {
        let id: String
        let url: URL
    }

    /// The payment page the person was sent to.
    private struct Payment {
        let homeId: String
        let reference: String
        var saidUnpaid = false
    }

    private(set) var state: State = .loading
    /// The action being done, by its id.
    private(set) var busy: String?
    private(set) var isConfirming = false
    /// What became of a payment, at the top of the page.
    var notice: Notice?
    /// What a tap just did, over the page wherever it is scrolled to.
    var toast: ToastMessage?
    var sharedPacket: SharedPacket?
    var deniedEvent: MagazineCalendarEvent?
    /// The store this device buys from lets the app open a payment page.
    private(set) var mayBuy = true
    /// Kept until the server says what became of it.
    @ObservationIgnored private var paying: Payment?
    /// Names one payment page, so tapping twice opens the same one. Stripe closes it after 31 minutes: a new one well before that.
    @ObservationIgnored private var request = (id: UUID().uuidString, at: Date.now)
    private static let requestLasts: TimeInterval = 20 * 60
    private var homeId: String?
    private var noticeDate: String?
    private let client: APIClient

    init(homeId: String?, client: APIClient = .shared) {
        self.homeId = homeId
        self.client = client
    }

    // MARK: Reading

    func load() async {
        if case .loaded = state { return }
        // Unknown (nobody signed in to the App Store) isn't another country.
        if let store = await StoreKit.Storefront.current { mayBuy = store.countryCode == "USA" }
        await read()
    }

    func refresh() async {
        await read()
    }

    func open(homeId: String) async {
        guard homeId != self.homeId || noticeDate != nil else { return }
        self.homeId = homeId
        noticeDate = nil
        notice = nil
        await read()
    }

    /// The date on the person's own notice: the server says whether it opens the packet.
    func use(noticeDate: String) async {
        self.noticeDate = noticeDate
        notice = nil
        await read()
    }

    private func read() async {
        do {
            let page: TaxAppealPageDTO = try await client.request(TaxAppealEndpoints.page(homeId: homeId, noticeDate: noticeDate))
            state = .loaded(page)
        } catch {
            if Task.isCancelled { return }
            // A page on screen stays; only the first read has nothing to show.
            if case .loaded = state {
                toast = ToastMessage(text: "Couldn't refresh. Check your connection and try again.", kind: .error)
                return
            }
            state = switch error as? APIError {
            case .forbidden: .error(message: "This home isn't yours to open. Open Tax appeal from one of your own homes.")
            case .notFound: .error(message: "Tax appeal isn't ready yet. Try again in a little while.")
            default: .error(message: "We couldn't load Tax appeal. Check your connection and try again.")
            }
        }
    }

    // MARK: Buying

    /// Stripe's page to open in the browser; nil when it couldn't be made.
    func startPayment(_ action: TaxAppealActionDTO) async -> URL? {
        guard busy == nil, let home = action.homeId else { return nil }
        busy = action.id
        notice = nil
        if Date.now.timeIntervalSince(request.at) > Self.requestLasts { renewRequest() }
        defer { busy = nil }
        do {
            let page: TaxAppealCheckoutDTO = try await client.request(
                TaxAppealEndpoints.checkout(homeId: home, requestId: request.id, noticeDate: noticeDate)
            )
            guard let url = URL(string: page.url) else { throw APIError.invalidURL }
            paying = Payment(homeId: home, reference: page.reference)
            return url
        } catch {
            renewRequest()
            toast = ToastMessage(text: "The payment page couldn't be opened. Nothing was charged. Try again.", kind: .error)
            // Bought on another device, or its date has passed since: the page says so once it is read again.
            if case .clientError = error as? APIError { await read() }
            return nil
        }
    }

    /// The person is back in the app: ask the server whether the page they were sent to was paid.
    func backFromPayment() async {
        guard let paying, !isConfirming else { return }
        isConfirming = true
        defer { isConfirming = false }
        do {
            let answer: TaxAppealPurchaseDTO = try await client.request(
                TaxAppealEndpoints.confirm(homeId: paying.homeId, reference: paying.reference)
            )
            self.paying = nil
            renewRequest()
            notice = answer.duplicate == true
                ? Notice(text: "You already had this packet, so this second payment is on its way back to your card. Your packet is below.")
                : Notice(text: "Payment received. Your packet is ready to download.")
            await read()
        } catch let APIError.clientError(status, _) where status == 409 {
            // Not paid: they came back without paying. Said once; the page stays open there, and may still be paid.
            if !paying.saidUnpaid { notice = Notice(text: "Nothing was charged.") }
            self.paying?.saidUnpaid = true
        } catch {
            if Task.isCancelled { return }
            notice = Notice(
                text: "We couldn't check the payment yet. Pull down to try again. If it was paid, don't pay again: your packet is safe.",
                isError: true
            )
        }
    }

    private func renewRequest() {
        request = (UUID().uuidString, .now)
    }

    // MARK: The packet and the reminder

    func download(_ action: TaxAppealActionDTO) async {
        guard busy == nil, let home = action.homeId else { return }
        busy = action.id
        defer { busy = nil }
        do {
            let data = try await client.requestData(TaxAppealEndpoints.pdf(homeId: home, valueYear: action.valueYear))
            // Cleared at the next launch and at sign-out, as every private export is.
            let name = (action.fileName ?? "property-value-review-packet.pdf").replacingOccurrences(of: "/", with: "-")
            let file = try HomeDocumentTemporaryFiles.makeDirectory().appendingPathComponent(name)
            try data.write(to: file, options: [.atomic, .completeFileProtection])
            sharedPacket = SharedPacket(id: action.id, url: file)
        } catch {
            if Task.isCancelled { return }
            toast = ToastMessage(text: "The packet couldn't be downloaded. Try again.", kind: .error)
        }
    }

    func remind(_ action: TaxAppealActionDTO) async {
        guard let event = MagazineCalendarEvent(reminder: action) else { return }
        switch await MagazineCalendar.add(event) {
        case .added: toast = ToastMessage(text: "Added to your calendar.")
        case .denied: deniedEvent = event
        case .failed: toast = ToastMessage(text: "Couldn't add it to your calendar. Try again.", kind: .error)
        }
    }
}

/// "2027-05-01", as the server writes a day, in the person's own calendar.
enum TaxAppealDay {
    static func date(_ day: String?, hour: Int = 0) -> Date? {
        let parts = (day ?? "").split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        let calendar = Calendar(identifier: .gregorian)
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: hour))
    }

    static func text(_ date: Date) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}

extension MagazineCalendarEvent {
    /// Nine in the morning on the day, with an alert then.
    init?(reminder action: TaxAppealActionDTO) {
        guard let start = TaxAppealDay.date(action.date, hour: 9) else { return nil }
        id = "tax-appeal-\(action.date ?? "")"
        title = action.title ?? "Property tax: look at your county's value"
        startsAt = start
        endsAt = start.addingTimeInterval(15 * 60)
        allDay = false
        timezone = nil
        location = nil
        notes = action.detail
        url = nil
        alertsAtStart = true
    }
}

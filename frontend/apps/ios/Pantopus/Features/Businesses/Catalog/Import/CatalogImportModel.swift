//
//  CatalogImportModel.swift
//  Pantopus
//
//  Bringing a catalog in (Wave D): a website, photos or a PDF of a menu, a spreadsheet or a trade's starter list is read
//  by the server into a list, the owner keeps and corrects what they want in one look, and one tap publishes it. A
//  read that takes longer than a few seconds is asked about every second and a half.
//

import Foundation
import Observation

/// The ways in, named as the server suggests them.
enum CatalogImportLane: String, Hashable, CaseIterable {
    case website = "url"
    case photos
    case till = "pos"
    case spreadsheet = "csv"
    case starter = "template"
}

/// One line of the review: what the import read, as the owner left it.
struct CatalogImportLine: Identifiable, Equatable {
    enum Mode {
        case order, book, quote, display
    }

    let id: String
    var isKept: Bool
    var name: String
    var kind: BusinessCatalogKind
    /// In dollars, as typed; empty is no price.
    var price: String
    var minutes: String
    var categoryId: String?
    let maxCents: Int?
    let unit: String?
    let detail: String?
    let imageURL: URL?
    /// What customers pick with it ("Size", "Milk").
    let optionNames: [String]
    /// It is in the catalog already: publishing updates it.
    let isUpdate: Bool
    let wantsPriceCheck: Bool

    init(_ item: CatalogImportItemDTO) {
        id = item.tempId
        isKept = item.selected
        name = item.name
        kind = BusinessCatalogKind(rawValue: item.kind) ?? .other
        price = item.priceCents.map(CatalogPrice.dollarsText) ?? ""
        minutes = item.durationMinutes.map(String.init) ?? ""
        categoryId = item.categoryTempId
        maxCents = item.priceMaxCents
        unit = item.priceUnit
        detail = item.description
        imageURL = item.sourceImageURL.flatMap(URL.init(string:))
        optionNames = item.modifiers.map(\.name)
        isUpdate = item.duplicateOfItemId != nil
        wantsPriceCheck = item.wantsPriceCheck && item.priceCents != nil
    }

    var cents: Int? {
        CatalogPrice.cents(price)
    }

    /// The range's top, while the price under it still is one.
    var topCents: Int? {
        guard let maxCents, let cents, maxCents > cents else { return nil }
        return maxCents
    }

    var problem: String? {
        if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "It needs a name." }
        return CatalogPrice.error(price, label: "price")
    }

    /// How customers will get it: the server's own rule (addendum I1), worked out again as the owner edits.
    var mode: Mode {
        switch kind {
        case .product, .menuItem:
            return (cents ?? 0) >= 100 && topCents == nil ? .order : .display
        case .service, .classSession, .rental:
            if let time = Int(minutes), (5...1440).contains(time) { return .book }
            return .quote
        case .event:
            return .quote
        case .membership, .donation, .other:
            return .display
        }
    }
}

@Observable
@MainActor
final class CatalogImportModel {
    struct Failure: Equatable {
        let text: String
        /// The other ways to offer, best first.
        let lanes: [CatalogImportLane]
    }

    enum Phase: Equatable {
        case choosing
        case reading(message: String)
        case reviewing
        case publishing
        case published(CatalogImportPublishedDTO)
    }

    private(set) var phase: Phase = .choosing
    private(set) var failure: Failure?
    private(set) var job: CatalogImportJobDTO?
    var lines: [CatalogImportLine] = []
    /// People can order what can be ordered, from the moment it is published.
    var takesOrders = true
    var takesBookings = true
    private(set) var templates: CatalogTemplatesResponse?

    let businessId: String
    private let api: APIClient
    private let uploader: MultipartUploader
    private var reading: Task<Void, Never>?

    init(
        businessId: String,
        templates: CatalogTemplatesResponse? = nil,
        api: APIClient = .shared,
        uploader: MultipartUploader = .shared
    ) {
        self.businessId = businessId
        self.templates = templates
        self.api = api
        self.uploader = uploader
    }

    // MARK: - What is on the review

    var kept: [CatalogImportLine] {
        lines.filter(\.isKept)
    }

    /// The categories with something in them, in the import's order, and what has none last.
    var sections: [(id: String?, name: String)] {
        let used = Set(lines.map(\.categoryId))
        let named = (job?.categories ?? []).sorted { $0.sortOrder < $1.sortOrder }.filter { used.contains($0.tempId) }
        let known = Set(named.map(\.tempId))
        let hasOthers = lines.contains { $0.categoryId.map { !known.contains($0) } ?? true }
        return named.map { ($0.tempId, $0.name) } + (hasOthers ? [(nil, named.isEmpty ? "Items" : "Other")] : [])
    }

    func lines(in section: String?) -> [CatalogImportLine] {
        guard let section else {
            let known = Set((job?.categories ?? []).map(\.tempId))
            return lines.filter { $0.categoryId.map { !known.contains($0) } ?? true }
        }
        return lines.filter { $0.categoryId == section }
    }

    func count(_ mode: CatalogImportLine.Mode) -> Int {
        kept.filter { $0.mode == mode }.count
    }

    var canPublish: Bool {
        !kept.isEmpty && kept.allSatisfy { $0.problem == nil }
    }

    func keep(_ on: Bool, all ids: [String]) {
        let ids = Set(ids)
        for index in lines.indices where ids.contains(lines[index].id) {
            lines[index].isKept = on
        }
    }

    // MARK: - Reading

    func loadTemplates() async {
        guard templates == nil else { return }
        templates = try? await StorefrontAPI.send(CatalogImportEndpoints.templates(businessId: businessId), api: api)
    }

    func read(website: String) {
        let address = website.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !address.isEmpty else { return }
        start("Opening your website\u{2026}") {
            try await StorefrontAPI.send(CatalogImportEndpoints.fromWebsite(businessId: self.businessId, url: address), api: self.api)
        }
    }

    func read(template key: String) {
        start("Getting the list\u{2026}") {
            try await StorefrontAPI.send(CatalogImportEndpoints.fromTemplate(businessId: self.businessId, key: key), api: self.api)
        }
    }

    func read(_ upload: MultipartUploader.CatalogUpload) {
        let message = switch upload {
        case let .photos(photos): photos.count == 1 ? "Reading your photo\u{2026}" : "Reading your photos\u{2026}"
        case .pdf: "Reading your PDF\u{2026}"
        case .csv: "Reading your file\u{2026}"
        }
        start(message) {
            try await self.uploader.importCatalog(businessId: self.businessId, upload)
        }
    }

    /// A file too big to be taken is said before it is sent.
    func fail(_ text: String) {
        failure = Failure(text: text, lanes: [])
    }

    func stopReading() {
        reading?.cancel()
        phase = .choosing
    }

    private func start(_ message: String, _ ask: @escaping () async throws -> CatalogImportJobResponse) {
        reading?.cancel()
        failure = nil
        phase = .reading(message: message)
        reading = Task {
            do {
                var job = try await ask().job
                // The server ends every read within a minute.
                let started = ContinuousClock.now
                while job.status == .running {
                    guard ContinuousClock.now - started < .seconds(75) else {
                        throw StorefrontFailure.unanswered(message: "That took too long. Please try again.")
                    }
                    if let said = job.progressMessage, !said.isEmpty { phase = .reading(message: said) }
                    try await Task.sleep(for: .milliseconds(1500))
                    let answer: CatalogImportJobResponse? = try? await StorefrontAPI.send(
                        CatalogImportEndpoints.job(businessId: businessId, jobId: job.id), api: api
                    )
                    job = answer?.job ?? job
                }
                try Task.checkCancellation()
                show(job)
            } catch let problem as StorefrontFailure {
                guard !Task.isCancelled else { return }
                failed(problem)
            } catch {
                if !Task.isCancelled { phase = .choosing }
            }
        }
    }

    private func show(_ job: CatalogImportJobDTO) {
        guard job.status == .readyForReview, !job.items.isEmpty else {
            phase = .choosing
            failure = Failure(
                text: job.errorMessage ?? "We couldn't find any items there. Try another way.",
                lanes: Self.lanes(job.suggestedLanes)
            )
            return
        }
        self.job = job
        lines = job.items.map(CatalogImportLine.init)
        phase = .reviewing
    }

    private func failed(_ problem: StorefrontFailure) {
        phase = .choosing
        var text = problem.message(or: "Couldn't read that. Please try again.")
        if problem.code == .aiQuotaExceeded, let at = StorefrontTime.date(problem.refusal?.details?.resetsAt) {
            text += " Next one: \(at.formatted(.dateTime.weekday(.wide).hour().minute()))."
        }
        failure = Failure(text: text, lanes: Self.lanes(problem.refusal?.details?.suggestedLanes ?? []))
    }

    private static func lanes(_ raw: [String]) -> [CatalogImportLane] {
        raw.compactMap(CatalogImportLane.init(rawValue:))
    }

    // MARK: - Publishing

    func backToReview() {
        failure = nil
        phase = .reviewing
    }

    func startOver() {
        failure = nil
        job = nil
        lines = []
        phase = .choosing
    }

    func publish() async {
        guard let job, canPublish, phase == .reviewing else { return }
        failure = nil
        phase = .publishing
        let used = Set(kept.compactMap(\.categoryId))
        let body = CatalogImportPublishBody(
            categories: job.categories.filter { used.contains($0.tempId) },
            items: kept.map { line in
                CatalogImportPublishBody.Item(
                    tempId: line.id,
                    categoryTempId: line.categoryId,
                    name: line.name.trimmingCharacters(in: .whitespacesAndNewlines),
                    kind: line.kind.rawValue,
                    priceCents: line.cents,
                    priceMaxCents: line.topCents,
                    durationMinutes: Int(line.minutes),
                    isOrderable: true,
                    enableBooking: true
                )
            },
            autoEnableBooking: takesBookings,
            enableOrderingNow: takesOrders && count(.order) > 0,
            replaceDuplicates: true
        )
        do {
            phase = try await .published(StorefrontAPI.send(
                CatalogImportEndpoints.publish(businessId: businessId, jobId: job.id, body: body), api: api
            ))
        } catch let problem as StorefrontFailure {
            phase = .reviewing
            if problem.code == .importExpired {
                startOver()
                failure = Failure(text: "That import is too old to publish. Start a new one.", lanes: [])
            } else {
                failure = Failure(text: problem.message(or: "Couldn't publish. Nothing was lost: try again."), lanes: [])
            }
        } catch {
            phase = .reviewing
        }
    }
}

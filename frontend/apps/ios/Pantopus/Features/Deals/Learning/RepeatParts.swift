//
//  RepeatParts.swift
//  Pantopus
//
//  The page of something that repeats (`docs/product/deal-agent/16-learning-screens.html`, 70): what runs now, its clock and caps, and
//  what each one asks for. What it started has pages of its own. And the sheets "Repeat this" opens, from a page and from the
//  question after something is finished.
//

import SwiftUI

/// "Running now", or what it started this time.
struct RepeatNow: View {
    let page: DealPageResponse
    let repeats: RepeatPage
    /// A search it started, by its id; a poster's task leads to its bids.
    let onOpen: (RepeatPage.Running) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealNote(text: repeats.often).accessibilityIdentifier("repeat.often")
            if !repeats.now.isEmpty {
                DealOverline(text: repeats.now.contains(where: \.isOn) ? "Running now" : "This time")
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(repeats.now) { one in
                        if one.id != repeats.now.first?.id { PlaceRowDivider() }
                        LearningRow(title: title(one), line: one.isOn ? one.endsLine : "Paused", identifier: "repeat.now") { onOpen(one) }
                    }
                }
            }
        }
    }

    /// Two tasks at once are told apart by their own names; a search is the one that runs.
    private func title(_ one: RepeatPage.Running) -> String {
        if page.role == "poster", let title = one.title { return title }
        return one.isOn ? "The search running now" : "The search it started"
    }
}

/// How it repeats, and what each one asks for.
struct RepeatTermsRows: View {
    let page: DealPageResponse

    var body: some View {
        DealOverline(text: "How it repeats")
        DealRowGroup(rows: page.rows, identifier: "repeat.rows")
        if !page.summary.isEmpty {
            DealOverline(text: "What each one asks for")
            DealRowGroup(rows: page.summary, identifier: "deal.terms")
        }
        if let promise = page.promise { DealNote(text: promise).accessibilityIdentifier("deal.promise") }
    }
}

/// What "Repeat this" opens, and what "Change it", "Review and start again" and "Read it again to go on" open.
enum RepeatSheet: Identifiable {
    case item(FindItemModel)
    case work(FindWorkModel)
    case tasks(RepeatTasksModel)
    /// "Change preferences" of a weekend plan.
    case weekend(PlanWeekendModel)

    var id: ObjectIdentifier {
        switch self {
        case let .item(model): model.id
        case let .work(model): model.id
        case let .tasks(model): model.id
        case let .weekend(model): model.id
        }
    }

    /// With what is saved.
    @MainActor
    init?(changing page: DealPageResponse) {
        if let model = PlanWeekendModel(changing: page) {
            self = .weekend(model)
            return
        }
        guard page.repeats != nil else { return nil }
        switch page.role {
        case "buyer": self = .item(FindItemModel(changing: page))
        case "helper": self = .work(FindWorkModel(changing: page))
        case "poster":
            guard let model = RepeatTasksModel(changing: page) else { return nil }
            self = .tasks(model)
        default: return nil
        }
    }

    /// With what is saved now; nil where it can't be read.
    @MainActor
    static func saved(id: String) async -> RepeatSheet? {
        let page: DealPageResponse? = try? await APIClient.shared.request(DealEndpoints.page(id: id))
        return page.flatMap { RepeatSheet(changing: $0) }
    }

    /// After something that went well: what kind of thing it was, never its price or its person.
    @MainActor
    init?(again: LearningAgain.Repeat) {
        switch again.role {
        case "buyer": self = .item(FindItemModel(again: again))
        case "helper": self = .work(FindWorkModel(again: again))
        case "poster": self = .tasks(RepeatTasksModel(clock: again.clock.read(RepeatTerms.self)))
        default: return nil
        }
    }
}

extension View {
    /// `onDone`: it is on, with its id.
    func repeats(_ sheet: Binding<RepeatSheet?>, onDone: @escaping (String) -> Void) -> some View {
        modifier(RepeatSheets(sheet: sheet, onDone: onDone))
    }
}

private struct RepeatSheets: ViewModifier {
    @Binding var sheet: RepeatSheet?
    let onDone: (String) -> Void

    func body(content: Content) -> some View {
        content.sheet(item: $sheet) { sheet in
            Group {
                switch sheet {
                case let .item(model):
                    FindItemView(model: model, isSheet: true, onBack: close, onFound: done)
                        .keepsTypedWords(model.isTouched, isBusy: model.reader.isSaving)
                case let .work(model):
                    FindWorkView(model: model, isSheet: true, onBack: close, onFound: done)
                        .keepsTypedWords(model.isTouched, isBusy: model.isSaving)
                case let .tasks(model):
                    RepeatTasksView(model: model, onBack: close, onStarted: done)
                        .keepsTypedWords(model.isTouched, isBusy: model.reader.isSaving)
                case let .weekend(model):
                    PlanWeekendView(model: model, isSheet: true, onBack: close, onBuilt: done)
                        .keepsTypedWords(model.isTouched, isBusy: model.reader.isSaving)
                }
            }
            .presentationSizingPageOnIPad()
            .sheetLeavesScreenColumn()
        }
    }

    private func close() {
        sheet = nil
    }

    private func done(_ id: String) {
        sheet = nil
        onDone(id)
    }
}

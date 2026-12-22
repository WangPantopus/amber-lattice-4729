//
//  QuotePreview.swift
//  Pantopus
//
//  The quote sheet and the final bill where the sheet is wide enough
//  (page-sized on an iPad held sideways): the fields on the left and, beside
//  them, in view while they scroll, the quote as the customer will read it or
//  the bill as it will go out, over the server's "Customer pays" and "You
//  get". The same layout as the shared forms' live preview. On a phone and a
//  narrower sheet the fields are alone, in one column, as before.
//

import SwiftUI

/// A quote's or a bill's fields, with what they come to beside them where both fit, over the sending bar.
@MainActor
struct QuoteFormBeside<Fields: View, Outcome: View, Bar: View>: View {
    let identifier: String
    /// Told the height of what is shown, for a card sized to it (`quoteCardHeight(_:)`).
    var contentHeight: Binding<CGFloat>?
    /// There is something to show beside the fields; without it they keep one column.
    var hasResult = true
    /// Told whether the result is beside them; where it isn't, they show it themselves.
    @ViewBuilder let fields: (_ isBeside: Bool) -> Fields
    @ViewBuilder let result: () -> Outcome
    @ViewBuilder let bar: () -> Bar

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?
    /// The fields' height, the result's and the bar's, each at its own.
    @State private var heights = Heights()

    private struct Heights: Equatable {
        var fields: CGFloat = 0
        var result: CGFloat = 0
        var bar: CGFloat = 0
    }

    private var layout: WizardWideLayout {
        let allowed = hasResult && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        return WizardWideLayout(width: allowed ? width : 0, hinge: hinge, hasRail: false, hasPreview: true)
    }

    var body: some View {
        let layout = layout
        let isBeside = layout.preview > 0
        let height = max(heights.fields, isBeside ? heights.result : 0) + heights.bar
        Group {
            // Picked by device, which a fold doesn't change, so the fields keep what is typed.
            if WideLayout.mayBeBigScreen {
                HStack(spacing: Spacing.s0) {
                    scroll(isBeside: isBeside)
                        .frame(width: isBeside ? layout.step : nil)
                        .frame(maxWidth: .infinity)
                    if isBeside {
                        LivePreviewColumn(layout: layout, identifier: "\(identifier).preview") { AnyView(resultColumn) }
                    }
                }
                .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .readsPlaceHinge($hinge)
            } else {
                scroll(isBeside: false)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            // The button sits under the fields it sends. In a stack, so a step without one is measured too.
            VStack(spacing: Spacing.s0) { bar() }
                .padding(.trailing, layout.previewRoom)
                .background(isBeside ? Theme.Color.appSurface : Color.clear)
                .overlay(alignment: .top) { if isBeside, heights.bar > 0 { Divider() } }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights.bar = $0 }
        }
        .onChange(of: height) { _, height in contentHeight?.wrappedValue = height }
    }

    private func scroll(isBeside: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                fields(isBeside)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: isBeside ? .infinity : 640)
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights.fields = $0 }
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var resultColumn: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            result()
        }
        // The preview's column pads it.
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights.result = $0 + 2 * Spacing.s4 }
    }
}

extension View {
    /// The card in the middle of an iPad window is as tall as the sheet's content (`QuoteFormBeside`'s) with its title
    /// bar, and scrolls past the window's height: a navigation stack has no height of its own. Phones keep their sheet.
    func quoteCardHeight(_ contentHeight: CGFloat) -> some View {
        modifier(QuoteCardHeight(contentHeight: contentHeight))
    }
}

private struct QuoteCardHeight: ViewModifier {
    let contentHeight: CGFloat
    @Environment(\.sheetIsFittedCard) private var isFittedCard

    /// The title bar over the content.
    private static let barRoom: CGFloat = 56

    func body(content: Content) -> some View {
        content.frame(idealHeight: isFittedCard ? max(360, contentHeight + Self.barRoom) : nil)
    }
}

/// The quote as whoever gets it will read it, as far as it is typed. The total and what the business gets are the
/// server's, in the figures under it.
@MainActor
struct QuotePreview: View {
    let viewModel: QuoteSendViewModel

    var body: some View {
        DraftPreviewCard(
            title: "Quote",
            who: viewModel.dispatch?.forText ?? "For \(viewModel.customer?.name ?? "your customer")",
            date: "Good until \(QuoteTime.dayWords(viewModel.goodUntil, in: viewModel.timeZone))",
            lines: viewModel.typedLines,
            emptyNote: "What you quote shows here as you type.",
            memo: nil
        ) {
            if viewModel.has(.when) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                    Icon(.calendar, size: 13, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(QuoteTime.words(viewModel.startAt, minutes: viewModel.duration, in: viewModel.timeZone))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if let deposit = viewModel.typedDeposit {
                Text("\(BusinessMoneyFormat.money(deposit)) deposit when they accept")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let note = viewModel.typedNote {
                Text(note)
                    .scaledFont(13)
                    .italic()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

private extension QuoteSendViewModel {
    /// The lines and the sales tax as typed so far. A price that can't be read yet is a dash.
    var typedLines: [BusinessInvoiceRow.LineItem] {
        var typed = lines.enumerated().compactMap { index, line -> BusinessInvoiceRow.LineItem? in
            guard !line.isBlank else { return nil }
            let what = line.what.trimmingCharacters(in: .whitespacesAndNewlines)
            let title = what.isEmpty ? "Line \(index + 1)" : what
            return BusinessInvoiceRow.LineItem(
                id: index,
                title: line.quantity > 1 ? "\(title) × \(line.quantity)" : title,
                amountLabel: BusinessMoneyFormat.lineTotal(BusinessMoneyFormat.cents(fromDollars: line.price), times: line.quantity)
            )
        }
        if has(.tax), case let .success(tax?) = QuoteDraft.amount(taxText, named: "sales tax") {
            typed.append(BusinessInvoiceRow.LineItem(id: -1, title: "Sales tax", amountLabel: BusinessMoneyFormat.money(tax)))
        }
        return typed
    }

    var typedDeposit: Int? {
        guard has(.deposit), case let .success(cents) = QuoteDraft.amount(depositText, named: "deposit") else { return nil }
        return cents
    }

    var typedNote: String? {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return has(.note) && !words.isEmpty ? words : nil
    }
}

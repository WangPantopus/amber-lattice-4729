//
//  QuotePreview.swift
//  Pantopus
//
//  The quote sheet and the final bill where the sheet is wide enough
//  (page-sized on an iPad): the fields on the left and, beside them, in view
//  while they scroll, the quote as the customer will read it or the bill as it
//  will go out, over the server's "Customer pays" and "You get". The same
//  layout as the shared forms' live preview. On a phone and a narrower sheet
//  the fields are alone, in one column, as before.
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
    @Environment(\.sheetFollowsContent) private var followsContent

    /// The title bar over the content.
    private static let barRoom: CGFloat = 56

    func body(content: Content) -> some View {
        content.frame(idealHeight: followsContent ? max(360, contentHeight + Self.barRoom) : nil)
    }
}

/// The quote as whoever gets it will read it, as far as it is typed, in the words of its card in their conversation. The
/// total is the server's.
@MainActor
struct QuotePreview: View {
    let viewModel: QuoteSendViewModel

    var body: some View {
        DraftPreviewCard(
            title: viewModel.title ?? "Quote",
            who: who,
            date: viewModel.lastDay.map { "Good until \(QuoteTime.lastDayWords($0, in: viewModel.timeZone))" },
            lines: viewModel.typedLines,
            emptyNote: "What you quote shows here as you type.",
            memo: nil
        ) {
            totals
            if viewModel.has(.when) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s1) {
                    Icon(.calendar, size: 13, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                        .accessibilityHidden(true)
                    Text(QuoteTime.words(viewModel.startAt, minutes: viewModel.sentDuration, in: viewModel.timeZone))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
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

    /// Who it is for; nobody for a request, whose words on the form ("For a request in Camas, WA") are only the business's.
    private var who: String? {
        guard viewModel.dispatch == nil else { return nil }
        let name = viewModel.customer?.name ?? "your customer"
        return viewModel.title == nil ? "For \(name)" : "Quote for \(name)"
    }

    /// What it comes to, what it was before a change, and what is due when.
    @ViewBuilder private var totals: some View {
        if let total = viewModel.quotedTotal {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                QuoteAmountRow(label: "Total", text: BusinessMoneyFormat.money(total), isTotal: true)
                if let before = viewModel.replacing, before.totalCents != total {
                    Text("was \(before.totalText)")
                        .scaledFont(12.5)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                // From the same answer as the total, so the three always add up.
                if viewModel.has(.deposit), let deposit = viewModel.preview?.depositText {
                    QuoteAmountRow(label: "Deposit now", text: deposit, isQuiet: true)
                    if let balance = viewModel.preview?.balanceText {
                        QuoteAmountRow(label: "Balance later", text: balance, isQuiet: true)
                    }
                }
            }
            // Still the last figures while the new ones are worked out.
            .opacity(viewModel.isPreviewing ? 0.5 : 1)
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

    /// The last day it can be accepted, as the server sets it: the one picked, else 14 days from now, and the job's own
    /// day when it starts before that. Nil for a Crew Day: its price stands until the day starts, whatever is picked here.
    var lastDay: Date? {
        guard dispatch?.isCrewDay != true else { return nil }
        let day = has(.goodUntil) ? goodUntil : Calendar.current.date(byAdding: .day, value: 14, to: Date()) ?? Date()
        return has(.when) ? min(day, startAt) : day
    }

    /// The length that goes out with its time: an answer to a request with none set is sent as an hour.
    var sentDuration: Int? {
        duration ?? (dispatch == nil ? nil : 60)
    }

    /// What they pay in all, worked out by the server; nil until a line has a price.
    var quotedTotal: Int? {
        guard let cents = preview?.quote.customerPaysCents, cents > 0 else { return nil }
        return cents
    }

    var typedNote: String? {
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return has(.note) && !words.isEmpty ? words : nil
    }
}

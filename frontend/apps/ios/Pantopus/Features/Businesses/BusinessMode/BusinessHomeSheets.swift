//
//  BusinessHomeSheets.swift
//  Pantopus
//
//  What Home's "Take payment" and "Send invoice or quote" open, over Home itself (spec 3.2 tab 1):
//  the counter's QR or a pay link, an invoice, or a quote, each the sheet its own screen shows, so closing it is back
//  on Home. Android: `BusinessHome.kt`.
//

import SwiftUI

/// A sheet over Business Mode's Home.
enum BusinessHomeSheet: String, Identifiable {
    case takePayment
    /// Which of the two, for someone who may send both.
    case invoiceOrQuote
    case invoice
    case quote

    var id: String {
        rawValue
    }
}

/// Business Mode's Home, and the sheets its buttons open.
struct BusinessHomeRoot<Home: View>: View {
    let businessId: String
    let onOpenPayouts: @MainActor () -> Void
    @ViewBuilder let home: (@escaping @MainActor (BusinessHomeSheet) -> Void) -> Home
    @State private var sheet: BusinessHomeSheet?
    /// Picked on the small sheet: it opens once that one has gone.
    @State private var next: BusinessHomeSheet?
    @State private var toast: ToastMessage?

    var body: some View {
        home { sheet = $0 }
            .sheet(item: $sheet, onDismiss: openNext) { content($0) }
            .overlay(alignment: .bottom) {
                if let toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s8)
                        .dismissToast(after: toast) { self.toast = nil }
                }
            }
            // The sheets' main buttons are violet, as the same sheets are in the tabs.
            .environment(\.mainButtonKind, .business)
    }

    @ViewBuilder
    private func content(_ sheet: BusinessHomeSheet) -> some View {
        switch sheet {
        case .takePayment:
            BusinessHomeSendSheet(businessId: businessId, tab: .counterQR, onSent: sent, onDismiss: close, onOpenPayouts: openPayouts)
        case .invoice:
            BusinessHomeSendSheet(businessId: businessId, tab: .named, onSent: sent, onDismiss: close, onOpenPayouts: openPayouts)
        case .invoiceOrQuote:
            BusinessInvoiceOrQuoteSheet { picked in
                next = picked
                close()
            }
        case .quote:
            BusinessHomeQuoteSheet(businessId: businessId, onSent: sent, onDismiss: close, onOpenPayouts: openPayouts)
        }
    }

    private func close() {
        sheet = nil
    }

    private func openNext() {
        guard let picked = next else { return }
        next = nil
        sheet = picked
    }

    private func sent(_ words: String) {
        close()
        toast = ToastMessage(text: words, kind: .success)
    }

    private func openPayouts() {
        close()
        onOpenPayouts()
    }
}

/// Money's own Send sheet, open on `tab`.
private struct BusinessHomeSendSheet: View {
    private let onSent: @MainActor (String) -> Void
    private let onDismiss: @MainActor () -> Void
    private let onOpenPayouts: @MainActor () -> Void
    @State private var model: BusinessSendViewModel

    init(
        businessId: String,
        tab: BusinessSendTab,
        onSent: @escaping @MainActor (String) -> Void,
        onDismiss: @escaping @MainActor () -> Void,
        onOpenPayouts: @escaping @MainActor () -> Void
    ) {
        self.onSent = onSent
        self.onDismiss = onDismiss
        self.onOpenPayouts = onOpenPayouts
        _model = State(initialValue: BusinessSendViewModel(businessId: businessId, tab: tab))
    }

    var body: some View {
        CreateBusinessInvoiceSheet(viewModel: model, onSent: onSent, onDismiss: onDismiss, onOpenPayouts: onOpenPayouts)
    }
}

/// "Send an invoice or a quote": which of the two.
private struct BusinessInvoiceOrQuoteSheet: View {
    let onPick: @MainActor (BusinessHomeSheet) -> Void
    /// The rows' own height, so nothing is cut off at the large text sizes.
    @State private var height: CGFloat = 240

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Send an invoice or a quote")
                .scaledFont(18, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, Spacing.s1)
            BusinessLinkRow(
                icon: .receiptText,
                title: "Send an invoice",
                line: "They pay it by card",
                identifier: "business.home.sendInvoice"
            ) { onPick(.invoice) }
            BusinessLinkRow(
                icon: .fileText,
                title: "Send a quote",
                line: "A price they can accept before you start",
                identifier: "business.home.sendQuote"
            ) { onPick(.quote) }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s6)
        .padding(.bottom, Spacing.s4)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("business.home.invoiceOrQuote")
        .dismissesOnEscape()
        .presentationDetentsFittingContentOnIPad([.height(height)], dragIndicator: .visible)
    }
}

/// A quote goes to someone the business knows: they are picked first, then the quote's own sheet opens for them.
private struct BusinessHomeQuoteSheet: View {
    private let businessId: String
    private let onSent: @MainActor (String) -> Void
    private let onDismiss: @MainActor () -> Void
    private let onOpenPayouts: @MainActor () -> Void
    @State private var people: BusinessSendViewModel
    @State private var quote: QuoteSendViewModel?

    init(
        businessId: String,
        onSent: @escaping @MainActor (String) -> Void,
        onDismiss: @escaping @MainActor () -> Void,
        onOpenPayouts: @escaping @MainActor () -> Void
    ) {
        self.businessId = businessId
        self.onSent = onSent
        self.onDismiss = onDismiss
        self.onOpenPayouts = onOpenPayouts
        _people = State(initialValue: BusinessSendViewModel(businessId: businessId, tab: .named))
    }

    var body: some View {
        if let quote {
            QuoteSendSheet(
                viewModel: quote,
                onSent: { _ in onSent("Quote sent.") },
                onDismiss: onDismiss,
                onOpenPayouts: onOpenPayouts
            )
        } else {
            whoFor
        }
    }

    private var whoFor: some View {
        NavigationStack {
            ScrollView {
                InvoiceRecipientPicker(
                    viewModel: people,
                    noOne: "No one found. You can send a quote to your customers, people you\u{2019}ve invoiced, booked or worked "
                        + "for, people who messaged your business, and your connections."
                )
                // One question, in a column in the middle of the page the quote itself needs.
                .frame(maxWidth: 560)
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Who is the quote for?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onDismiss)
                        .accessibilityIdentifier("business.home.quotePerson.cancel")
                }
            }
        }
        .presentationDragIndicator(.visible)
        // The quote opens in this same sheet: its size from the start, so the sheet doesn't jump under the finger.
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("business.home.quotePerson")
        .closesOnEscape("Cancel", perform: onDismiss)
        .task { await people.load() }
        .onChange(of: people.recipientQuery) { _, _ in people.searchRecipients() }
        .onChange(of: people.recipient) { _, person in
            guard let person else { return }
            // Sales tax where the invoice sheet offers it.
            quote = QuoteSendViewModel(businessId: businessId, customer: person, offersTax: people.offersTipsAndTax)
        }
    }
}

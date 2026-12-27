//
//  BookingAsk.swift
//  Pantopus
//
//  "Book one helper for me" (`docs/product/deal-agent/21-hiring-hold-contract.md`): the way to the permission's page from wherever a poster
//  gave the instructions, and what Pantopus waits for until somebody is booked.
//

import SwiftUI

/// The instructions whose permission is asked for.
struct BookingAsk: Identifiable, Hashable {
    let id: String
}

extension LetPantopusModel {
    /// The page that follows this sheet, once it was used.
    var bookingAsk: BookingAsk? {
        asksToBook ? ruleId.map(BookingAsk.init) : nil
    }
}

extension View {
    /// The permission's page over a task or its bids. `onEnd`: allowed or taken back, in the server's words; nil when it was only closed.
    func asksToBook(
        _ asked: Binding<BookingAsk?>,
        onChange: (@MainActor () -> Void)? = nil,
        onTask: (@MainActor () -> Void)? = nil,
        onEnd: @escaping @MainActor (String?) -> Void
    ) -> some View {
        sheet(item: asked) { one in
            HoldPermissionPage(
                dealId: one.id,
                onChange: after(asked, onChange),
                onTask: after(asked, onTask),
                onBack: {
                    asked.wrappedValue = nil
                    onEnd(nil)
                },
                onAllowed: { words in
                    asked.wrappedValue = nil
                    onEnd(words)
                },
                onTakenBack: { words in
                    asked.wrappedValue = nil
                    onEnd(words)
                }
            )
            .presentationSizingPageOnIPad()
            .sheetLeavesScreenColumn()
        }
    }

    /// One sheet closes before the next page opens.
    private func after(_ asked: Binding<BookingAsk?>, _ next: (@MainActor () -> Void)?) -> (@MainActor () -> Void)? {
        next.map { next in
            {
                asked.wrappedValue = nil
                Task {
                    try? await Task.sleep(for: .milliseconds(450))
                    next()
                }
            }
        }
    }
}

/// When Pantopus books by itself, what that waits for, or that the bank is being asked. "Change hours" stands right under it where the
/// hours are why.
struct BeforeBookingLine: View {
    let before: BeforeBooking
    let dealId: String
    let onHours: (HoursOfDeal) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            DealCard(title: before.line, tone: .plain, identifier: "booking.before")
            if let change = before.changeHours {
                DealQuietButton(act: DealAct(title: change.label, identifier: "hold.changeHours") {
                    onHours(.init(id: change.dealId ?? dealId))
                })
            }
        }
    }
}

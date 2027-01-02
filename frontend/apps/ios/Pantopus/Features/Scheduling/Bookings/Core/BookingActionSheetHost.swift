//
//  BookingActionSheetHost.swift
//  Pantopus
//
//  Stream I8 — the shared presenter for the locally-presented action sheets
//  (E3 approve/decline · E4 reschedule/reassign · E5 cancel/refund) so the inbox
//  (E1) and the booking detail (E2) present them identically. Each parent owns
//  an `activeSheet` and renders `BookingActionSheetView` in `.sheet(item:)`.
//

import SwiftUI

/// Which local action sheet is up, carrying its target booking. Sheets/modals
/// have no route — they are presented locally per the wiring contract.
enum BookingActionSheet: Identifiable, Equatable {
    case review(BookingDTO)
    case decline(BookingDTO)
    case reschedule(BookingDTO)
    /// A business's: someone else on its team, at the time it has.
    case reassign(BookingDTO)
    case cancel(BookingDTO)

    var id: String {
        switch self {
        case let .review(b): "review-\(b.id)"
        case let .decline(b): "decline-\(b.id)"
        case let .reschedule(b): "reschedule-\(b.id)"
        case let .reassign(b): "reassign-\(b.id)"
        case let .cancel(b): "cancel-\(b.id)"
        }
    }

    var booking: BookingDTO {
        switch self {
        case let .review(b), let .decline(b), let .reschedule(b), let .reassign(b), let .cancel(b): b
        }
    }

    /// Once it is done, a request waits no more. One that was moved or given to someone else goes on waiting.
    var isAnswer: Bool {
        switch self {
        case .review, .decline, .cancel: true
        case .reschedule, .reassign: false
        }
    }
}

/// Builds the right sheet for an `BookingActionSheet`, wiring its completion back
/// to the parent (which refreshes + dismisses). E3's "Pick another time instead"
/// hands off to the reschedule sheet via `onSwitchToReschedule`.
struct BookingActionSheetView: View {
    let sheet: BookingActionSheet
    let owner: SchedulingOwner
    let eventName: String?
    /// What cancelling gives back, when the server says.
    var cancelText: String?
    /// Opened from the booking, read whole: whether it is a quote's visit is known (`quote_visit`, decision 1).
    var knowsDetail = false
    var quoteVisit: QuoteVisitDTO?
    /// How many its service seats; nil from the list, where that isn't known.
    var seats: Int?
    let onCompleted: () async -> Void
    /// Closes the sheet too, reads the booking again and shows this beside it: someone else changed it first, or only
    /// part of what was asked could be done.
    let onSaid: (String) async -> Void
    var onSwitchToReschedule: ((BookingDTO) -> Void)?

    private var actions: BookingActions {
        BookingActions(owner: owner)
    }

    var body: some View {
        switch sheet {
        case let .review(booking):
            ApproveDeclineSheet(
                viewModel: ApproveDeclineViewModel(
                    owner: owner,
                    booking: booking,
                    eventName: eventName,
                    startInDecline: false,
                    actions: actions
                ),
                onCompleted: onCompleted,
                onSaid: onSaid,
                onProposeTime: onSwitchToReschedule.map { handler in { handler(booking) } }
            )
        case let .decline(booking):
            ApproveDeclineSheet(
                viewModel: ApproveDeclineViewModel(
                    owner: owner,
                    booking: booking,
                    eventName: eventName,
                    startInDecline: true,
                    actions: actions
                ),
                onCompleted: onCompleted,
                onSaid: onSaid,
                onProposeTime: onSwitchToReschedule.map { handler in { handler(booking) } }
            )
        case let .reschedule(booking):
            RescheduleReassignSheet(
                viewModel: RescheduleReassignViewModel(
                    owner: owner, booking: booking, actions: actions, tz: BookingsTime.displayTimeZone
                ),
                seats: seats,
                onCompleted: onCompleted,
                onSaid: onSaid
            )
        case let .reassign(booking):
            ReassignSheet(
                viewModel: ReassignViewModel(
                    owner: owner,
                    businessId: booking.ownerId ?? owner.businessIdValue ?? "",
                    booking: booking,
                    eventName: eventName,
                    actions: actions
                ),
                onCompleted: onCompleted,
                onSaid: onSaid
            )
        case let .cancel(booking):
            CancelRefundSheet(
                viewModel: CancelRefundViewModel(
                    owner: owner,
                    booking: booking,
                    eventName: eventName,
                    cancelText: cancelText,
                    quoteVisit: quoteVisit,
                    knowsQuoteVisit: knowsDetail,
                    actions: actions
                ),
                onCompleted: onCompleted,
                onSaid: onSaid
            )
        }
    }
}

extension BookingDetailViewModel {
    /// `BookingActionSheetView.onSaid`: the booking as it is now, with what the sheet had to say above it.
    func handleSheetSaid(_ words: String) async {
        await handleSheetCompleted()
        actionError = words
    }
}

extension BookingsInboxViewModel {
    /// `BookingActionSheetView.onSaid`: the list as it is now, and the booking open beside it, under what the sheet had to say.
    func handleSheetSaid(_ words: String, by sheet: BookingActionSheet) async {
        rowChanged(sheet.booking)
        await handleSheetCompleted(sheet)
        actionError = words
    }
}

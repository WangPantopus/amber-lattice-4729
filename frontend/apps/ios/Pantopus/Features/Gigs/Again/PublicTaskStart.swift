//
//  PublicTaskStart.swift
//  Pantopus
//
//  "Look for someone else": the ordinary composer, filled in with the same work. The person reviews and posts it themselves. It
//  holds no name of a helper, no note to one, no address and nothing of how to get in.
//

import SwiftUI

struct PublicTaskStart: Hashable {
    let title: String
    let words: String?
    let category: String?
    let minutes: Int?
    /// Only a time that is still ahead is taken along.
    let start: Date?

    init(title: String, words: String?, category: String?, minutes: Int?, start: Date?) {
        self.title = title
        self.words = words
        self.category = category
        self.minutes = minutes
        self.start = start.flatMap { $0 > Date() ? $0 : nil }
    }

    /// "1.5", as the composer's own field is typed.
    private var hours: String {
        guard let minutes, minutes > 0 else { return "" }
        let hours = (Double(minutes) / 60 * 100).rounded() / 100
        return hours == hours.rounded() ? "\(Int(hours))" : "\(hours)"
    }

    fileprivate var form: PostGigV1Form {
        PostGigV1Form(
            category: GigsCategory.from(backendKey: category),
            title: title,
            description: words ?? "",
            scheduledAt: start ?? Date().addingTimeInterval(86400),
            estimatedDuration: hours
        )
    }
}

extension View {
    /// The composer over this page; once it was posted, the new task in its place.
    func opensPublicTask(_ start: Binding<PublicTaskStart?>) -> some View {
        modifier(OpensPublicTask(start: start))
    }
}

private struct OpensPublicTask: ViewModifier {
    @Binding var start: PublicTaskStart?

    func body(content: Content) -> some View {
        content.navigationDestination(item: $start) { start in
            PostGigV1View(
                viewModel: PostGigV1ViewModel(initialState: PostGigV1State(form: start.form)),
                onClose: { self.start = nil },
                onPosted: { id in
                    self.start = nil
                    DeepLinkRouter.shared.handle(path: "/gigs/\(id)")
                }
            )
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .pushedPage(start)
        }
    }
}

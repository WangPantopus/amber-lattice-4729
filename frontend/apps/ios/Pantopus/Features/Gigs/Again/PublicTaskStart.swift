//
//  PublicTaskStart.swift
//  Pantopus
//
//  "Look for someone else": the ordinary composer, filled in with the same work. The person reviews and posts it themselves. It
//  holds no name of a helper, no note to one, no price, no list, no address and nothing of how to get in.
//

import SwiftUI

struct PublicTaskStart: Hashable {
    let title: String
    let words: String?
    let category: String?
    /// What the job includes; nil where the earlier task had no such list.
    let includes: [VisitIncluded]?
    let minutes: Int?
    /// Only a time that is still ahead is taken along.
    let start: Date?

    init(title: String, words: String?, category: String?, includes: [VisitIncluded]?, minutes: Int?, start: Date?) {
        self.title = title
        self.words = words
        self.category = category
        self.includes = includes
        self.minutes = minutes
        self.start = start.flatMap { $0 > Date() ? $0 : nil }
    }

    fileprivate var form: PostGigV1Form {
        var form = PostGigV1Form(
            category: GigsCategory.from(backendKey: category),
            title: title,
            description: words ?? "",
            scheduledAt: start ?? Date().addingTimeInterval(86400)
        )
        if let includes {
            form.requirements = includes.map { GigRequirementChoice(key: $0.key, by: $0.by == "poster" ? .poster : .helper) }
            form.requirementsCategory = category
        }
        if let minutes { form.pricing.length = GigTaskLength.nearest(to: Double(minutes) / 60) }
        return form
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

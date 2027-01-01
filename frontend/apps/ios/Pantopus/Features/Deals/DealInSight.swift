//
//  DealInSight.swift
//  Pantopus
//
//  Why something wasn't sent is brought into sight and read out: a refusal at the end of a sheet, or the row that has to be
//  filled in, which can be far above the button.
//

import SwiftUI

extension View {
    /// On a form's scroll view: a refusal is brought into sight and read out. It stands at the end, below what is seen.
    func bringsRefusalIntoSight(_ words: String?) -> some View {
        modifier(RefusalInSight(words: words))
    }
}

/// The first row that keeps something from being sent, once it was tried.
struct DealProblemPlace: Equatable {
    /// The `id` of the row.
    let id: String
    let words: String
    /// Each try brings it into sight again.
    let tries: Int

    /// At the top of a sheet whose terms were read again because they changed elsewhere: looking again begins there.
    static func changed(_ words: String, after last: DealProblemPlace?) -> DealProblemPlace {
        DealProblemPlace(id: changedElsewhere, words: words, tries: (last?.tries ?? 0) + 1)
    }

    static let changedElsewhere = "deal.changedElsewhere"
}

extension View {
    /// On a form's scroll view: the row that says what is wrong can be far above the button. It is brought into sight and
    /// read out.
    func bringsProblemIntoSight(_ place: DealProblemPlace?) -> some View {
        modifier(ProblemInSight(place: place))
    }
}

private struct ProblemInSight: ViewModifier {
    let place: DealProblemPlace?

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content.onChange(of: place) { _, place in
                guard let place else { return }
                withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(place.id, anchor: .center) }
                AccessibilityNotification.Announcement(place.words).post()
            }
        }
    }
}

struct RefusalInSight: ViewModifier {
    /// The `id` of what says why.
    static let place = "deal.refusal"
    let words: String?

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content.onChange(of: words) { _, words in
                guard let words else { return }
                withAnimation(.easeInOut(duration: 0.25)) { proxy.scrollTo(Self.place, anchor: .bottom) }
                AccessibilityNotification.Announcement(words).post()
            }
        }
    }
}

/// What an amount comes to stands right under its field, where the keyboard begins. When the server has said it, it comes into sight.
@MainActor
final class SumsInSight {
    fileprivate var proxy: ScrollViewProxy?

    fileprivate func show(_ id: String) {
        // As little as is needed, and only what isn't in sight.
        withAnimation(.easeInOut(duration: 0.2)) { proxy?.scrollTo(id) }
    }
}

private struct SumsInSightKey: EnvironmentKey {
    static let defaultValue: SumsInSight? = nil
}

extension EnvironmentValues {
    var sumsInSight: SumsInSight? {
        get { self[SumsInSightKey.self] }
        set { self[SumsInSightKey.self] = newValue }
    }
}

extension View {
    /// On a form's scroll view.
    func bringsSumsIntoSight() -> some View {
        modifier(BringsSumsIntoSight())
    }

    /// On the line that says it. Only while somebody is typing: else the page stays where it is.
    func isSum(_ words: String?, id: String) -> some View {
        modifier(IsSum(words: words, place: id))
    }
}

private struct BringsSumsIntoSight: ViewModifier {
    @State private var sums = SumsInSight()

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content
                .environment(\.sumsInSight, sums)
                .onAppear { sums.proxy = proxy }
        }
    }
}

private struct IsSum: ViewModifier {
    let words: String?
    let place: String
    @Environment(\.sumsInSight) private var sums
    @Environment(\.appSceneID) private var scene

    func body(content: Content) -> some View {
        content
            .id(place)
            .onChange(of: words) { _, words in
                guard words != nil, TextEditingState.shared.isEditing(in: scene) else { return }
                Task {
                    // Drawn first, then brought into sight.
                    try? await Task.sleep(for: .milliseconds(60))
                    sums?.show(place)
                }
            }
    }
}

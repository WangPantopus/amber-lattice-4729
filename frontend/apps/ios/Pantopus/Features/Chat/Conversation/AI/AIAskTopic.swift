//
//  AIAskTopic.swift
//  Pantopus
//
//  What an Ask button opens the assistant about, for each screen that has one.
//

import Foundation

/// What an Ask button opens the assistant about.
public struct AIAskTopic: Identifiable, Hashable, Sendable {
    public let id = UUID()
    public let context: AIChatContext
    /// Shown as "About: Pickup game".
    public let about: String
    /// The surface's starter prompts. One ending in "…" goes into the
    /// composer for the person to finish; the others ask at once.
    public let starters: [String]
    /// Words to put in the box, not sent ("What needs doing?").
    var words: String?
    /// What the empty thread says in place of its own headline ("What needs doing?").
    var intro: IdeaAnswerDTO.Message?
    /// Asked inside this business (Business Mode): a conversation of its own, only about that business. `context` then
    /// only tells this thread from the others on this phone; the message names the business instead.
    var businessId: String?

    var starterChips: [ChatPromptChip] {
        starters.enumerated().map { ChatPromptChip(id: "starter_\($0.offset)", label: $0.element, icon: .sparkles) }
    }

    /// Not a question: it opens "Find work for me" (`deal_agent`).
    static let findWork = "Find work for me"

    /// The box at the top of Today, about the home Today shows (none for a saved place).
    @MainActor static func today(homeId: String?, words: String? = nil, intro: IdeaAnswerDTO.Message? = nil) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "today", homeId: homeId),
            about: "Today",
            starters: ["What do I need to know today?", "Is it a good day to\u{2026}", "Set my pickup days"]
                + (DealAgentFlags.shared.isOn ? [findWork] : []),
            words: words,
            intro: intro
        )
    }

    /// Place, or one of its section pages.
    static func place(homeId: String, section: PlaceDetailGroup? = nil) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "place", homeId: homeId, section: section?.rawValue),
            about: section?.title ?? "Your Place",
            starters: ["What does this mean for us?", "What should we do this season?", "Remind us\u{2026}"]
        )
    }

    /// Place for an address saved without a Home: the server reads that saved place's public facts.
    static func savedPlace(id: String) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "place", savedPlaceId: id),
            about: "Your Place",
            starters: ["What does this mean for me?", "What should I do this season?", "Remind me\u{2026}"]
        )
    }

    /// Business Mode's Home, for one business: the server answers by the person's role there.
    static func business(id: String, name: String) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "business", id: id.lowercased()),
            about: name,
            starters: ["What needs me today?", "Who is coming this week?", "What do our newest reviews say?", "What are our hours?"],
            intro: IdeaAnswerDTO.Message(
                title: "Ask about \(name)",
                line: "Answers go by your role there. Your home, your mail and your own chats aren\u{2019}t part of it.",
                note: nil
            ),
            businessId: id.lowercased()
        )
    }

    static func nearby() -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "nearby"),
            about: "Nearby",
            starters: ["What did I miss this week?", "Help me post something", "Who do people near me recommend\u{2026}"]
        )
    }

    static func plans() -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "plans"),
            about: "Plans",
            starters: ["Find something this weekend", "Host a plan", "What's coming up for me?"]
        )
    }

    static func plan(id: String, title: String, isHost: Bool) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "plan", id: id),
            about: title,
            starters: isHost
                ? ["Who wants to join?", "Message everyone", "Move it"]
                : ["Ask to join", "What should I bring?"]
        )
    }

    /// A post's page. An event that hasn't ended also offers making a plan
    /// of it (`makesPlan`, for people with Plans).
    static func post(id: String, title: String, makesPlan: Bool = false) -> AIAskTopic {
        AIAskTopic(
            context: AIChatContext(surface: "post", id: id),
            about: title,
            starters: (makesPlan ? ["Make this a plan"] : []) + ["Draft a reply", "Sum up the replies"]
        )
    }
}

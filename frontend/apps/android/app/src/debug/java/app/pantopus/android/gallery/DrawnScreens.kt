package app.pantopus.android.gallery

/** One picture of 08-ui-sketches-all-devices.html, by its caption, and where the gallery opens it. */
internal class DrawnScreen(
    val group: String,
    val caption: String,
    val at: String,
    /** The text size the picture is drawn at (the gallery's own size when null). */
    val textScale: Float? = null,
)

/** Every picture that isn't the web's, an iPad's, an iPhone Duo's or in dark. Each caption is the drawing's own. */
internal val DRAWN: List<DrawnScreen> =
    listOf(
        "The first minute" to
            listOf(
                "First visit" to "first",
                "One question, only if it helps" to "first/where",
                "One good answer" to "answer",
            ),
        "Today" to
            listOf(
                "Today: one thing needs you" to "today",
                "A very busy day: everything, by when" to "needs",
                "Today: a good idea" to "idea",
                "Today: nothing to do" to "quiet",
                "Around you: one pick, then the news" to "around",
            ),
        "Every decision is the same sheet" to
            listOf(
                "Buying something" to "idea/buy",
                "Telling people" to "idea/tell",
                "Booking help" to "idea/book",
                "Sending a card" to "idea/card",
                "Asking a café" to "idea/cafe",
                "After a few times: “every weekday?”" to "today/everyday",
            ),
        "Taken care of" to
            listOf(
                "Everything Pantopus is doing, in one list" to "care",
                "One thing: a sentence you can edit" to "cortado",
                "Change it" to "today/change",
                "What Pantopus remembers" to "memory",
            ),
        "When something goes wrong" to
            listOf(
                "A receipt" to "care/receipt",
                "Something was wrong" to "care/wrong",
                "Then one clear next step" to "care/refund.ask",
                "Refund requested" to "care/refund.requested",
                "Only once the refund is confirmed" to "care/refund.confirmed",
            ),
        "The week, and time away" to
            listOf(
                "Your week, ready on Sunday" to "week",
                "Added, with Undo" to "week.added",
                "A trip looks after home, too" to "trip",
                "Away and offline" to "away",
            ),
        "Asking, permission and the menu" to
            listOf(
                "Or just ask" to "ask",
                "Permission, only when it helps" to "idea/calendar",
                "The menu: one new row" to "menu",
            ),
        "Android" to
            listOf(
                "Android: the same Today" to "today",
                "Android: the same sheet" to "idea/buy",
                "Android: the same list" to "care",
            ),
        "The café" to
            listOf(
                "The café’s own Home: the same card" to "business",
                "The same sheet, for the café" to "business/table",
            ),
        "On the lock screen" to
            listOf(
                "7:00: it tells you first" to "notice.first",
                "7:42: the same notification, updated" to "notice.ready",
                "The café said no: you hear before you walk there" to "notice.no",
            ),
        "While it loads" to
            listOf(
                "First opening: the page takes shape" to "loading",
                "A slow refresh: what was there stays, with its age" to "slow",
                "Opening the list" to "care.loading",
                "Finding something" to "ask.looking",
                "Sending your order" to "idea/buy.sending",
            ),
        "When something doesn’t load" to
            listOf(
                "Today couldn’t open" to "failed",
                "One part couldn’t load" to "unchecked",
                "Nothing fits" to "ask.nothing",
                "Nothing here yet" to "care.empty",
                "A link opened too late" to "closed",
            ),
        "When an order doesn’t go through" to
            listOf(
                "It didn’t go through" to "idea/notOrdered",
                "We don’t know yet" to "idea/unknown",
                "The price changed" to "idea/price",
                "The card was declined" to "idea/declined",
                "Offline: you can look, not order" to "idea/buy.offline",
            ),
        "Skipping a regular order" to
            listOf(
                "A skip that didn’t go through" to "today/skip.failed",
                "7:31: the same card, and you can still skip" to "today.sent",
                "Accepted: the only “too late”" to "today/skip.tooLate",
            ),
        "When the plan falls through" to
            listOf(
                "We couldn’t tell you first, so we didn’t order" to "couldntTell",
                "The table fell through" to "idea/table.fell",
                "One person didn’t get it" to "idea/missed",
            ),
    ).flatMap { (group, screens) -> screens.map { (caption, at) -> DrawnScreen(group, caption, at) } } +
        listOf(
            DrawnScreen("Bigger text", "Larger: Today", "today", LARGER),
            DrawnScreen("Bigger text", "Larger: a decision", "idea/buy", LARGER),
            DrawnScreen("Bigger text", "Larger: Taken care of", "care", LARGER),
            DrawnScreen("Bigger text", "Largest: what needs you comes first", "today", LARGEST),
            DrawnScreen("Bigger text", "Largest: a decision is a full page", "idea/buy", LARGEST),
            DrawnScreen("Bigger text", "Largest: the list", "care", LARGEST),
        )

internal const val LARGER = 1.2f
internal const val LARGEST = 2f

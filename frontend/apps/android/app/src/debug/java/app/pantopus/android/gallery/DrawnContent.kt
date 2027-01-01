package app.pantopus.android.gallery

import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.ChangeOption
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.autopilot.FirstVisitChoice
import app.pantopus.android.ui.screens.autopilot.IdeaUi
import app.pantopus.android.ui.screens.autopilot.OneAnswerUi
import app.pantopus.android.ui.screens.autopilot.PersonDot
import app.pantopus.android.ui.screens.autopilot.RegularOrderUi
import app.pantopus.android.ui.screens.autopilot.SentencePart
import app.pantopus.android.ui.screens.autopilot.TripStop
import app.pantopus.android.ui.screens.autopilot.WeekAsk
import app.pantopus.android.ui.screens.autopilot.WeekJob
import app.pantopus.android.ui.screens.settings.rules.CareRowUi
import app.pantopus.android.ui.theme.PantopusIcon

/**
 * Everything made up for the drawn screens, in one place and in debug builds only (this source set isn't in a release): the
 * people, orders, prices and messages of docs/product/autopilot-v2/08-ui-sketches-all-devices.html, word for word.
 */
internal object DrawnContent {
    private fun fact(
        icon: PantopusIcon,
        title: String,
        words: String? = null,
    ) = DecisionFact(icon, title, words)

    private fun button(
        key: String,
        label: String,
    ) = DecisionButton(label, key)

    // ---- the first visit ----

    val firstChoices =
        listOf(
            FirstVisitChoice("lunch", PantopusIcon.Utensils, CareTone.Amber, "Lunch nearby"),
            FirstVisitChoice("do", PantopusIcon.Footprints, CareTone.Home, "Something to do"),
            FirstVisitChoice("done", PantopusIcon.Wrench, CareTone.Sky, "Get something done"),
            FirstVisitChoice("friends", PantopusIcon.Users, CareTone.Sky, "See friends"),
        )
    val answers =
        listOf(
            OneAnswerUi("Riverfront loop", "An 18-minute walk. Free. It starts 4 minutes away."),
            OneAnswerUi("Waterfront market", "Open until 3:00. Free to walk through. It is 6 minutes away."),
        )

    // ---- Today ----

    val lunchIdea =
        IdeaUi(
            PantopusIcon.Utensils,
            CareTone.Amber,
            "45 minutes free. Lunch?",
            listOf("Ginger bowl at Pier Kitchen, $12.40", "6-minute walk from work"),
            button("lunch", "See lunch"),
            button("notToday", "Not today"),
        )
    val aroundPicks =
        listOf(
            IdeaUi(
                PantopusIcon.Footprints,
                CareTone.Home,
                "Riverfront loop",
                listOf("18-minute walk · Free", "Starts 4 minutes from work"),
                button("go", "Take me there"),
                button("another", "Another idea"),
            ),
            IdeaUi(
                PantopusIcon.Store,
                CareTone.Amber,
                "Waterfront market",
                listOf("Open until 3:00 · Free", "6 minutes from work"),
                button("go", "Take me there"),
                button("another", "Another idea"),
            ),
        )
    val news =
        listOf(
            "Waterfront market opens an hour later this spring" to "Events · 4 replies",
            "Mill Road repaving starts Thursday at 8" to "Roads & safety · 2 replies",
            "School board picks a new start time" to "Kids & schools · 11 replies",
        )
    val couldntTellFirst =
        IdeaUi(
            PantopusIcon.BellOff,
            CareTone.Amber,
            "No coffee ordered today",
            listOf("Notifications are off, so we couldn't tell you first. You weren't charged."),
            button("notifications", "Turn on notifications"),
            button("orderNow", "Order it now for $6.25"),
            stacked = true,
        )
    val before8 =
        listOf(
            CareRowUi("orders", PantopusIcon.Store, CareTone.Business, "2 new orders at Chen Ceramics", "Waiting 4 minutes"),
            CareRowUi("coffee", PantopusIcon.Coffee, CareTone.Amber, "Oat cortado, pickup 7:42", "Skip by 7:25"),
            CareRowUi("bag", PantopusIcon.ListChecks, CareTone.Sky, "Put out Sam's sports bag", "By the door by 7:40"),
        )
    val laterToday =
        listOf(
            CareRowUi("friends", PantopusIcon.Users, CareTone.Sky, "2 friends want to join Saturday", "Lee and Marcus"),
            CareRowUi("gutter", PantopusIcon.Wrench, CareTone.Sky, "New day for the gutter crew", "Monday, March 8 · $145"),
            CareRowUi("water", PantopusIcon.CreditCard, CareTone.Sky, "Water bill", "$61.20, due today"),
        )

    // ---- every decision, on the one sheet ----

    private val bowl =
        DecisionUi(
            PantopusIcon.Utensils,
            CareTone.Amber,
            "Ginger bowl",
            "Pier Kitchen · 6-minute walk from work",
            facts =
                listOf(
                    fact(PantopusIcon.Clock, "Ready at 12:15", "Back by 12:45, before your 1:00 meeting"),
                    fact(PantopusIcon.CreditCard, "$12.40 on your Visa", "Can't be canceled once the kitchen accepts"),
                ),
            primary = button("order", "Order for $12.40"),
            quiet = listOf(button("else", "Show me something else")),
            ifNothing = "If you do nothing, nothing is ordered.",
        )

    private val coffeeReceipt = "Picked up at 7:42 · $6.25"

    val sheets: Map<String, DecisionUi> =
        mapOf(
            "buy" to bowl,
            "buy.sending" to
                bowl.copy(
                    primary = DecisionButton("Sending to Pier Kitchen…", "order", busy = true),
                    quiet = emptyList(),
                    ifNothing = "You can close this. Your Visa is charged only if they say yes, and we'll tell you either way.",
                ),
            "buy.offline" to
                bowl.copy(
                    facts =
                        listOf(
                            fact(PantopusIcon.Clock, "Ready at 12:15", "As of 11:52"),
                            fact(PantopusIcon.CreditCard, "$12.40 on your Visa", "Can't be canceled once the kitchen accepts"),
                        ),
                    warning = fact(PantopusIcon.WifiOff, "You're offline, so you can't order right now."),
                    primary = DecisionButton("Order for $12.40", "order", enabled = false),
                    quiet = emptyList(),
                    ifNothing = null,
                ),
            "tell" to
                DecisionUi(
                    PantopusIcon.Users,
                    CareTone.Sky,
                    "Tell your walking group?",
                    "Rain looks likely on Saturday",
                    message = "It looks like rain on Saturday. Meet at Mill Café at 9:00 instead? They're holding a table for us.",
                    facts =
                        listOf(
                            fact(PantopusIcon.Users, "Goes to 6 people in your walk chat", "Dana, Jordan, Lee, Marcus, Priya and Sam"),
                        ),
                    primary = button("send", "Send to 6 people"),
                    quiet = listOf(button("edit", "Edit the message")),
                    ifNothing = "If you do nothing, no one is told and the café lets the table go Friday at noon.",
                ),
            "book" to
                DecisionUi(
                    PantopusIcon.Wrench,
                    CareTone.Sky,
                    "Gutter crew, new day",
                    "Monday, March 8 at 10 AM",
                    facts =
                        listOf(
                            fact(PantopusIcon.CloudRain, "Thursday is too wet", "Clearwater Gutters offered Monday instead"),
                            fact(PantopusIcon.CreditCard, "$145, the same price", "Pay after the work. Free to cancel until Sunday."),
                            fact(PantopusIcon.Home, "You'll need to open the side gate", "You're home that morning"),
                        ),
                    primary = button("book", "Book Monday for $145"),
                    quiet = listOf(button("days", "See other days")),
                    ifNothing = "If you do nothing, nothing is booked. The offer ends Thursday at noon.",
                ),
            "card" to
                DecisionUi(
                    PantopusIcon.Mail,
                    CareTone.Rose,
                    "A birthday card for Mom",
                    "Should arrive by March 12",
                    facts =
                        listOf(
                            fact(PantopusIcon.Mail, "To Linda Chen", "402 Harbor Street, Portland"),
                            fact(PantopusIcon.CreditCard, "$4.00 on your Visa", "Can be stopped until Friday at 5"),
                        ),
                    primary = button("mail", "Mail it for $4.00"),
                    quiet = listOf(button("change", "Change the card")),
                    ifNothing = "If you do nothing, it stays a draft.",
                ),
            "cafe" to
                DecisionUi(
                    PantopusIcon.Store,
                    CareTone.Business,
                    "Ask Alder Cup for a table?",
                    "Saturday at 9:00 AM",
                    facts =
                        listOf(
                            fact(
                                PantopusIcon.Eye,
                                "Alder Cup sees your first name and group size (7)",
                                "Nothing else about you or your friends",
                            ),
                            fact(PantopusIcon.Clock, "They have until Wednesday at 5:00 to answer", "Then you decide. Asking is free."),
                        ),
                    primary = button("ask", "Ask Alder Cup"),
                    quiet = listOf(button("notNow", "Not now")),
                    ifNothing = "If you do nothing, no one is asked.",
                ),
            "receipt" to
                DecisionUi(
                    PantopusIcon.Coffee,
                    CareTone.Amber,
                    "Oat cortado",
                    coffeeReceipt,
                    facts =
                        listOf(
                            fact(PantopusIcon.Store, "Mill Café", "221 Mill Road"),
                            fact(PantopusIcon.CreditCard, "$6.25 paid with your Visa"),
                        ),
                    outlined = button("wrong", "Something was wrong"),
                    quiet = listOf(button("close", "Close")),
                ),
            "wrong" to
                DecisionUi(
                    PantopusIcon.Coffee,
                    CareTone.Amber,
                    "Oat cortado",
                    coffeeReceipt,
                    question = "Was something wrong?",
                    choices =
                        listOf(
                            button("notReady", "It wasn't ready"),
                            button("wrongDrink", "It was the wrong drink"),
                            button("wrongAmount", "I was charged the wrong amount"),
                            button("somethingElse", "Something else"),
                        ),
                ),
            "refund.ask" to
                DecisionUi(
                    PantopusIcon.Coffee,
                    CareTone.Amber,
                    "Ask for your $6.25 back?",
                    "Mill Café decides",
                    message = "My oat cortado wasn't ready at 7:42 today.",
                    facts = listOf(fact(PantopusIcon.Store, "Only Mill Café sees this", "We'll tell you when they answer")),
                    primary = button("refund", "Ask for a refund"),
                    quiet = listOf(button("tellOnly", "Just let them know")),
                ),
            "refund.requested" to
                DecisionUi(
                    PantopusIcon.Coffee,
                    CareTone.Amber,
                    "Refund requested",
                    "Waiting for Mill Café to answer",
                    facts =
                        listOf(
                            fact(PantopusIcon.CreditCard, "$6.25, not refunded yet", "We'll tell you what they decide"),
                            fact(PantopusIcon.Coffee, "Your coffee orders wait until this is settled"),
                        ),
                    outlined = button("ok", "OK"),
                ),
            "refund.confirmed" to
                DecisionUi(
                    PantopusIcon.CreditCard,
                    CareTone.Sky,
                    "Your $6.25 is coming back",
                    "Mill Café refunded your coffee",
                    facts =
                        listOf(
                            fact(PantopusIcon.CreditCard, "Going back to your Visa", "A bank can take a few days to show it"),
                            fact(PantopusIcon.Coffee, "Your weekday coffee starts again tomorrow"),
                        ),
                    reassurance = "You don't need to do anything.",
                    outlined = button("ok", "OK"),
                ),
            "table" to
                DecisionUi(
                    PantopusIcon.Store,
                    CareTone.Business,
                    "A table for 7?",
                    "Saturday at 9:00 AM",
                    facts =
                        listOf(
                            fact(PantopusIcon.Users, "Maya, group of 7"),
                            fact(PantopusIcon.Clock, "Please answer by Wednesday at 5:00"),
                            fact(PantopusIcon.CalendarDays, "You'd hold it until Friday at noon"),
                        ),
                    primary = button("hold", "Yes, we'll hold it"),
                    quiet = listOf(button("another", "Offer another time"), button("cant", "We can't")),
                    ifNothing = "If you do nothing, the request ends Wednesday at 5:00.",
                    business = true,
                ),
            "notOrdered" to
                DecisionUi(
                    PantopusIcon.Utensils,
                    CareTone.Amber,
                    "Lunch wasn't ordered",
                    "Pier Kitchen just stopped taking orders. You weren't charged.",
                    primary = button("else", "Show me something else"),
                    quiet = listOf(button("close", "Close")),
                ),
            "unknown" to
                DecisionUi(
                    PantopusIcon.Clock,
                    CareTone.Amber,
                    "We don't know yet if lunch was ordered",
                    "Pier Kitchen hasn't answered.",
                    facts =
                        listOf(
                            fact(PantopusIcon.CreditCard, "If they accepted, you paid $12.40"),
                            fact(PantopusIcon.Hand, "Please don't order again yet", "You could pay twice"),
                            fact(PantopusIcon.Bell, "We'll check again at 12:10", "And tell you what we find, even if we still don't know"),
                        ),
                    outlined = button("call", "Call Pier Kitchen"),
                    quiet = listOf(button("ok", "OK")),
                ),
            "price" to
                DecisionUi(
                    PantopusIcon.Tag,
                    CareTone.Sky,
                    "Your ginger bowl is $13.90 now",
                    "It was $12.40 when we found it.",
                    facts = listOf(fact(PantopusIcon.CreditCard, "$13.90 on your Visa", "Can't be canceled once the kitchen accepts")),
                    primary = button("order", "Order for $13.90"),
                    quiet = listOf(button("no", "No, thanks")),
                    ifNothing = "If you do nothing, nothing is ordered.",
                ),
            "declined" to
                DecisionUi(
                    PantopusIcon.CreditCard,
                    CareTone.Amber,
                    "Your Visa was declined",
                    "Lunch wasn't ordered and you weren't charged.",
                    primary = button("anotherCard", "Choose another card"),
                    quiet = listOf(button("notNow", "Not now")),
                ),
            "skip.failed" to
                DecisionUi(
                    PantopusIcon.Coffee,
                    CareTone.Amber,
                    "Not skipped yet",
                    "We couldn't reach Pantopus. Unless this goes through, your coffee will be ordered at 7:30.",
                    primary = button("again", "Try again"),
                    quiet = listOf(button("leave", "Leave it on")),
                ),
            "skip.tooLate" to
                DecisionUi(
                    PantopusIcon.Coffee,
                    CareTone.Amber,
                    "It's too late to skip today",
                    "Mill Café accepted your coffee and charged your Visa $6.25. Pickup is at 7:42.",
                    outlined = button("ok", "OK"),
                    quiet = listOf(button("tomorrow", "Skip tomorrow instead")),
                ),
            "table.fell" to
                DecisionUi(
                    PantopusIcon.Users,
                    CareTone.Amber,
                    "Mill Café can't hold your table",
                    "Your 6 friends think you're meeting there on Saturday at 9:00.",
                    primary = button("tell", "Tell them"),
                    quiet = listOf(button("place", "Find another place first")),
                    ifNothing = "No one is told until you see the message.",
                ),
            "missed" to
                DecisionUi(
                    PantopusIcon.Users,
                    CareTone.Sky,
                    "Sent to 5 of 6 people",
                    "It didn't go to Jordan.",
                    facts = listOf(fact(PantopusIcon.MessageCircle, "Trying again sends it only to Jordan")),
                    primary = button("again", "Try Jordan again"),
                    quiet = listOf(button("self", "I'll tell Jordan")),
                ),
        )

    // ---- a regular order ----

    val cortado =
        RegularOrderUi(
            sentence =
                listOf(
                    SentencePart("Order an "),
                    SentencePart("oat cortado", "what"),
                    SentencePart(" from "),
                    SentencePart("Mill Café", "where"),
                    SentencePart(" for "),
                    SentencePart("7:42 pickup", "time"),
                    SentencePart(" on "),
                    SentencePart("weekdays", "days"),
                    SentencePart(", until "),
                    SentencePart("March 31", "until"),
                    SentencePart(". Never more than "),
                    SentencePart("$7 a day", "limit"),
                    SentencePart("."),
                ),
            hint = "Tap a blue word to change it.",
            nextTitle = "Next: tomorrow, pickup 7:42",
            nextWords = "We tell you at 7:00. Skip by 7:25, or we order it at 7:30.",
            skip = button("skip", "Skip tomorrow"),
            controls = listOf(button("pause", "Pause"), button("stop", "Stop for good")),
            lately =
                listOf(
                    CareRowUi("today", PantopusIcon.Coffee, CareTone.Amber, "Today", coffeeReceipt),
                    CareRowUi("monday", PantopusIcon.Coffee, CareTone.Amber, "Monday", "Picked up at 7:44 · $6.25"),
                    CareRowUi("friday", PantopusIcon.Coffee, CareTone.Amber, "Friday", "You skipped it", opens = false),
                ),
        )
    val drinks =
        listOf(
            ChangeOption("cortado", "Oat cortado", "$6.25"),
            ChangeOption("drip", "Drip coffee", "$3.75"),
            ChangeOption("latte", "Iced oat latte", "$6.50"),
        )
    val comingUp =
        listOf(
            CareRowUi("cortado", PantopusIcon.Coffee, CareTone.Amber, "Oat cortado", "Tomorrow, pickup 7:42", note = "Weekdays"),
            CareRowUi("walk", PantopusIcon.Users, CareTone.Sky, "Saturday walk", "Checking the rain again Friday at 8"),
            CareRowUi("golf", PantopusIcon.Flag, CareTone.Home, "Friday golf", "Under $60. We'll ask first."),
            CareRowUi("bins", PantopusIcon.Trash2, CareTone.Home, "Bins on Wednesday", "Sam said yes"),
        )
    val doneToday =
        listOf(
            CareRowUi("receipt", PantopusIcon.Coffee, CareTone.Amber, "Oat cortado", coffeeReceipt),
            CareRowUi("bag", PantopusIcon.ListChecks, CareTone.Sky, "Sam's sports bag", "Out by the door at 7:31"),
        )
    val remembered =
        listOf(
            CareRowUi("shellfish", PantopusIcon.Bookmark, CareTone.Muted, "No shellfish", "You told us February 12"),
            CareRowUi("weeknights", PantopusIcon.Bookmark, CareTone.Muted, "Keep weeknights free after 6", "You told us February 20"),
            CareRowUi("lunch", PantopusIcon.Bookmark, CareTone.Muted, "Lunch under $15", "You told us February 24"),
            CareRowUi("usual", PantopusIcon.Bookmark, CareTone.Muted, "Oat cortado is your usual", "You said yes on March 1"),
        )

    // ---- the week, a trip, away ----

    val jobs =
        listOf(
            WeekJob("lawn", "Mow the front lawn", "Dry until Thursday's rain", "Tue", PantopusIcon.Sun, "61°"),
            WeekJob("alarms", "Test the smoke alarms", "It's been six months", "Wed", PantopusIcon.CloudSun, "57°"),
            WeekJob("filter", "Swap the furnace filter", "It's been three months", "Sat", PantopusIcon.CloudRain, "51°"),
        )
    val asks =
        listOf(
            WeekAsk("friends", "2 friends want to join Saturday", "Lee and Marcus"),
            WeekAsk("bins", "Ask Sam to take the bins?", "You're back late on Wednesday", listOf(PersonDot("S", CareTone.Rose))),
        )
    val friendsNow =
        WeekAsk(
            "friends",
            "Lee and Marcus want to join Saturday",
            "That makes 7 of you.",
            listOf(PersonDot("L", CareTone.Sky), PersonDot("M", CareTone.Amber)),
        )
    val stops =
        listOf(
            TripStop("fly", "TUE", "9", "Fly at 2:10 PM", "PDX to Denver · $284"),
            TripStop("meeting", "WED", "10", "Meeting at 10:00", "12-minute walk from your hotel"),
            TripStop("dinner", "THU", "11", "Dinner with the team", "7:00 PM · near Union Station"),
            TripStop("home", "FRI", "12", "Home by 6:30 PM", "Denver to PDX"),
        )
    val homeAway =
        listOf(
            CareRowUi("biscuit", PantopusIcon.Dog, CareTone.Amber, "Biscuit", "Sam is feeding and walking"),
            CareRowUi("packages", PantopusIcon.Package, CareTone.Sky, "Packages", "Priya next door is picking up"),
            CareRowUi("coffee", PantopusIcon.Coffee, CareTone.Amber, "Weekday coffee", "Off until Monday the 15th"),
        )
    val freeUntil =
        IdeaUi(PantopusIcon.Footprints, CareTone.Home, "You're free until 9:45", listOf("Then it's a 12-minute walk to your 10:00."))
}

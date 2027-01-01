package app.pantopus.android.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.place.PlaceAddressRef
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceTier
import app.pantopus.android.data.api.models.place.PlaceWeatherData
import app.pantopus.android.data.api.models.place.WeatherConditionCode
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.CreateAskEntry
import app.pantopus.android.ui.components.CreateAskEntryHolder
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.components.MessagesButton
import app.pantopus.android.ui.components.MessagesEntry
import app.pantopus.android.ui.components.MessagesEntryHolder
import app.pantopus.android.ui.components.NavigationDrawer
import app.pantopus.android.ui.components.NavigationDrawerContext
import app.pantopus.android.ui.components.NavigationDrawerOwnerChip
import app.pantopus.android.ui.components.NavigationDrawerPersonalCounts
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.autopilot.AskAnswerCard
import app.pantopus.android.ui.screens.autopilot.AskLooking
import app.pantopus.android.ui.screens.autopilot.AskNothingFits
import app.pantopus.android.ui.screens.autopilot.AwayTodayContent
import app.pantopus.android.ui.screens.autopilot.CalendarPermissionSheet
import app.pantopus.android.ui.screens.autopilot.CardToSend
import app.pantopus.android.ui.screens.autopilot.ChangeSheet
import app.pantopus.android.ui.screens.autopilot.ChangeUi
import app.pantopus.android.ui.screens.autopilot.ClosedRequestPage
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.autopilot.EveryWeekdaySheet
import app.pantopus.android.ui.screens.autopilot.FirstVisitQuestion
import app.pantopus.android.ui.screens.autopilot.IdeaSection
import app.pantopus.android.ui.screens.autopilot.OneAnswerCard
import app.pantopus.android.ui.screens.autopilot.OpenSky
import app.pantopus.android.ui.screens.autopilot.PersonDot
import app.pantopus.android.ui.screens.autopilot.QuietChoice
import app.pantopus.android.ui.screens.autopilot.RegularOrderContent
import app.pantopus.android.ui.screens.autopilot.TripContent
import app.pantopus.android.ui.screens.autopilot.WeekDoneCard
import app.pantopus.android.ui.screens.autopilot.WeekHouse
import app.pantopus.android.ui.screens.autopilot.WeekQuestion
import app.pantopus.android.ui.screens.autopilot.WeekThen
import app.pantopus.android.ui.screens.autopilot.WhereAreYouSheet
import app.pantopus.android.ui.screens.businesses.mode.BusinessHomeTop
import app.pantopus.android.ui.screens.businesses.mode.BusinessModeBar
import app.pantopus.android.ui.screens.businesses.mode.BusinessQuickAction
import app.pantopus.android.ui.screens.businesses.mode.BusinessTab
import app.pantopus.android.ui.screens.place.detail.SkyHome
import app.pantopus.android.ui.screens.place.detail.SkyPlace
import app.pantopus.android.ui.screens.place.detail.TodaySkyHero
import app.pantopus.android.ui.screens.place.today.NeedsYouButtonUi
import app.pantopus.android.ui.screens.place.today.NeedsYouLeadUi
import app.pantopus.android.ui.screens.place.today.NeedsYouMoreUi
import app.pantopus.android.ui.screens.place.today.NeedsYouNow
import app.pantopus.android.ui.screens.place.today.NeedsYouNowUi
import app.pantopus.android.ui.screens.place.today.NeedsYouUncheckedUi
import app.pantopus.android.ui.screens.place.today.SkyShape
import app.pantopus.android.ui.screens.place.today.TakingCareLine
import app.pantopus.android.ui.screens.place.today.TodayAskBar
import app.pantopus.android.ui.screens.place.today.TodayCouldntLoadCard
import app.pantopus.android.ui.screens.place.today.TodayHalf
import app.pantopus.android.ui.screens.place.today.TodayHeader
import app.pantopus.android.ui.screens.place.today.TodayTabUiState
import app.pantopus.android.ui.screens.place.today.UndoBar
import app.pantopus.android.ui.screens.place.today.UpdatingLine
import app.pantopus.android.ui.screens.root.PantopusBottomBar
import app.pantopus.android.ui.screens.root.PantopusRoute
import app.pantopus.android.ui.screens.settings.rules.CareEmpty
import app.pantopus.android.ui.screens.settings.rules.CareNote
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.PauseAllButton
import app.pantopus.android.ui.screens.settings.rules.TakenCareActions
import app.pantopus.android.ui.screens.settings.rules.TakenCareList
import app.pantopus.android.ui.screens.settings.rules.TakenCarePlaceholder
import app.pantopus.android.ui.screens.settings.rules.TakenCareUi
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime

/** What is on show at [at]: a page, and after a "/" the sheet over it. */
@Composable
internal fun DrawnAt(
    at: String,
    path: GalleryPath,
) {
    val page = at.substringBefore('/')
    val sheet = at.substringAfter('/', "").ifEmpty { null }
    DrawnPage(page, path, waitsForRefund = sheet == "refund.requested")
    sheet?.let { DrawnSheet(page, it, path) }
    // The header's own buttons, as the app's root gives them.
    SideEffect {
        CreateAskEntryHolder.current = CreateAskEntry(openShop = {}, openCreate = {})
        MessagesEntryHolder.current = MessagesEntry(unread = 0, open = {})
    }
}

@Composable
private fun DrawnPage(
    page: String,
    path: GalleryPath,
    waitsForRefund: Boolean,
) {
    when (page) {
        "first" -> FirstVisitPage(path)
        "answer" -> AnswerPage(path)
        "needs" -> EverythingByWhen(path)
        "around" -> AroundPage(path)
        "cortado" -> CortadoPage(path)
        "memory" -> MemoryPage(path)
        "week" -> WeekPage(path)
        "week.added" -> WeekAddedPage(path)
        "trip" -> TripPage(path)
        "away" -> AwayPage(path)
        "ask", "ask.looking", "ask.nothing" -> AskPage(page, path)
        "menu" -> MenuPage(path)
        "business" -> BusinessPage(path)
        "closed" ->
            ClosedRequestPage(
                PersonDot("M", CareTone.Sky),
                "Maya asked",
                "It needed an answer by 6:00, so it's back with Maya. You don't need to do anything.",
                "No account needed.",
            )
        "care", "care.loading", "care.empty", "care.paused" -> CareList(page, path, waitsForRefund)
        else -> TodayPage(page, path)
    }
}

// ---- Today ----

private val MARCH_2: LocalDate = LocalDate.of(2027, 3, 2)

/** A zone where it is [hour] now, so the app's own sky paints that time of day whenever the gallery is opened. */
private fun zoneAt(hour: Int): ZoneId {
    val utc = LocalTime.now(ZoneOffset.UTC).hour
    val ahead = Math.floorMod(hour - utc, 24)
    return ZoneOffset.ofHours(if (ahead > 14) ahead - 24 else ahead)
}

@Composable
private fun Sky(
    temperature: Double,
    words: String,
    code: WeatherConditionCode,
    hour: Int,
    high: Double? = 61.0,
    low: Double? = 44.0,
) {
    val zone = remember(hour) { zoneAt(hour) }
    TodaySkyHero(
        PlaceWeatherData(currentTempF = temperature, conditionCode = code, conditionLabel = words, highF = high, lowF = low),
        sun = null,
        place = SkyPlace(home = SkyHome(garage = SkyHome.Garage.ATTACHED), timeZone = zone),
    )
}

@Composable
private fun DaySky() = Sky(60.0, "Sunny", WeatherConditionCode.CLEAR, hour = 12)

@Composable
private fun MorningSky() = Sky(53.0, "Clearing", WeatherConditionCode.PARTLY_CLOUDY, hour = 6)

private fun today(
    line1: String = "14 Alder Lane",
    city: String = "Camas",
) = TodayTabUiState.Loaded(
    PlaceIntelligence(
        place = PlaceAddressRef("$line1, $city", line1, city, "WA"),
        tier = PlaceTier.T3,
        regionSupported = true,
        generatedAt = "2027-03-02T15:00:00Z",
    ),
)

/** Today's own header, sky place, Ask bar and bottom bar around what a picture shows. */
@Composable
private fun TodayFrame(
    path: GalleryPath,
    state: TodayTabUiState = today(),
    date: LocalDate = MARCH_2,
    half: TodayHalf? = TodayHalf.Home,
    tab: PantopusRoute = PantopusRoute.Today,
    toast: (@Composable (Modifier) -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Framed {
        Column(modifier = Modifier.fillMaxSize()) {
            Box(modifier = Modifier.weight(1f)) {
                Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    TodayHeader(
                        ZonedDateTime.of(date, LocalTime.NOON, ZoneOffset.UTC),
                        state,
                        onOpenMenu = { path.go("menu") },
                        half = half,
                        placeLines = if (largestText) 2 else 1,
                        noPlace = "No address yet".takeIf { state == TodayTabUiState.NoPlace },
                        onHalf = { path.replace(if (it == TodayHalf.Around) "around" else "today") },
                    )
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                        content = content,
                    )
                }
                toast?.invoke(Modifier.align(Alignment.BottomCenter).padding(bottom = 20.dp))
            }
            PantopusBottomBar(selected = tab, onSelect = {}, tabs = PantopusRoute.barTabs(plansOn = true, todayFirst = true))
        }
    }
}

private fun coffee(
    line: String?,
    path: GalleryPath,
    change: Boolean = true,
) = NeedsYouLeadUi(
    "coffee",
    "coffee",
    PantopusIcon.Coffee,
    CareTone.Amber,
    "Oat cortado, pickup 7:42",
    "Mill Café · $6.25",
    line,
    listOfNotNull(
        NeedsYouButtonUi("skip", "Skip today") { path.replace("today.skipped") },
        NeedsYouButtonUi("change", "Change") { path.go("today/change") }.takeIf { change },
    ),
)

@Composable
private fun TodayPage(
    page: String,
    path: GalleryPath,
) {
    val skipped = page == "today.skipped"
    TodayFrame(
        path,
        toast =
            if (skipped) {
                { place ->
                    UndoBar("Skipped. You weren't charged.", { path.replace("today") }, place)
                }
            } else {
                null
            },
    ) {
        val card: @Composable () -> Unit = { TodayCard(page, path) }
        // At the largest text what needs the person comes first, before the weather.
        val first = largestText && page !in setOf("loading", "failed")
        if (first) card()
        if (page == "slow") UpdatingLine("Updating. This is from 6:58 AM.")
        when (page) {
            "loading" -> SkyShape()
            "failed" -> SkyShape(failed = true)
            "today", "today.sent", "today.skipped", "slow", "couldntTell" -> MorningSky()
            else -> DaySky()
        }
        TodayAskBar(onAsk = { path.go("ask") })
        if (!first) card()
        val count = if (page == "business") 2 else 4
        if (page !in setOf("loading", "failed")) TakingCareLine("Pantopus is taking care of $count things", { path.go("care") })
        if (page in setOf("quiet", "unchecked")) ComingUpAtHome()
    }
}

@Composable
private fun TodayCard(
    page: String,
    path: GalleryPath,
) {
    val more = NeedsYouMoreUi("2 more, next by 7:40") { path.go("needs") }
    when (page) {
        "idea" ->
            IdeaSection(
                DrawnContent.lunchIdea,
                onButton = { if (it.key == "lunch") path.go("idea/buy") else path.replace("quiet") },
            )
        "quiet" -> NeedsYouNow(NeedsYouNowUi.Quiet("You're all set.", "Enjoy your afternoon."))
        "loading" -> NeedsYouNow(NeedsYouNowUi.Loading)
        "failed" -> Retrying { retrying, retry -> TodayCouldntLoadCard(retry, retrying) }
        "unchecked" ->
            Retrying { retrying, retry ->
                NeedsYouNow(
                    NeedsYouNowUi.Unchecked(
                        NeedsYouUncheckedUi(
                            "We couldn't check what needs you",
                            "Something may be waiting. Things you've set up, like weekday coffee, may still go ahead.",
                            "Try again",
                            retrying,
                            retry,
                        ),
                    ),
                )
            }
        "couldntTell" ->
            IdeaSection(DrawnContent.couldntTellFirst, onButton = {
                path.replace(if (it.key == "orderNow") "idea/buy" else "today")
            }, heading = "Needs you")
        "today.sent" ->
            NeedsYouNow(
                NeedsYouNowUi.Lead(
                    coffee("Sent. You can skip until the café accepts", path, change = false),
                    NeedsYouMoreUi("1 more, next by 7:40") { path.go("needs") },
                ),
            )
        "today.skipped" -> {
            val bag = DrawnContent.before8.last()
            NeedsYouNow(
                NeedsYouNowUi.Lead(
                    NeedsYouLeadUi(
                        bag.id,
                        "task",
                        bag.icon,
                        bag.tone,
                        bag.title,
                        null,
                        "By the door by 7:40",
                        listOf(NeedsYouButtonUi("done", "Done", filled = true) { path.replace("quiet") }),
                    ),
                    NeedsYouMoreUi("1 more") { path.go("needs") },
                ),
            )
        }
        else -> NeedsYouNow(NeedsYouNowUi.Lead(coffee("We'll order it unless you skip by 7:25", path), more))
    }
}

/** "Try again" works for a moment, as it would. */
@Composable
private fun Retrying(content: @Composable (Boolean, () -> Unit) -> Unit) {
    var retrying by remember { mutableStateOf(false) }
    LaunchedEffect(retrying) {
        if (retrying) {
            delay(WORK_MS)
            retrying = false
        }
    }
    content(retrying) { retrying = true }
}

private const val WORK_MS = 2_500L

/** The part of Today that stays as it is, for the pictures that show its first rows. */
@Composable
private fun ComingUpAtHome() {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CareSectionTitle("Coming up at home")
        CareRows(listOf("Garbage and recycling" to "Thursday, March 4", "Saturday walk" to "9:00 AM · 5 going")) { (title, words) ->
            CareRow(if (title == "Saturday walk") PantopusIcon.Users else PantopusIcon.Trash2, CareTone.Home, title, words, {})
        }
    }
}

@Composable
private fun AroundPage(path: GalleryPath) {
    var pick by rememberSaveable { mutableIntStateOf(0) }
    TodayFrame(path, half = TodayHalf.Around) {
        IdeaSection(
            DrawnContent.aroundPicks[pick],
            onButton = { if (it.key == "another") pick = (pick + 1) % DrawnContent.aroundPicks.size else path.go("answer") },
        )
        Column(modifier = Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CareSectionTitle("Around Camas")
            CareRows(
                DrawnContent.news,
                startsAtWords = false,
            ) { (title, words) -> CareRow(null, CareTone.Muted, title, words, {}, chevron = false) }
        }
    }
}

// ---- the first visit ----

@Composable
private fun FirstVisitPage(path: GalleryPath) {
    TodayFrame(path, state = TodayTabUiState.NoPlace, half = null) {
        if (!largestText) OpenSky()
        FirstVisitQuestion(
            DrawnContent.firstChoices,
            // Where they are is asked only when the answer needs it: not to see friends.
            onChoice = { path.go(if (it.key == "friends") "ask" else "first/where") },
            onAsk = { path.go("ask") },
        )
    }
}

@Composable
private fun AnswerPage(path: GalleryPath) {
    var at by rememberSaveable { mutableIntStateOf(0) }
    Framed {
        CarePage("Something to do", onBack = path::back, subtitle = "Near Waterfront Way, Vancouver") {
            OneAnswerCard(
                DrawnContent.answers[at],
                onGo = {},
                onAnother = { at = (at + 1) % DrawnContent.answers.size },
                map = if (largestText) null else ({ LoopMap() }),
            )
        }
    }
}

// ---- lists ----

@Composable
private fun EverythingByWhen(path: GalleryPath) {
    Framed {
        CarePage("Needs you", onBack = path::back, subtitle = "3 before 8:00. The rest can wait.") {
            listOf("Before 8:00" to DrawnContent.before8, "Today" to DrawnContent.laterToday).forEach { (title, rows) ->
                Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text(
                        title,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appTextMuted,
                        modifier = Modifier.padding(horizontal = 2.dp),
                    )
                    CareRows(rows) { row ->
                        CareRow(row.icon, row.tone, row.title, row.words, {
                            when (row.id) {
                                "coffee" -> path.go("today")
                                "gutter" -> path.go("idea/book")
                                "orders" -> path.go("business")
                                "friends" -> path.go("week.added")
                                else -> Unit
                            }
                        })
                    }
                }
            }
        }
    }
}

@Composable
private fun CareList(
    page: String,
    path: GalleryPath,
    waitsForRefund: Boolean,
) {
    val paused = page == "care.paused"
    Framed {
        CarePage(
            "Taken care of",
            onBack = path::back,
            action =
                if (page == "care.empty") {
                    null
                } else {
                    {
                            place ->
                        PauseAllButton(
                            if (paused) "Resume" else "Pause all",
                            { path.replace(if (paused) "care" else "care.paused") },
                            place,
                            paused = paused,
                        )
                    }
                },
        ) {
            when (page) {
                "care.loading" -> TakenCarePlaceholder()
                "care.empty" ->
                    CareEmpty(
                        PantopusIcon.Sparkles,
                        "Nothing yet",
                        "When you ask Pantopus for something, you can follow it here.",
                        "Ask for something",
                        { path.go("ask") },
                    )
                else -> {
                    TakenCareList(
                        TakenCareUi(
                            paused = "Paused. Weekday coffee and everything else has stopped. Your briefings stay on.".takeIf { paused },
                            comingUp =
                                DrawnContent.comingUp.map {
                                    it.copy(
                                        muted = paused,
                                        words = if (waitsForRefund && it.id == "cortado") "Waits for your refund" else it.words,
                                    )
                                },
                            doneToday = DrawnContent.doneToday,
                            doneProblem = null,
                            hasEarlier = true,
                            off = emptyList(),
                        ),
                        TakenCareActions(
                            onOpen = { row ->
                                when (row.id) {
                                    "receipt" -> path.go("care/receipt")
                                    "cortado" -> path.go("cortado")
                                    "walk" -> path.go("idea/tell")
                                    else -> Unit
                                }
                            },
                            onTurnOn = {},
                            onEarlier = {},
                            onMemory = { path.go("memory") },
                        ),
                    )
                    CareCard {
                        CareRow(
                            PantopusIcon.Lock,
                            CareTone.Muted,
                            "What Pantopus can use",
                            null,
                            { path.go("idea/calendar") },
                            plainIcon = true,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MemoryPage(path: GalleryPath) {
    var kept by rememberSaveable { mutableStateOf(DrawnContent.remembered.map { it.id }) }
    var opened by rememberSaveable { mutableStateOf<String?>(null) }
    DrawnContent.remembered.firstOrNull { it.id == opened }?.let { fact ->
        DecisionSheet(
            DecisionUi(
                fact.icon,
                fact.tone,
                fact.title,
                fact.words,
                outlined = DecisionButton("Change it", "change"),
                quiet = listOf(DecisionButton("Forget it", "forget")),
            ),
            onButton = { button ->
                if (button.key == "forget") kept = kept - fact.id
                opened = null
            },
            onClose = { opened = null },
        )
    }
    Framed {
        CarePage("What Pantopus remembers", onBack = path::back) {
            Text("Tap one to change it or forget it.", fontSize = 16.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary)
            val rows = DrawnContent.remembered.filter { it.id in kept }
            if (rows.isNotEmpty()) {
                CareRows(rows, startsAtWords = false) { row -> CareRow(null, CareTone.Muted, row.title, row.words, { opened = row.id }) }
                QuietChoice(DecisionButton("Forget everything", "forgetAll"), { kept = emptyList() }, Modifier.fillMaxWidth())
            } else {
                CareNote(PantopusIcon.Bookmark, "Nothing is remembered. Weekday coffee keeps going until you stop it.")
            }
        }
    }
}

@Composable
private fun CortadoPage(path: GalleryPath) {
    var skipped by rememberSaveable { mutableStateOf(false) }
    val ui = DrawnContent.cortado
    Framed {
        CarePage("Oat cortado", onBack = path::back) {
            RegularOrderContent(
                if (skipped) {
                    ui.copy(
                        nextTitle = "Next: Thursday, pickup 7:42",
                        nextWords = "Tomorrow is skipped. You won't be charged.",
                        skip = DecisionButton("Put tomorrow back", "skip"),
                    )
                } else {
                    ui
                },
                onPart = { path.go("today/change") },
                onButton = { button -> if (button.key == "skip") skipped = !skipped else path.go("care.paused") },
                onRun = { path.go("care/receipt") },
            )
        }
    }
}

// ---- the week, a trip, away ----

@Composable
private fun WeekPage(path: GalleryPath) {
    var ticked by rememberSaveable { mutableStateOf(DrawnContent.jobs.map { it.key }) }
    Framed {
        CarePage("Your week", onBack = path::back, subtitle = "March 1 to 7") {
            WeekHouse(
                DrawnContent.jobs,
                ticked.toSet(),
                onTick = { job -> ticked = if (job.key in ticked) ticked - job.key else ticked + job.key },
                whoSees = "Sam will see these too.",
                onAdd = { path.replace("week.added") },
            )
            WeekThen(DrawnContent.asks, onAsk = { path.go(if (it.key == "bins") "idea/tell" else "week.added") })
        }
    }
}

@Composable
private fun WeekAddedPage(path: GalleryPath) {
    var answered by rememberSaveable { mutableStateOf(false) }
    val bins = DrawnContent.asks.last()
    Framed {
        CarePage("Your week", onBack = path::back, subtitle = "March 1 to 7") {
            WeekDoneCard("3 added for the house", "Sam sees them too", "week.added", onAction = { path.replace("week") })
            WeekQuestion(
                if (answered) bins else DrawnContent.friendsNow,
                listOf(
                    { place ->
                        CareButton(
                            if (answered) "See the message" else "Say yes",
                            { if (answered) path.replace("quiet") else answered = true },
                            place,
                            kind = CareButtonKind.Filled,
                        )
                    },
                    { place -> CareButton("Not this time", { if (answered) path.replace("quiet") else answered = true }, place) },
                ),
                after = "1 more after this".takeUnless { answered },
            )
        }
    }
}

@Composable
private fun TripPage(path: GalleryPath) {
    Framed {
        CarePage("Denver", onBack = path::back, subtitle = "March 9 to 12") {
            TripContent(
                DrawnContent.stops,
                {},
                DrawnContent.homeAway,
                { if (it.id == "coffee") path.go("cortado") },
                "We've told only Sam and Priya.",
            )
        }
    }
}

@Composable
private fun AwayPage(path: GalleryPath) {
    TodayFrame(path, today("Union Station", "Denver"), LocalDate.of(2027, 3, 10), half = null) {
        AwayTodayContent(
            "You're offline. This is from 8:02 AM.",
            DrawnContent.freeUntil,
            "Home is covered",
            "Sam has Biscuit. Priya has the packages.",
            onHome = { path.go("trip") },
            timeAtHome = "7:02 AM at home",
            sky = { Sky(38.0, "Light snow", WeatherConditionCode.SNOW, hour = 8, high = null, low = null) },
        )
        TakingCareLine("Pantopus is taking care of 2 things", { path.go("care") })
    }
}

// ---- asking, the menu, a business ----

@Composable
private fun AskPage(
    page: String,
    path: GalleryPath,
) {
    Framed {
        Column(modifier = Modifier.fillMaxSize()) {
            CarePage("Ask Pantopus", onBack = path::back, modifier = Modifier.weight(1f)) {
                Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                    Text(
                        "Lunch before my 1 o'clock, something light",
                        fontSize = 16.5.sp,
                        lineHeight = 23.sp,
                        color = PantopusColors.appTextInverse,
                        modifier =
                            Modifier
                                .widthIn(max = 300.dp)
                                .clip(RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp))
                                .background(PantopusColors.primary600)
                                .padding(horizontal = 16.dp, vertical = 11.dp),
                    )
                }
                when (page) {
                    "ask.looking" -> {
                        AskLooking("Looking for lunch near work…")
                        LaunchedEffect(Unit) {
                            delay(WORK_MS * 2)
                            path.replace("ask")
                        }
                    }
                    "ask.nothing" ->
                        AskNothingFits(
                            "Nothing fits in 45 minutes",
                            "Harbor Deli is the nearest fit, but you'd be back at 1:10, after your 1:00 meeting starts.",
                            listOf(DecisionButton("See Harbor Deli", "deli"), DecisionButton("Change my ask", "change")),
                            { path.replace("ask.looking") },
                        )
                    else -> {
                        Text("Here's one that fits.", fontSize = 16.5.sp, lineHeight = 22.sp, color = PantopusColors.appText)
                        AskAnswerCard(
                            DrawnContent.sheets.getValue("buy"),
                            { path.go(if (it.key == "order") "ask/buy.sending" else "ask.nothing") },
                        )
                    }
                }
            }
            if (page == "ask.looking") {
                CareButton("Stop", { path.back() }, Modifier.padding(16.dp).fillMaxWidth(), kind = CareButtonKind.Outlined)
            } else {
                AskComposer { path.go("ask.looking") }
            }
        }
    }
}

/** Where the app's own Ask Pantopus has its composer. */
@Composable
private fun AskComposer(onSend: () -> Unit) {
    val shape = RoundedCornerShape(28.dp)
    Row(
        modifier =
            Modifier
                .padding(16.dp)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderStrong, shape)
                .padding(start = 20.dp, end = 7.dp, top = 7.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Ask for anything", fontSize = 16.5.sp, color = PantopusColors.appTextMuted, modifier = Modifier.weight(1f))
        Box(
            modifier = Modifier.size(48.dp).clip(CircleShape).background(PantopusColors.primary600).clickable(onClick = onSend),
            contentAlignment = Alignment.Center,
        ) { PantopusIconImage(PantopusIcon.ArrowUp, "Send", size = 20.dp, tint = PantopusColors.appTextInverse) }
    }
}

@Composable
private fun MenuPage(path: GalleryPath) {
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appTextMuted).clickable(onClick = path::back)) {
        NavigationDrawer(
            NavigationDrawerContext.Personal("Maya Chen"),
            onSelect = { if (it.name == "TakenCareOf") path.replace("care") },
            onSwitch = {},
            onBackToHub = {},
            counts = NavigationDrawerPersonalCounts(homes = 1, businesses = 1, takenCare = 4),
            ownerChip = NavigationDrawerOwnerChip("Open Chen Ceramics", 2) { path.replace("business") },
        )
    }
}

@Composable
private fun BusinessPage(path: GalleryPath) {
    CompositionLocalProviderInBusiness {
        Column(modifier = Modifier.fillMaxSize().background(PantopusColors.businessBg).systemBarsPadding()) {
            Column(modifier = Modifier.weight(1f).background(PantopusColors.appBg).verticalScroll(rememberScrollState())) {
                Row(
                    modifier = Modifier.fillMaxWidth().background(PantopusColors.businessBg).padding(horizontal = 4.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    NavigationMenuButton(onClick = { path.go("menu") }, testTag = "gallery.menu")
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Mill Café",
                            fontSize = 22.sp,
                            lineHeight = 27.sp,
                            fontWeight = FontWeight.Bold,
                            color = PantopusColors.appText,
                        )
                        Text(
                            "Open for orders",
                            fontSize = 13.sp,
                            lineHeight = 17.sp,
                            fontWeight = FontWeight.Bold,
                            color = PantopusColors.business,
                        )
                    }
                    MessagesButton(testTag = "gallery.chat")
                }
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    NeedsYouNow(
                        NeedsYouNowUi.Lead(
                            NeedsYouLeadUi(
                                "orders",
                                "business_orders",
                                PantopusIcon.Store,
                                CareTone.Business,
                                "2 new orders",
                                "The oldest has waited 4 minutes",
                                null,
                                listOf(NeedsYouButtonUi("orders", "See the orders", filled = true) {}),
                            ),
                            NeedsYouMoreUi("A table for 7 on Saturday?") { path.go("business/table") },
                        ),
                    )
                    TakingCareLine("Pantopus is taking care of 2 things", { path.go("care") })
                }
                BusinessHomeTop(
                    waiting = emptyList(),
                    quick =
                        listOf(
                            BusinessQuickAction(PantopusIcon.CreditCard, "Take payment", "Counter QR or pay link", "gallery.pay") {},
                            BusinessQuickAction(PantopusIcon.Ban, "Mark sold out", "One-tap stock update", "gallery.soldOut") {},
                            BusinessQuickAction(PantopusIcon.FileText, "Send invoice", "Bill a customer", "gallery.invoice") {},
                            BusinessQuickAction(PantopusIcon.Camera, "Post a Moment", "Link an item to buy", "gallery.moment") {},
                        ),
                )
            }
            BusinessModeBar(BusinessTab.entries, BusinessTab.Home, onSelect = {})
        }
    }
}

@Composable
private fun CompositionLocalProviderInBusiness(content: @Composable () -> Unit) =
    androidx.compose.runtime.CompositionLocalProvider(LocalHostedInTab provides true, content = content)

// ---- the sheets ----

/** Where each button of each sheet leads, with the made-up content: "" closes the sheet. */
private val NEXT: Map<Pair<String, String>, String> =
    mapOf(
        ("buy" to "order") to "/buy.sending",
        ("buy" to "else") to "ask.looking",
        ("tell" to "send") to "/missed",
        ("receipt" to "wrong") to "/wrong",
        ("wrong" to "notReady") to "/refund.ask",
        ("wrong" to "wrongDrink") to "/refund.ask",
        ("wrong" to "wrongAmount") to "/refund.ask",
        ("wrong" to "somethingElse") to "/refund.ask",
        ("refund.ask" to "refund") to "/refund.requested",
        ("notOrdered" to "else") to "ask.looking",
        ("price" to "order") to "/buy.sending",
        ("declined" to "anotherCard") to "/buy",
        ("skip.failed" to "again") to "today.skipped",
        ("table.fell" to "tell") to "/tell",
        ("table.fell" to "place") to "ask.looking",
        ("skip.tooLate" to "tomorrow") to "cortado",
    )

@Composable
private fun DrawnSheet(
    page: String,
    sheet: String,
    path: GalleryPath,
) {
    val close = { path.replace(page) }
    val next: (String) -> Unit = { to -> path.replace(if (to.startsWith("/")) page + to else to.ifEmpty { page }) }
    when (sheet) {
        "where" -> {
            var locating by remember { mutableStateOf(false) }
            LaunchedEffect(locating) {
                if (locating) {
                    delay(WORK_MS)
                    path.replace("answer")
                }
            }
            WhereAreYouSheet({ locating = true }, { path.replace("answer") }, close, locating)
        }
        "everyday" ->
            EveryWeekdaySheet(
                "Sent to Mill Café",
                "$6.25. We'll tell you if they say yes or no.",
                "That's 4 mornings.\nEvery weekday?",
                "We'd order it at 7:30 unless you skip by 7:25. Your Visa is charged each time, up to $7 a day, until March 31.",
                DecisionButton("Yes, every weekday", "yes"),
                DecisionButton("No, just when I ask", "no"),
                { path.replace(if (it.key == "yes") "cortado" else page) },
                close,
            )
        "calendar" ->
            CalendarPermissionSheet(
                "Want lunch to fit around your meetings?",
                "Pantopus would see when you're busy. Not what the meeting is, and not who's in it.",
                DecisionButton("Connect my calendar", "connect"),
                DecisionButton("Not now", "notNow"),
                "Lunch still works without it.",
                { path.replace("idea") },
                close,
            )
        "change" -> {
            var picked by rememberSaveable { mutableStateOf("drip") }
            ChangeSheet(
                ChangeUi(
                    "What would you like?",
                    "If you do nothing, we order your oat cortado.",
                    DrawnContent.drinks,
                    picked,
                    DecisionButton("Just today", "once"),
                    DecisionButton("Every weekday", "always"),
                ),
                { picked = it.key },
                { close() },
                close,
            )
        }
        else -> {
            val ui = DrawnContent.sheets[sheet] ?: return
            DecisionSheet(
                ui,
                { button -> next(NEXT[sheet to button.key].orEmpty()) },
                close,
                picture =
                    if (sheet == "card") {
                        { CardToSend("Happy birthday, Mom. We can't wait to see you.\nLove, Maya and Sam", art = { BirthdayFlower() }) }
                    } else {
                        null
                    },
            )
            if (sheet == "buy.sending") {
                LaunchedEffect(Unit) {
                    delay(WORK_MS * 3)
                    close()
                }
            }
        }
    }
}

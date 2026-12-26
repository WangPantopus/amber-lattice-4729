@file:Suppress("LongMethod", "LongParameterList", "PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.mailbox.mailbox_root

import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.mailbox.HolidayCardsResponse
import app.pantopus.android.data.api.models.mailbox.SentCard
import app.pantopus.android.data.api.models.mailbox.onlyEntry
import app.pantopus.android.data.api.models.mailbox.v2.MailHome
import app.pantopus.android.data.api.models.mailbox.v2.MailSentSummary
import app.pantopus.android.data.api.models.mailbox.v2.MailVacationHold
import app.pantopus.android.data.api.models.mailoffers.EarnSummaryDto
import app.pantopus.android.data.api.models.mailoffers.LocalOfferItemDto
import app.pantopus.android.data.api.models.mailoffers.LocalOffersShelfDto
import app.pantopus.android.data.mailbox.HolidayCardsRepository
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.guidance.GuidanceScreen
import app.pantopus.android.ui.guidance.GuidanceSpot
import app.pantopus.android.ui.guidance.GuidanceSpotFacts
import app.pantopus.android.ui.screens.ceremonial_mail_open.MailWelcomePorch
import app.pantopus.android.ui.screens.mailbox.cards.CardMantel
import app.pantopus.android.ui.screens.mailbox.cards.CardWelcomeStrip
import app.pantopus.android.ui.screens.mailbox.cards.CardWriteBackRequest
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardRow
import app.pantopus.android.ui.screens.mailbox.cards.TakeBackDialog
import app.pantopus.android.ui.screens.mailbox.cards.mantelCards
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardStampsRow
import app.pantopus.android.ui.screens.mailbox.cards.table.CardOnTable
import app.pantopus.android.ui.screens.mailbox.cards.table.CardSoundsSetting
import app.pantopus.android.ui.screens.mailbox.cards.table.CardTableDialog
import app.pantopus.android.ui.screens.mailbox.components.MailboxHeroState
import app.pantopus.android.ui.screens.mailbox.local_offers.HouseholdOfferSettingsSheet
import app.pantopus.android.ui.screens.mailbox.local_offers.LocalOffersShelf
import app.pantopus.android.ui.screens.mailbox.local_offers.LocalOffersShelfViewModel
import app.pantopus.android.ui.screens.mailbox.local_offers.MailRewardsMiniCard
import app.pantopus.android.ui.screens.mailbox.local_offers.SavedLine
import app.pantopus.android.ui.screens.place.verify.PlaceVerifyMethod
import app.pantopus.android.ui.screens.place.verify.PlaceVerifySheet
import app.pantopus.android.ui.screens.root.PullToRefreshUnderHeader
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderLayout
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import java.time.Year
import java.time.ZoneId

/**
 * The Mailbox, the Mail tab's top screen (Mail tab, receiving; drawings `Main`, `R1-Before`, `R2-Delivery`,
 * `R4-NoMail`, `R9-Counter`, `R10-Vault`, `R11-Vacation`, `R12-Welcome`, `R14-HomeLocked`). One scrolling page: the
 * morning round in the hero card, a mail hold when there is one, the drawers Me · Home · Biz, and Incoming · Counter ·
 * Vault: the pieces drawn as paper, grouped by the day they came; the Counter with its due tags, soonest first; the
 * Vault's folders, search and archive. A Home whose address isn't proven yet is a closed box with Verify your home. The
 * first visit after a round plays the delivery moment; the first day brings the porch with the sealed welcome letter.
 * Errors say what happened and offer Try again; pull to refresh reads everything again.
 *
 * The menu keeps Mail tasks, Home records, Stamps and Hold my mail (Mail party and Community with Mail extras). The
 * scan entries, "Find a mailbox" and "My mail day" are gone (no photographing paper mail, founder 2026-10-26).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MailboxRootScreen(
    onOpenMail: (String) -> Unit,
    /** A Christmas card from the list, with the other cards waiting, oldest first ("Open the next card", plan Part 4). */
    onOpenCard: ((mailId: String, next: List<String>) -> Unit)? = null,
    onOpenSearch: () -> Unit = {},
    onOpenVacationHold: () -> Unit = {},
    onOpenStamps: () -> Unit = {},
    onOpenCompose: () -> Unit = {},
    onOpenRoutingQueue: () -> Unit = {},
    onOpenMailParty: () -> Unit = {},
    onOpenCommunity: () -> Unit = {},
    onOpenRecords: () -> Unit = {},
    onOpenMailTasks: () -> Unit = {},
    onBack: (() -> Unit)? = null,
    /** The side menu, while the Mailbox is the Mail tab's top screen (the Mail tab, 2026-10-27). */
    onOpenMenu: (() -> Unit)? = null,
    /** Pay on the Counter: the existing invoice screen for that bill's invoice. */
    onPay: (invoiceId: String) -> Unit = {},
    /** Verify your home on the closed Home drawer: the Place verify sheet's doors for that Home. */
    onStartVerify: ((homeId: String, method: PlaceVerifyMethod) -> Unit)? = null,
    onOpenVerificationStatus: ((homeId: String) -> Unit)? = null,
    /** "Send a Christmas card" or today's card, at the top of Me (launch keys `holiday_cards` + `mailbox`). */
    onOpenCards: () -> Unit = {},
    /** One of the other days' cards, or with no kind all of them (the sheet). */
    onOpenCardKind: (CardSheetKind?) -> Unit = {},
    /** A card in Sent: its own page, with its trail and Take it back. */
    onOpenSentCard: (String) -> Unit = {},
    /** Wave E: a piece on the Home drawer's "Local Offers" shelf (its delivery, and the Home it came to). */
    onOpenOffer: (deliveryId: String, homeId: String?) -> Unit = { _, _ -> },
    /** "Your savings", from the line under the shelf. */
    onOpenSavings: () -> Unit = {},
    /** Wave E, tier E3: the Wallet, from the rewards card under the shelf. */
    onOpenWallet: () -> Unit = {},
    viewModel: MailboxRootViewModel = hiltViewModel(),
    vault: MailVaultViewModel = hiltViewModel(),
    sentList: MailSentViewModel = hiltViewModel(),
    offersShelf: LocalOffersShelfViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val localOffers by offersShelf.shelf.collectAsStateWithLifecycle()
    val mailRewards by offersShelf.earn.collectAsStateWithLifecycle()
    val shelfContext = LocalContext.current
    LaunchedEffect(offersShelf) {
        offersShelf.problem.collect { android.widget.Toast.makeText(shelfContext, it, android.widget.Toast.LENGTH_LONG).show() }
    }
    val localOffersOn by offersShelf.on.collectAsStateWithLifecycle()
    val savedLine by offersShelf.savedLine.collectAsStateWithLifecycle()
    var offerSettingsHome by remember { mutableStateOf<String?>(null) }
    val hero by viewModel.hero.collectAsStateWithLifecycle()
    val drawers by viewModel.drawers.collectAsStateWithLifecycle()
    val drawerUnread by viewModel.drawerUnread.collectAsStateWithLifecycle()
    val selectedDrawer by viewModel.selectedDrawer.collectAsStateWithLifecycle()
    val selectedTab by viewModel.selectedTab.collectAsStateWithLifecycle()
    val pendingRoutingCount by viewModel.pendingRoutingCount.collectAsStateWithLifecycle()
    val deliveryMoment by viewModel.deliveryMoment.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val homes by viewModel.homes.collectAsStateWithLifecycle()
    val hold by viewModel.vacationHold.collectAsStateWithLifecycle()
    val welcome by viewModel.welcome.collectAsStateWithLifecycle()
    val zone by viewModel.mailZone.collectAsStateWithLifecycle()
    val cards by viewModel.cards.collectAsStateWithLifecycle()
    val sent by viewModel.sent.collectAsStateWithLifecycle()
    var verifyHome by remember { mutableStateOf<MailHome?>(null) }
    var confirmTakeBack by remember { mutableStateOf<SentCard?>(null) }

    LaunchedEffect(Unit) {
        viewModel.configureNavigation(onOpenMail = onOpenMail, onOpenCard = onOpenCard)
        viewModel.load()
        Analytics.track(AnalyticsEvent.ScreenMailboxRootViewed)
    }
    // The Vault's folders for the open drawer, read when the Vault tab shows (Sent has no tabs).
    LaunchedEffect(selectedTab, selectedDrawer, homes) {
        if (selectedTab == MailboxTab.Vault && selectedDrawer != MailboxDrawer.Sent) vault.show(selectedDrawer, homes)
    }
    SentReads(selectedDrawer, zone, sentList)
    // Back on the Mailbox after a while (or the next morning, or from paying a bill): today's mail, not what was read before.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.refreshIfStale() }
    // The Mail tab's first screen (the side menu marks it), for the guidance cards: card 4, pointer 15 and card 22.
    if (onOpenMenu != null) {
        GuidanceSpot(GuidanceSpotFacts(GuidanceScreen.Mail, ready = state !is MailboxUiState.Loading, sentAny = sent?.any == true))
    }

    CompositionLocalProvider(LocalOpenLocalOffer provides onOpenOffer) {
        Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("mailboxRoot")) {
            // The mailbox and the mail scroll under the header, which slides away while they scroll down and comes back
            // near the top (founder request 2026-11-07, as on iPhone).
            ScrollAwayHeaderLayout(
                header = {
                    MailboxTopBar(
                        onBack = onBack,
                        onOpenMenu = onOpenMenu,
                        onOpenSearch = onOpenSearch,
                        onOpenVacationHold = onOpenVacationHold,
                        onOpenStamps = onOpenStamps,
                        onOpenMailParty = onOpenMailParty,
                        onOpenCommunity = onOpenCommunity,
                        onOpenRecords = onOpenRecords,
                        onOpenMailTasks = onOpenMailTasks,
                        offerSettings = offerSettingsEntries(homes, localOffersOn) { offerSettingsHome = it },
                        onBroughtBack = viewModel::refresh,
                    )
                },
                modifier = Modifier.fillMaxSize(),
            ) { top ->
                PullToRefreshUnderHeader(
                    isRefreshing = refreshing,
                    onRefresh = {
                        viewModel.refresh()
                        offersShelf.readSwitch()
                        when {
                            selectedDrawer == MailboxDrawer.Sent -> sentList.refresh()
                            selectedTab == MailboxTab.Vault -> vault.refresh()
                        }
                    },
                    top = top,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    MailboxList(
                        state = state,
                        hero = hero,
                        hold = hold,
                        zone = zone,
                        drawers = drawers,
                        drawerUnread = { drawerUnread[it.backendKey] ?: 0 },
                        selectedDrawer = selectedDrawer,
                        selectedTab = selectedTab,
                        homes = homes,
                        pendingRoutingCount = pendingRoutingCount,
                        vault = vault,
                        viewModel = viewModel,
                        onOpenHold = onOpenVacationHold,
                        onOpenRoutingQueue = onOpenRoutingQueue,
                        onPay = { invoiceId ->
                            viewModel.payOpened()
                            onPay(invoiceId)
                        },
                        onVerify = { home -> verifyHome = home },
                        cards = cards,
                        onOpenCards = onOpenCards,
                        onOpenCardKind = onOpenCardKind,
                        // The flag counts cards with `holiday_cards` on and letters with `mail_extras` on; Sent itself needs
                        // only `mailbox`.
                        sent =
                            SentContent(
                                list = sentList,
                                waiting = if (LaunchFeatures.holidayCards) waitingCardsOf(sent) else 0,
                                waitingLetters = if (LaunchFeatures.mailExtras) sent?.waitingLetters ?: 0 else 0,
                                onOpen = onOpenSentCard,
                                onTakeBack = { confirmTakeBack = it },
                            ),
                        offers =
                            localOffersContent(
                                shelf = localOffers,
                                earn = mailRewards,
                                saved = SavedOnOffers(savedLine, onOpenSavings),
                                shelfModel = offersShelf,
                                onOpenOffer = onOpenOffer,
                                onOpenWallet = onOpenWallet,
                            ) { offerSettingsHome = it },
                        contentTop = top,
                    )
                }
            }
            // Launch cut #8 (Mail extras): writing letters is hidden, so no compose button.
            if (LaunchFeatures.mailExtras) {
                FloatingActionButton(
                    onClick = onOpenCompose,
                    containerColor = PantopusColors.primary600,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(Spacing.s4).testTag("mailboxRootCompose"),
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Pencil,
                        contentDescription = "Write a letter",
                        tint = PantopusColors.appTextInverse,
                    )
                }
            }
            deliveryMoment?.let { moment ->
                DeliveryMoment(count = moment.count, cameWhen = moment.cameWhen, onDone = viewModel::deliveryMomentShown)
            }
        }
    }
    // The first day: once the delivery moment has played, Pantopus's sealed welcome letter waits.
    WelcomeLetter(welcome.takeIf { deliveryMoment == null }, onDone = viewModel::welcomeDone, onOpen = viewModel::openMail)
    confirmTakeBack?.let { card ->
        TakeBackDialog(
            byEmail = card.byEmail,
            byLink = card.byLink,
            onTakeBack = {
                confirmTakeBack = null
                sentList.takeBack(card.id)
            },
            onKeep = { confirmTakeBack = null },
            freesToday = MailSentWords.sentToday(card, zone),
            postage = MailSentWords.stampComesBack(card, cards?.postageEnabled == true),
            notEmailedYet = MailSentWords.notEmailedYet(card),
        )
    }
    offerSettingsHome?.let { home -> HouseholdOfferSettingsSheet(homeId = home, onDismiss = { offerSettingsHome = null }) }
    verifyHome?.let { home ->
        if (onStartVerify != null) {
            PlaceVerifySheet(
                address = home.addressLine.orEmpty(),
                homeId = home.homeId,
                onStart = { method ->
                    verifyHome = null
                    onStartVerify(home.homeId, method)
                },
                onDismiss = { verifyHome = null },
                onOpenDocumentStatus =
                    onOpenVerificationStatus?.let { open ->
                        {
                            verifyHome = null
                            open(home.homeId)
                        }
                    },
            )
        }
    }
}

@Composable
private fun MailboxList(
    state: MailboxUiState,
    hero: MailboxHeroState?,
    hold: MailVacationHold?,
    zone: ZoneId,
    drawers: List<MailboxDrawer>,
    drawerUnread: (MailboxDrawer) -> Int,
    selectedDrawer: MailboxDrawer,
    selectedTab: MailboxTab,
    homes: List<MailHome>,
    pendingRoutingCount: Int,
    vault: MailVaultViewModel,
    viewModel: MailboxRootViewModel,
    onOpenHold: () -> Unit,
    onOpenRoutingQueue: () -> Unit,
    onPay: (String) -> Unit,
    onVerify: (MailHome) -> Unit,
    cards: HolidayCardsResponse?,
    onOpenCards: () -> Unit,
    onOpenCardKind: (CardSheetKind?) -> Unit,
    sent: SentContent,
    /** Wave E: the Home drawer's "Local Offers" shelf; nothing while its switch is off. */
    offers: LocalOffersContent,
    /** The header drawn over the top of the list: the hero starts below it. */
    contentTop: Dp,
) {
    val shelf by viewModel.vaultShelf.collectAsStateWithLifecycle()
    val sentState by sent.list.state.collectAsStateWithLifecycle()
    val takingBack by sent.list.takingBack.collectAsStateWithLifecycle()
    val takeBackError by sent.list.takeBackError.collectAsStateWithLifecycle()
    val folders by vault.folders.collectAsStateWithLifecycle()
    val query by vault.query.collectAsStateWithLifecycle()
    val search by vault.search.collectAsStateWithLifecycle()
    val listState = rememberLazyListState()
    ScrollAwayHeaderPage(listState)
    // A link to the household's mail.
    val homeMailAsked by MailboxRepository.homeMailAsked.collectAsStateWithLifecycle()
    LaunchedEffect(homeMailAsked) {
        if (homeMailAsked) {
            viewModel.selectDrawer(MailboxDrawer.Home)
            MailboxRepository.askForHomeMail(false)
        }
    }
    // "Your mail is here" or Mail tapped again: back up to the hero (Incoming for the morning's mail), even when the ask
    // came while another tab was showing and this list is coming back where it was left.
    val top by MailboxRepository.mailboxTop.collectAsStateWithLifecycle()
    var shownTop by rememberSaveable { mutableLongStateOf(top.id) }
    LaunchedEffect(top) {
        if (top.id != shownTop) {
            shownTop = top.id
            if (top.incoming) viewModel.selectTab(MailboxTab.Incoming)
            listState.scrollToItem(0)
        }
    }
    val searching = selectedTab == MailboxTab.Vault && search != null
    val showingSent = selectedDrawer == MailboxDrawer.Sent
    val endReached by rememberUpdatedState { loadNextPage(showingSent, searching, state, sent.list, viewModel) }
    // Near the end of the pieces (or of Sent): the next page.
    LaunchedEffect(listState, state, sentState) {
        snapshotFlow {
            val last = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            last >= listState.layoutInfo.totalItemsCount - LOAD_MORE_AHEAD
        }.distinctUntilChanged().filter { it }.collect { endReached() }
    }
    // Home mail opens once the address is proven: with no Home open yet, the drawer is a closed box.
    val waiting = homes.filter { it.mailAccess == "needs_proof" }
    val closedHome = waiting.firstOrNull()?.takeIf { selectedDrawer == MailboxDrawer.Home && homes.none { it.mailAccess == "open" } }
    val emptyDayCard = showsEmptyDayCard(hero, sent, selectedDrawer, cards)
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(top = contentTop, bottom = Spacing.s8),
    ) {
        // Always the first item, so the card coming in after the first frame isn't inserted above the scroll position.
        item(key = "hero") { MailboxTopCard(hero, emptyDayCard, cards, sent, onOpenCards, viewModel::openSent) }
        if (hold != null) item(key = "hold") { MailHoldBanner(hold, zone, onOpenHold) }
        item(key = "drawers") { MailboxDrawerRow(drawers, selectedDrawer, drawerUnread, viewModel::selectDrawer) }
        // Sent has no tabs: what was sent, and nothing of the drawers' mail.
        if (showingSent) {
            sentItems(
                state = sentState,
                takingBack = takingBack,
                takeBackError = takeBackError,
                onOpen = { card -> sent.onOpen(card.id) },
                onTakeBack = sent.onTakeBack,
                onRetry = sent.list::refresh,
                onRetryMore = sent.list::retryLoadMore,
            )
            return@LazyColumn
        }
        if (pendingRoutingCount > 0) item(key = "routing") { PendingRoutingBanner(pendingRoutingCount, onOpenRoutingQueue) }
        item(key = "tabs") { MailboxTabRow(MailboxTab.entries, selectedTab, viewModel::selectTab) }
        if (closedHome != null) {
            item(key = "closedHome") {
                MailClosedHomeDrawer(
                    closedHome,
                    onVerify = { onVerify(closedHome) },
                    onGoToMe = { viewModel.selectDrawer(MailboxDrawer.Me) },
                )
            }
            return@LazyColumn
        }
        if (selectedDrawer == MailboxDrawer.Home) {
            waiting.firstOrNull()?.let { home -> item(key = "homeWaiting") { MailHomeWaitingBanner(home) { onVerify(home) } } }
        }
        mantelItem(state, selectedDrawer, selectedTab, viewModel::openMail)
        welcomeItem(cards, selectedDrawer, selectedTab, viewModel, onOpenCards)
        holidayCardItem(cards, selectedDrawer, selectedTab, emptyDayCard, onOpenCards)
        cardStampsItem(selectedDrawer, selectedTab, cards, onOpenCardKind)
        when (selectedTab) {
            MailboxTab.Incoming -> {
                incomingItems(state, viewModel)
                // Wave E: local offers sit under the household's mail, on their own shelf, never among the pieces.
                if (selectedDrawer == MailboxDrawer.Home) localOffersItems(offers)
            }
            MailboxTab.Counter -> counterItems(state, viewModel, onPay)
            MailboxTab.Vault ->
                vaultItems(
                    VaultContent(state, shelf, folders, query, search, zone),
                    vault,
                    viewModel,
                )
        }
    }
}

/** The other days' cards, four stamps under the Christmas ones in one's own new mail: they stay all year, on a day with no mail too. */
private fun LazyListScope.cardStampsItem(
    drawer: MailboxDrawer,
    tab: MailboxTab,
    cards: HolidayCardsResponse?,
    onOpenCardKind: (CardSheetKind?) -> Unit,
) {
    if (drawer != MailboxDrawer.Me || tab != MailboxTab.Incoming) return
    val sheet = cards?.sheet ?: return
    item(key = "cardStamps") { CardStampsRow(sheet, onOpen = onOpenCardKind, onAll = { onOpenCardKind(null) }) }
}

/**
 * A day with no mail on your own mailbox, while cards are open: the top card invites you to send one (TABCARD §2b).
 * With the flag up the card says so instead, as on any other day.
 */
private fun showsEmptyDayCard(
    hero: MailboxHeroState?,
    sent: SentContent,
    drawer: MailboxDrawer,
    cards: HolidayCardsResponse?,
): Boolean =
    hero?.noMailToday == true && sent.waiting + sent.waitingLetters == 0 && drawer == MailboxDrawer.Me &&
        HolidayCardsRepository.cardsOpen(cards)

/** The Mailbox's top card: its placeholder while read, the day-with-no-mail invitation, or the morning round. */
@Composable
private fun MailboxTopCard(
    hero: MailboxHeroState?,
    emptyDayCard: Boolean,
    cards: HolidayCardsResponse?,
    sent: SentContent,
    onOpenCards: () -> Unit,
    onOpenSent: () -> Unit,
) {
    when {
        hero == null -> MailboxHeroPlaceholder()
        emptyDayCard -> MailboxEmptyDayCard(hero, cards, onSend = onOpenCards)
        else -> MailboxHeroCard(hero, waiting = sent.waiting, waitingLetters = sent.waitingLetters, onOpenSent = onOpenSent)
    }
}

/**
 * Christmas cards (launch keys `holiday_cards` + `mailbox`): the way in, at the top of your own mail (Me, Incoming),
 * while sending is open ([HolidayCardsRepository.cardsOpen], the rule every other way in follows). Not while the top
 * card is the day-with-no-mail invitation, which has its own "Send a Christmas card" (no two doors on one screen).
 */
private fun LazyListScope.holidayCardItem(
    cards: HolidayCardsResponse?,
    drawer: MailboxDrawer,
    tab: MailboxTab,
    emptyDayCard: Boolean,
    onOpen: () -> Unit,
) {
    if (drawer != MailboxDrawer.Me || tab != MailboxTab.Incoming || emptyDayCard) return
    val open = cards?.takeIf { HolidayCardsRepository.cardsOpen(it) } ?: return
    item(key = "holidayCards") { HolidayCardRow(open, onOpen) }
}

/**
 * The mantel (plan Part 7): this season's opened Christmas cards standing on a shelf, the first thing in your own mail
 * (Me, Incoming) once the list holds one. It scrolls away with the list.
 */
private fun LazyListScope.mantelItem(
    state: MailboxUiState,
    drawer: MailboxDrawer,
    tab: MailboxTab,
    onOpen: (String) -> Unit,
) {
    if (!LaunchFeatures.holidayCards || drawer != MailboxDrawer.Me || tab != MailboxTab.Incoming) return
    val loaded = state as? MailboxUiState.Loaded ?: return
    val cards = mantelCards(loaded.sections.flatMap { it.pieces })
    if (cards.isEmpty()) return
    item(key = "mantel") { CardMantel(cards, onOpen, modifier = Modifier.padding(bottom = 4.dp)) }
}

/**
 * The welcome strip under the mantel (cards-next Wave 4.1): only from `welcome` on the cards read while it says
 * `improved`, in Me's Incoming, until it's shut on this phone. "Write back" opens the card with its reply ready.
 */
private fun LazyListScope.welcomeItem(
    cards: HolidayCardsResponse?,
    drawer: MailboxDrawer,
    tab: MailboxTab,
    viewModel: MailboxRootViewModel,
    onOpenCards: () -> Unit,
) {
    if (drawer != MailboxDrawer.Me || tab != MailboxTab.Incoming) return
    val welcome = cards?.welcome?.takeIf { cards.improved } ?: return
    item(key = "cardWelcome") {
        var shut by rememberSaveable { mutableStateOf(viewModel.welcomeShut()) }
        if (!shut) {
            CardWelcomeStrip(
                welcome = welcome,
                boughtStamps = cards.stamps?.paidRemaining ?: 0,
                onWriteBack = {
                    CardWriteBackRequest.ask(welcome.cardId)
                    viewModel.openMail(welcome.cardId)
                },
                onSendCard = onOpenCards,
                onShut = {
                    shut = true
                    viewModel.shutWelcome()
                },
                modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
                sendWords = cards.onlyEntry ?: "Send a Christmas card",
            )
        }
    }
}

/** One "Local offer settings" row of the Mailbox's menu. */
private class OfferSettingsEntry(
    val label: String,
    val tag: String,
    val open: () -> Unit,
)

/**
 * Wave E: the Mailbox menu's "Local offer settings", for a person with the switch on: one for each Home whose mail is
 * open, named when there are several, since the shelf leads to none that turned offers off.
 */
private fun offerSettingsEntries(
    homes: List<MailHome>,
    on: Boolean,
    open: (homeId: String) -> Unit,
): List<OfferSettingsEntry> {
    val mine = homes.filter { on && it.mailAccess == "open" }
    return mine.mapIndexed { n, home ->
        val name = listOf(home.name, home.addressLine).firstOrNull { !it.isNullOrBlank() }?.takeIf { mine.size > 1 }
        OfferSettingsEntry(
            label = listOfNotNull("Local offer settings", name).joinToString(" · "),
            tag = if (n == 0) "offerSettings" else "offerSettings.${home.homeId}",
            open = { open(home.homeId) },
        )
    }
}

private fun localOffersContent(
    shelf: LocalOffersShelfDto?,
    earn: EarnSummaryDto?,
    saved: SavedOnOffers,
    shelfModel: LocalOffersShelfViewModel,
    onOpenOffer: (deliveryId: String, homeId: String?) -> Unit,
    onOpenWallet: () -> Unit,
    openSettings: (homeId: String) -> Unit,
) = LocalOffersContent(
    shelf = shelf,
    earn = earn,
    saved = saved,
    onOpen = { offer -> onOpenOffer(offer.deliveryId, offer.homeId) },
    onRemove = shelfModel::remove,
    onShown = shelfModel::shown,
    // The household's settings belong to a Home; a shelf of notes alone has none to manage.
    onManage = shelf?.homes?.firstOrNull()?.let { home -> { openSettings(home.homeId) } },
    onOpenWallet = onOpenWallet,
)

/** Wave E: what the Home drawer's Incoming list shows under the household's mail. */
internal class LocalOffersContent(
    val shelf: LocalOffersShelfDto?,
    val earn: EarnSummaryDto?,
    val saved: SavedOnOffers,
    val onOpen: (LocalOfferItemDto) -> Unit,
    val onRemove: (LocalOfferItemDto) -> Unit,
    val onShown: (deliveryId: String) -> Unit,
    val onManage: (() -> Unit)?,
    val onOpenWallet: () -> Unit,
)

/** The line with what the person saved ("You saved $86.40 this year"; null until something was), and the page it opens. */
internal class SavedOnOffers(
    val line: String?,
    val onOpen: () -> Unit,
)

/**
 * The "Local Offers" shelf, what the person saved with them and, where rewards are open (tier E3), the small rewards card.
 * With nothing on the shelf only the savings line is left, if there is one.
 */
private fun LazyListScope.localOffersItems(offers: LocalOffersContent) {
    val shelf = offers.shelf?.takeIf { it.items.isNotEmpty() }
    if (shelf == null && offers.saved.line == null) return
    if (shelf != null) {
        item(key = "localOffers", contentType = "localOffers") {
            LocalOffersShelf(
                shelf = shelf,
                onOpen = offers.onOpen,
                onManage = offers.onManage,
                onRemove = offers.onRemove,
                onShown = offers.onShown,
            )
        }
    }
    offers.saved.line?.let { line ->
        item(key = "localOffersSaved", contentType = "localOffersSaved") { SavedLine(line, offers.saved.onOpen) }
    }
    offers.earn?.takeIf { shelf != null }?.let { earn ->
        item(key = "localOffersEarn", contentType = "localOffersEarn") { MailRewardsMiniCard(earn, offers.onOpenWallet) }
    }
    // The last piece's ×, and the savings line, clear the round "Write a letter" button over the end of the list.
    item(key = "localOffersRoom", contentType = "localOffersRoom") { Spacer(Modifier.height(Spacing.s12)) }
}

/** Incoming: the pieces by the day they came. */
private fun LazyListScope.incomingItems(
    state: MailboxUiState,
    viewModel: MailboxRootViewModel,
) {
    when (state) {
        MailboxUiState.Loading -> items(SKELETON_PIECES, key = { "skeleton-$it" }) { MailPieceSkeleton() }
        is MailboxUiState.Error -> item(key = "error") { MailboxErrorCard(state.message, viewModel::refresh) }
        is MailboxUiState.Empty -> item(key = "empty") { MailboxEmptyCard(state.headline, state.body) }
        is MailboxUiState.Loaded -> {
            state.sections.forEach { section ->
                if (section.title.isNotBlank()) {
                    item(key = "section-${section.id}", contentType = "heading") { MailSectionHeader(section.title) }
                }
                items(section.pieces, key = { it.id }, contentType = { it.kind }) { piece ->
                    MailPieceRow(piece, onOpen = { viewModel.openMail(piece.id) })
                }
            }
            if (state.hasMore || state.loadMoreError != null) {
                item(key = "footer") { MailboxListFooter(state.loadMoreError, viewModel::retryLoadMore) }
            }
        }
    }
}

/** The Counter: what needs the person, soonest due first, each with its tag and its button (board `R9-Counter`). */
private fun LazyListScope.counterItems(
    state: MailboxUiState,
    viewModel: MailboxRootViewModel,
    onPay: (String) -> Unit,
) {
    when (state) {
        MailboxUiState.Loading -> items(SKELETON_PIECES, key = { "skeleton-$it" }) { MailPieceSkeleton() }
        is MailboxUiState.Error -> item(key = "error") { MailboxErrorCard(state.message, viewModel::refresh) }
        is MailboxUiState.Empty -> item(key = "empty") { MailboxEmptyCard(state.headline, state.body) }
        is MailboxUiState.Loaded -> {
            item(key = "counterTop") { MailCounterTop(maxOf(state.total ?: 0, state.counter.size)) }
            itemsIndexed(state.counter, key = { _, item -> item.id }, contentType = { _, _ -> "counter" }) { index, item ->
                MailCounterRow(
                    item = item,
                    index = index,
                    onOpen = { viewModel.openMail(item.id) },
                    onAction = { item.payInvoiceId?.let(onPay) ?: viewModel.openMail(item.id) },
                )
            }
            item(key = "counterEnd") { MailCounterEnd(state.hasMore, state.loadMoreError, viewModel::retryLoadMore) }
        }
    }
}

/** Sent reads what was sent when it opens, and when the Mailbox shows again after a while (a pickup may have come). */
@Composable
private fun SentReads(
    selectedDrawer: MailboxDrawer,
    zone: ZoneId,
    sentList: MailSentViewModel,
) {
    LaunchedEffect(selectedDrawer, zone) {
        if (selectedDrawer == MailboxDrawer.Sent) sentList.show(zone)
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (selectedDrawer == MailboxDrawer.Sent) sentList.show(zone)
    }
}

/** Near the end of the list: Sent's next 25 (it knows when there are none), or the open drawer's next page. */
private fun loadNextPage(
    showingSent: Boolean,
    searching: Boolean,
    state: MailboxUiState,
    sent: MailSentViewModel,
    viewModel: MailboxRootViewModel,
) {
    when {
        showingSent -> sent.loadMore()
        !searching && (state as? MailboxUiState.Loaded)?.hasMore == true -> viewModel.loadMoreIfNeeded()
    }
}

/** The cards among what waits for the 7 a.m. pickup (the rest are letters). */
private fun waitingCardsOf(sent: MailSentSummary?): Int = ((sent?.waiting ?: 0) - (sent?.waitingLetters ?: 0)).coerceAtLeast(0)

/** Sent, for the list: its view model, the cards and letters that put the flag up, opening one, and Take it back (confirmed). */
private class SentContent(
    val list: MailSentViewModel,
    val waiting: Int,
    val waitingLetters: Int,
    val onOpen: (String) -> Unit,
    val onTakeBack: (SentCard) -> Unit,
)

/** What the Vault tab draws from: the filed list, the shelf it shows, the cabinet's folders and the search. */
private data class VaultContent(
    val state: MailboxUiState,
    val shelf: MailVaultShelf,
    val folders: MailVaultFolders,
    val query: String,
    val search: MailVaultSearch?,
    val zone: ZoneId,
)

/**
 * The Vault (board `R10-Vault`): search over everything filed, the drawer's manila folders (each Home's shared cabinet
 * for Home mail), Archived, and what's filed, newest first; a folder or Archived opens in place with All folders to go
 * back.
 */
private fun LazyListScope.vaultItems(
    content: VaultContent,
    vault: MailVaultViewModel,
    viewModel: MailboxRootViewModel,
) {
    item(key = "vaultSearch") {
        MailVaultSearchField(
            query = content.query,
            searching = content.search?.searching == true,
            onChange = vault::onQueryChange,
            onSubmit = vault::submitSearch,
            onClear = vault::clearSearch,
        )
    }
    val search = content.search
    if (search != null) return vaultSearchItems(search, content.zone, vault, viewModel)
    // Offline or Pantopus unreachable: the folders and the filed list failed together. One message, and Try again
    // reads both again.
    val folders = content.folders
    if (content.shelf == MailVaultShelf.All && folders is MailVaultFolders.Error && content.state is MailboxUiState.Error) {
        item(key = "vaultError") {
            MailVaultProblem(folders.message, "mailVaultError") {
                vault.refresh()
                viewModel.refresh()
            }
        }
        return
    }
    when (val shelf = content.shelf) {
        MailVaultShelf.All -> vaultCabinetItems(content.folders, vault, viewModel)
        is MailVaultShelf.Folder, MailVaultShelf.Archived -> {
            item(key = "vaultAllFolders") {
                MailVaultLinkRow("All folders", PantopusIcon.ChevronLeft, "mailVaultAllFolders", trailing = false) {
                    viewModel.openVaultShelf(MailVaultShelf.All)
                }
            }
            item(key = "vaultShelfTitle") { MailVaultShelfTitle(if (shelf is MailVaultShelf.Folder) shelf.label else "Archived") }
        }
    }
    when (val state = content.state) {
        MailboxUiState.Loading -> items(SKELETON_PIECES, key = { "skeleton-$it" }) { MailPieceSkeleton() }
        is MailboxUiState.Error -> item(key = "vaultError") { MailVaultProblem(state.message, "mailVaultError", viewModel::refresh) }
        is MailboxUiState.Empty -> item(key = "vaultEmpty") { MailVaultNote(state.body, "mailVaultEmpty") }
        is MailboxUiState.Loaded -> {
            items(state.filed, key = { it.id }, contentType = { "filed" }) { row ->
                MailFiledRow(row, vault.folderName(row.vaultFolderId), content.zone) { viewModel.openMail(row.id) }
            }
            if (state.hasMore || state.loadMoreError != null) {
                item(key = "footer") { MailboxListFooter(state.loadMoreError, viewModel::retryLoadMore) }
            }
        }
    }
}

/** The cabinet: the folders in pairs, titled per Home when there are several, then Archived and the filed list's heading. */
private fun LazyListScope.vaultCabinetItems(
    folders: MailVaultFolders,
    vault: MailVaultViewModel,
    viewModel: MailboxRootViewModel,
) {
    when (folders) {
        MailVaultFolders.Loading -> item(key = "vaultFoldersLoading") { MailPieceSkeleton() }
        is MailVaultFolders.Error ->
            item(key = "vaultFoldersError") { MailVaultProblem(folders.message, "mailVaultFoldersError", vault::refresh) }
        is MailVaultFolders.Loaded ->
            folders.cabinets.forEach { cabinet ->
                cabinet.title?.let { title -> item(key = "cabinet-${cabinet.key}") { MailSectionHeader(title) } }
                cabinet.folders.chunked(2).forEachIndexed { index, pair ->
                    item(key = "folders-${cabinet.key}-$index", contentType = "folders") {
                        MailVaultFolderRow(pair) { folder -> viewModel.openVaultShelf(MailVaultShelf.Folder(folder.id, folder.label)) }
                    }
                }
            }
    }
    item(key = "vaultArchived") {
        MailVaultLinkRow("Archived", PantopusIcon.Archive, "mailVaultArchived") { viewModel.openVaultShelf(MailVaultShelf.Archived) }
    }
    item(key = "vaultFiledTitle") { MailSectionHeader("Filed mail") }
}

/** Search results: the filed and archived pieces that match, or why not. */
private fun LazyListScope.vaultSearchItems(
    search: MailVaultSearch,
    zone: ZoneId,
    vault: MailVaultViewModel,
    viewModel: MailboxRootViewModel,
) {
    when {
        search.results.isEmpty() && search.error != null ->
            item(key = "vaultSearchError") { MailVaultProblem(search.error, "mailVaultSearchError", vault::submitSearch) }
        search.results.isEmpty() && search.searching -> item(key = "vaultSearching") { MailPieceSkeleton() }
        search.results.isEmpty() ->
            item(key = "vaultNoMatches") {
                MailVaultNote("Nothing you've filed matches. Try a sender or a word from the letter.", "mailVaultNoMatches")
            }
        else -> {
            item(key = "vaultMatches") {
                val count = "${search.results.size}" + if (search.canLoadMore) "+" else ""
                MailSectionHeader(if (search.results.size == 1) "1 filed piece matches" else "$count filed pieces match")
            }
            // While typing in the search box, the first tap on a match only puts the keyboard away.
            items(search.results, key = { "match-${it.id}" }, contentType = { "filed" }) { row ->
                Box(modifier = Modifier.firstTapClosesKeyboard()) {
                    MailFiledRow(row, vault.folderName(row.vaultFolderId), zone) { viewModel.openMail(row.id) }
                }
            }
            when {
                search.error != null ->
                    item(key = "vaultMoreError") { MailVaultProblem(search.error, "mailVaultMoreError", vault::loadMoreResults) }
                search.canLoadMore || search.searching ->
                    item(key = "vaultMore") { MailVaultMore(search.searching, vault::loadMoreResults) }
            }
        }
    }
}

/** An open folder's name, or Archived, over its pieces. */
@Composable
private fun MailVaultShelfTitle(title: String) {
    Text(
        title,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s1, bottom = Spacing.s2).semantics { heading() },
    )
}

/** ☰ (or Back), "Mail", search, and the Mailbox's menu, as the drawing's header. */
@Composable
private fun MailboxTopBar(
    onBack: (() -> Unit)?,
    onOpenMenu: (() -> Unit)?,
    onOpenSearch: () -> Unit,
    onOpenVacationHold: () -> Unit,
    onOpenStamps: () -> Unit,
    onOpenMailParty: () -> Unit,
    onOpenCommunity: () -> Unit,
    onOpenRecords: () -> Unit,
    onOpenMailTasks: () -> Unit,
    offerSettings: List<OfferSettingsEntry> = emptyList(),
    onBroughtBack: () -> Unit = {},
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = Spacing.s1, end = Spacing.s1, top = Spacing.s2, bottom = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when {
            onBack != null ->
                IconButton(onClick = onBack) {
                    PantopusIconImage(icon = PantopusIcon.ChevronLeft, contentDescription = "Back", tint = PantopusColors.appText)
                }
            onOpenMenu != null -> NavigationMenuButton(onClick = onOpenMenu, testTag = "mail.menu")
        }
        Text(
            "Mail",
            fontSize = 30.sp,
            lineHeight = 36.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f).padding(start = Spacing.s1).semantics { heading() },
        )
        IconButton(onClick = onOpenSearch, modifier = Modifier.testTag("mailboxRootSearch")) {
            PantopusIconImage(
                icon = PantopusIcon.Search,
                contentDescription = "Search all mail",
                size = 22.dp,
                tint = PantopusColors.appText,
            )
        }
        MailboxMenu(
            onOpenVacationHold = onOpenVacationHold,
            onOpenStamps = onOpenStamps,
            onOpenMailParty = onOpenMailParty,
            onOpenCommunity = onOpenCommunity,
            onOpenRecords = onOpenRecords,
            onOpenMailTasks = onOpenMailTasks,
            offerSettings = offerSettings,
            onBroughtBack = onBroughtBack,
        )
    }
}

/** The Mailbox's menu: Mail tasks, Home records, Stamps and Hold my mail (Mail party and Community with Mail extras). */
@Composable
private fun MailboxMenu(
    onOpenVacationHold: () -> Unit,
    onOpenStamps: () -> Unit,
    onOpenMailParty: () -> Unit,
    onOpenCommunity: () -> Unit,
    onOpenRecords: () -> Unit,
    onOpenMailTasks: () -> Unit,
    /** Wave E: each household's offer settings; none (always, while `business_mail_campaigns` is off) draws no row. */
    offerSettings: List<OfferSettingsEntry> = emptyList(),
    /** A shredded letter came back: the lists are read again. */
    onBroughtBack: () -> Unit = {},
) {
    var expanded by remember { mutableStateOf(false) }
    var shredded by rememberSaveable { mutableStateOf(false) }
    IconButton(onClick = { expanded = true }, modifier = Modifier.testTag("mailboxRootSettings")) {
        PantopusIconImage(
            icon = PantopusIcon.MoreVertical,
            contentDescription = "Mailbox menu",
            size = 22.dp,
            tint = PantopusColors.appText,
        )
    }
    if (shredded) {
        RecentlyShreddedSheet(
            onClose = { broughtBack ->
                shredded = false
                if (broughtBack) onBroughtBack()
            },
        )
    }
    DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
        @Composable
        fun entry(
            label: String,
            tag: String,
            onClick: () -> Unit,
        ) = DropdownMenuItem(
            text = { Text(label, color = PantopusColors.appText) },
            onClick = {
                expanded = false
                onClick()
            },
            modifier = Modifier.testTag("mailboxRootSettings.$tag"),
        )
        entry("Mail tasks", "mailTasks", onOpenMailTasks)
        // Launch cut #8 (Mail extras): the Family Mail Party and the community mail stream are hidden.
        if (LaunchFeatures.mailExtras) {
            entry("Mail party", "mailParty", onOpenMailParty)
            entry("Community mail", "community", onOpenCommunity)
        }
        entry("Home records", "homeRecords", onOpenRecords)
        entry("Stamps", "stamps", onOpenStamps)
        entry("Hold my mail", "vacationHold", onOpenVacationHold)
        entry("Recently shredded", "recentlyShredded") { shredded = true }
        // Wave E: also the way back in once a household has turned local offers off (the shelf is gone then).
        offerSettings.forEach { entry(it.label, it.tag, it.open) }
        // The card table's quiet paper sounds (plan 8.3): on by default, kept on this phone only.
        if (LaunchFeatures.cardTable) CardSoundsItem()
    }
}

/** "Card sounds", switched right here in the menu; the menu stays open to show it changed. */
@Composable
private fun CardSoundsItem() {
    val context = LocalContext.current
    var on by remember { mutableStateOf(CardSoundsSetting.isOn(context)) }
    DropdownMenuItem(
        text = { Text("Card sounds", color = PantopusColors.appText) },
        trailingIcon = { Switch(checked = on, onCheckedChange = null) },
        onClick = {
            on = !on
            CardSoundsSetting.set(context, on)
        },
        modifier =
            Modifier
                .semantics { stateDescription = if (on) "On" else "Off" }
                .testTag("mailboxRootSettings.cardSounds"),
    )
}

/** The next page is read this many items before the end of the list. */
private const val LOAD_MORE_AHEAD = 3

/** Piece-shaped placeholders while the first page is read. */
private const val SKELETON_PIECES = 3

/** Pantopus's welcome letter as the table draws it (plan Part 10): a letter, from Pantopus, to them, on slate. */
private fun welcomeOnTable(porch: MailWelcome): CardOnTable =
    CardOnTable(
        id = porch.mailId,
        design = "pantopus-welcome-letter",
        number = null,
        slug = null,
        table = null,
        caption = "",
        paper = null,
        year = Year.now().value,
        mailedOn = null,
        note = "",
        from = "Pantopus",
        to = porch.toName?.takeIf { it.isNotBlank() },
        sealed = false,
        opensIn = null,
        daysUntilOpen = null,
        letter = true,
    )

/**
 * Pantopus's sealed welcome letter on the first day ([porch]; null when there's none or the delivery moment still plays):
 * on the table with the card table (plan Part 10), else on the porch.
 */
@Composable
private fun WelcomeLetter(
    porch: MailWelcome?,
    onDone: () -> Unit,
    onOpen: (mailId: String) -> Unit,
) {
    if (porch == null) return
    if (LaunchFeatures.cardTable) {
        // Plan Part 10: the welcome letter arrives on the table, in the cream envelope with the red seal, and opens with
        // the same moves; out of its envelope it opens as the letter page. Close leaves it sealed in Me.
        CardTableDialog(
            card = remember(porch) { welcomeOnTable(porch) },
            firstOpen = true,
            onClose = onDone,
            canShare = false,
            onLetterOut = {
                onDone()
                onOpen(porch.mailId)
            },
        )
    } else {
        Dialog(
            onDismissRequest = onDone,
            properties = DialogProperties(decorFitsSystemWindows = false),
        ) {
            // Compose 1.7 measures non-default-width dialogs against the whole display, which can be taller than the
            // window on Android 15: keep the window's constraints and stretch the window itself (as MediaViewerDialog).
            val window = (LocalView.current.parent as? DialogWindowProvider)?.window
            SideEffect { window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT) }
            MailWelcomePorch(
                mailId = porch.mailId,
                address = porch.address,
                onOpen = {
                    onDone()
                    onOpen(porch.mailId)
                },
                onClose = onDone,
            )
        }
    }
}

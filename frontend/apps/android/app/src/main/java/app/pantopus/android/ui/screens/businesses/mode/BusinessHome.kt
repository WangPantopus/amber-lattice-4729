@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.mode

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.businesses.BusinessWaiting
import app.pantopus.android.ui.components.LocalHostedTop
import app.pantopus.android.ui.components.NavigationDrawerAccess
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.RecipientPicker
import app.pantopus.android.ui.screens.businesses.money.SendHubState
import app.pantopus.android.ui.screens.businesses.money.SendMoneySheet
import app.pantopus.android.ui.screens.businesses.money.SendMoneyViewModel
import app.pantopus.android.ui.screens.businesses.money.SendTab
import app.pantopus.android.ui.screens.businesses.orders.REFUND_ASKS
import app.pantopus.android.ui.screens.businesses.orders.RETURN_ASKS
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheet
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/** What Business Mode's Home opens outside itself; its money sheets open over it. */
data class BusinessHomeRoutes(
    val onOpenTab: (BusinessTab, BusinessSub?) -> Unit,
    /** The booking requests waiting for an answer. */
    val onOpenBookingRequests: () -> Unit,
    /** Posting a Moment as the business; null where the person may not. */
    val onPostMoment: (() -> Unit)?,
    val onOpenPayouts: () -> Unit,
    /** The order whose customer asks for the money back, in its queue. */
    val onOpenOrder: (orderId: String?) -> Unit = {},
    /** Tables asked for: the one there is, or the list. */
    val onOpenTables: (requestId: String?) -> Unit = {},
    /** Ask Pantopus about this business; null while the server can't keep that apart. */
    val onAsk: (() -> Unit)? = null,
)

/** How often what needs the business is read again while its Home stays open, as on the web. */
private const val NEEDS_AGAIN_MS = 2 * 60 * 1000L

/** The sheet a Home button opened. */
private enum class HomeSheet { TakePayment, InvoiceOrQuote, Invoice, Quote }

/** What is behind Home's sheets: the Money hub's own one, and picking who a quote is for. */
private class HomeSheetModels(
    val send: SendMoneyViewModel,
    val people: SendMoneyViewModel,
) {
    /** Where the button is tapped, so turning the phone keeps a link just made, the tab and what was typed. */
    fun start(sheet: HomeSheet) {
        when (sheet) {
            HomeSheet.TakePayment -> send.open(SendTab.Counter)
            HomeSheet.Invoice -> send.open(SendTab.Named)
            HomeSheet.InvoiceOrQuote -> Unit
            HomeSheet.Quote -> {
                people.open(SendTab.Named)
                people.setRecipientQuery("")
                people.searchRecipients(immediately = true)
            }
        }
    }

    /** [sheet] is open again after Android ended the app: what is behind it is new. */
    fun startAgain(sheet: HomeSheet) {
        val model = if (sheet == HomeSheet.Quote) people else send
        if (model.hub.value == SendHubState.Loading) start(sheet)
    }
}

/**
 * Business Mode's Home (nav simplification spec 3.2 tab 1): the command center first, in the same scroll as the
 * business's [dashboard]. What needs this member has a row each ([BusinessNeedsYou]), and the buttons do the thing (lead ruling
 * L23, 2026-12-21): Take payment shows the counter code beside the other ways to be paid, and Send invoice or quote
 * opens that sheet, asking which for someone who may send both.
 */
@Composable
fun BusinessHome(
    businessId: String,
    access: NavigationDrawerAccess?,
    newOrders: Int,
    waiting: BusinessWaiting,
    routes: BusinessHomeRoutes,
    dashboard: @Composable () -> Unit,
) {
    val toast = remember { ToastController() }
    val send: SendMoneyViewModel = hiltViewModel(key = "businessHomeSend")
    val people: SendMoneyViewModel = hiltViewModel(key = "businessHomeQuotePerson")
    val models = remember(send, people) { HomeSheetModels(send, people) }
    var sheet by rememberSaveable { mutableStateOf<HomeSheet?>(null) }
    val openSheet: (HomeSheet) -> Unit = {
        models.start(it)
        sheet = it
    }
    LaunchedEffect(models) { sheet?.let(models::startAgain) }
    LaunchedEffect(send) { send.sent.collect { toast.success(it) } }
    // What needs this member: read on every return, when an order came in or was answered, and while the page stays.
    val needsModel: BusinessNeedsYouViewModel = hiltViewModel(key = "businessHomeNeeds")
    val needs by needsModel.needs.collectAsStateWithLifecycle()
    key(businessId, newOrders) { CrewDayRefreshing(NEEDS_AGAIN_MS) { needsModel.read(businessId) } }
    // A role can change while a section is open. The drawer and the fresh dashboard must both allow each action.
    CompositionLocalProvider(
        LocalHostedTop provides { dashboard ->
            val current =
                access?.takeIf { it.hasAccess && dashboard.hasAccess }?.let { drawer ->
                    if (dashboard.isOwner) {
                        drawer
                    } else {
                        drawer.copy(
                            isOwner = false,
                            permissions = dashboard.permissions.filterTo(mutableSetOf(), drawer::business),
                        )
                    }
                }
            BusinessHomeTop(quick = quickActions(current, routes, openSheet), onAsk = routes.onAsk) {
                if (dashboard.hasAccess) {
                    BusinessNeedsYou(
                        businessId = businessId,
                        needs = needs,
                        counted = waitingLines(current, newOrders, waiting, routes),
                        onRetry = { needsModel.retry(businessId) },
                    )
                }
            }
        },
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            dashboard()
            ToastHost(controller = toast)
        }
    }
    sheet?.let { open ->
        HomeSheets(
            sheet = open,
            businessId = businessId,
            models = models,
            onSheet = { next -> if (next == null) sheet = null else openSheet(next) },
            // The payout account is the owner's alone.
            canOpenPayouts = access?.isOwner == true,
            onOpenPayouts = {
                sheet = null
                routes.onOpenPayouts()
            },
            toast = toast,
        )
    }
}

/** What waits in the business, only where the person may open it: new orders first, a customer is waiting for those. */
private fun waitingLines(
    access: NavigationDrawerAccess?,
    newOrders: Int,
    waiting: BusinessWaiting,
    routes: BusinessHomeRoutes,
): List<BusinessWaitingLine> {
    val shown = BusinessTab.Orders.subs(access)
    return listOfNotNull(
        BusinessWaitingLine(
            text = if (newOrders == 1) "1 new order waiting" else "$newOrders new orders waiting",
            tag = "businessHome.urgent.orders",
            urgent = true,
        ) { routes.onOpenTab(BusinessTab.Orders, BusinessSub.Orders) }
            .takeIf { newOrders > 0 && BusinessSub.Orders in shown },
        waiting.pickupLine?.let { line ->
            BusinessWaitingLine(text = line, tag = "businessHome.urgent.pickups") {
                routes.onOpenTab(BusinessTab.Orders, BusinessSub.Orders)
            }.takeIf { BusinessSub.Orders in shown && access?.business("orders.manage") == true }
        },
        waiting.refunds?.let { asks ->
            BusinessWaitingLine(text = asks.line, tag = "businessHome.urgent.refunds") { routes.onOpenOrder(asks.orderId ?: REFUND_ASKS) }
                .takeIf { BusinessSub.Orders in shown }
        },
        waiting.returns?.let { asks ->
            BusinessWaitingLine(text = asks.line, tag = "businessHome.urgent.returns") { routes.onOpenOrder(asks.orderId ?: RETURN_ASKS) }
                .takeIf { BusinessSub.Orders in shown }
        },
        waiting.tables?.let { asks ->
            BusinessWaitingLine(text = asks.line, tag = "businessHome.urgent.tables") { routes.onOpenTables(asks.requestId) }
        },
        waiting.crewDays?.let { asks ->
            BusinessWaitingLine(text = asks.line, tag = "businessHome.urgent.crewDays") {
                routes.onOpenTab(BusinessTab.Orders, BusinessSub.CrewDays)
            }.takeIf { BusinessSub.CrewDays in shown }
        },
        BusinessWaitingLine(
            text = if (waiting.bookings == 1) "1 booking request" else "${waiting.bookings} booking requests",
            tag = "businessHome.urgent.bookings",
            onOpen = routes.onOpenBookingRequests,
        ).takeIf { waiting.bookings > 0 && BusinessSub.Bookings in shown },
        BusinessWaitingLine(
            text = if (waiting.quotes == 1) "1 quote asked" else "${waiting.quotes} quotes asked",
            tag = "businessHome.urgent.quotes",
        ) { routes.onOpenTab(BusinessTab.Orders, BusinessSub.Quotes) }
            .takeIf { waiting.quotes > 0 && BusinessSub.Quotes in shown },
    )
}

/** The four quick actions, each only where the person may do it (the Money ones: Customer inbox and Quotes without it). */
private fun quickActions(
    access: NavigationDrawerAccess?,
    routes: BusinessHomeRoutes,
    onSheet: (HomeSheet) -> Unit,
): List<BusinessQuickAction> {
    val orders = BusinessTab.Orders.subs(access)
    val money = BusinessTab.Money.subs(access)
    val setsStock = access?.business("catalog.edit") == true || access?.business("orders.manage") == true
    // Someone who only sees the money has just the counter code to show, and that only while pay links are on.
    val takesPayment = BusinessSub.Money in money && (access?.business("finance.manage") == true || access?.payLinksOn == true)
    val inbox =
        BusinessQuickAction(PantopusIcon.MessageCircle, "Customer inbox", "Answer customers", "businessHome.quick.inbox") {
            routes.onOpenTab(BusinessTab.Orders, BusinessSub.Inbox)
        }.takeIf { BusinessSub.Inbox in orders }
    val pay =
        BusinessQuickAction(PantopusIcon.QrCode, "Take payment", "Counter QR or pay link", "businessHome.quick.pay") {
            // The Money hub's own sheet; with nothing to do there, or while the hub is off, the tab as before.
            if (takesPayment) onSheet(HomeSheet.TakePayment) else routes.onOpenTab(BusinessTab.Money, null)
        }.takeIf { money.isNotEmpty() }
    val soldOut =
        BusinessQuickAction(PantopusIcon.Zap, "Mark sold out", "One-tap stock update", "businessHome.quick.soldOut") {
            routes.onOpenTab(BusinessTab.Catalog, BusinessSub.Items)
        }.takeIf { setsStock && BusinessSub.Items in BusinessTab.Catalog.subs(access) }
    val moment =
        routes.onPostMoment?.let {
            BusinessQuickAction(PantopusIcon.Camera, "Post a Moment", "Link an item to buy", "businessHome.quick.moment", it)
        }
    return listOfNotNull(pay ?: inbox, soldOut, billAction(access, orders, money, routes, onSheet), moment)
}

/** "Send invoice or quote", or, for someone who only answers quotes, "Quotes". */
private fun billAction(
    access: NavigationDrawerAccess?,
    orders: List<BusinessSub>,
    money: List<BusinessSub>,
    routes: BusinessHomeRoutes,
    onSheet: (HomeSheet) -> Unit,
): BusinessQuickAction? {
    val mayInvoice = access?.business("finance.manage") == true
    val mayQuote = access?.business("quotes.manage") == true && BusinessSub.Quotes in orders

    fun send(onClick: () -> Unit) =
        BusinessQuickAction(PantopusIcon.ReceiptText, "Send invoice or quote", "Bill a customer", "businessHome.quick.bill", onClick)
    return when {
        // The Money hub is off: its tab holds the invoices, with their own way to send one.
        money.isNotEmpty() && BusinessSub.Money !in money -> send { routes.onOpenTab(BusinessTab.Money, BusinessSub.Invoices) }
        mayInvoice && money.isNotEmpty() -> send { onSheet(if (mayQuote) HomeSheet.InvoiceOrQuote else HomeSheet.Invoice) }
        BusinessSub.Quotes in orders ->
            BusinessQuickAction(PantopusIcon.FileText, "Quotes", "Answer quote requests", "businessHome.quick.quotes") {
                routes.onOpenTab(BusinessTab.Orders, BusinessSub.Quotes)
            }
        else -> null
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HomeSheets(
    sheet: HomeSheet,
    businessId: String,
    models: HomeSheetModels,
    onSheet: (HomeSheet?) -> Unit,
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
    toast: ToastController,
) {
    val close = { onSheet(null) }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        when (sheet) {
            // The Money hub's own send sheet: the counter code, a pay link or a named invoice.
            HomeSheet.TakePayment, HomeSheet.Invoice ->
                SendMoneySheet(
                    viewModel = models.send,
                    canOpenPayouts = canOpenPayouts,
                    onOpenPayouts = onOpenPayouts,
                    onDismiss = close,
                    onCopied = { toast.info("Link copied.") },
                )
            HomeSheet.InvoiceOrQuote ->
                InvoiceOrQuote(onInvoice = { onSheet(HomeSheet.Invoice) }, onQuote = { onSheet(HomeSheet.Quote) })
            HomeSheet.Quote ->
                QuoteForSomeone(businessId, models.people, canOpenPayouts, onOpenPayouts) {
                    close()
                    toast.success("Quote sent.")
                }
        }
    }
}

@Composable
private fun InvoiceOrQuote(
    onInvoice: () -> Unit,
    onQuote: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(bottom = Spacing.s5)
                .testTag("businessHome.invoiceOrQuote"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        SheetTitle("Send an invoice or a quote")
        BusinessLinkRow("Send an invoice", "They pay it by card", "businessHome.sendInvoice", onInvoice)
        BusinessLinkRow("Send a quote", "A price they can accept before you start", "businessHome.sendQuote", onQuote)
    }
}

/** A quote goes to someone the business knows: they are picked first, then the quote's own sheet opens for them. */
@Composable
private fun QuoteForSomeone(
    businessId: String,
    people: SendMoneyViewModel,
    canOpenPayouts: Boolean,
    onOpenPayouts: () -> Unit,
    onSent: () -> Unit,
) {
    val hub by people.hub.collectAsStateWithLifecycle()
    // Their id and name, saved: the phone turned, the quote is still for them.
    var person by rememberSaveable { mutableStateOf<Pair<String, String>?>(null) }
    val chosen = person
    if (chosen == null) {
        QuotePerson(people, onPick = { id, name -> person = id to name })
        return
    }
    val quote: QuoteSheetViewModel = hiltViewModel(key = "businessHomeQuote")
    LaunchedEffect(chosen) { quote.open(businessId, chosen.first, chosen.second, change = null) }
    QuoteSheet(
        viewModel = quote,
        // Sales tax where the invoice sheet offers it.
        taxOffered = (hub as? SendHubState.Ready)?.hub?.switches?.invoiceTips == true,
        canOpenPayouts = canOpenPayouts,
        onOpenPayouts = onOpenPayouts,
        onSent = onSent,
    )
}

@Composable
private fun QuotePerson(
    people: SendMoneyViewModel,
    onPick: (id: String, name: String) -> Unit,
) {
    val query by people.recipientQuery.collectAsStateWithLifecycle()
    val options by people.recipientOptions.collectAsStateWithLifecycle()
    val searching by people.isSearchingRecipients.collectAsStateWithLifecycle()
    val error by people.recipientSearchError.collectAsStateWithLifecycle()
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .navigationBarsPadding()
                .padding(horizontal = Spacing.s4)
                .padding(bottom = Spacing.s5)
                .testTag("businessHome.quotePerson"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        SheetTitle("Who is the quote for?", Modifier)
        RecipientPicker(
            recipient = null,
            query = query,
            options = options,
            isSearching = searching,
            error = error,
            onRetry = { people.searchRecipients(immediately = true) },
            onQueryChange = people::setRecipientQuery,
            onSelect = { onPick(it.id, it.name) },
            onClear = {},
            noOne =
                "No one found. You can send a quote to your customers, people you’ve invoiced, booked or worked for, " +
                    "people who messaged your business, and your connections.",
        )
    }
}

@Composable
private fun SheetTitle(
    text: String,
    modifier: Modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
) {
    Text(
        text = text,
        color = PantopusColors.appText,
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
        modifier = modifier.semantics { heading() },
    )
}

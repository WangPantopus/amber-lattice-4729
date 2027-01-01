package app.pantopus.android.ui.screens.businesses

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalUriHandler
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.ui.components.InviteLinks
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A business's action chip, on its Pulse reply or its Moment (Wave B). */
data class BusinessActionLink(
    /** The server's type: `message_quote`, `message`, `business_page`, `catalog_item`, `plan`, `pay_link`, … */
    val type: String,
    /** What it points at: the plan or the item. */
    val id: String?,
    val businessId: String,
    val businessName: String,
    /** The server's web path for it; only a pay link, which has no screen in the app, opens by it. */
    val href: String? = null,
    /** Wave F: where the chip was tapped (`business_moment`, `pulse_reply`, `business_map`), the chat's way in. */
    val source: String? = null,
    /** Words for an empty message box, unsent: what the chat is about ("About order P-105: "). */
    val firstWords: String? = null,
)

/** Where a business's action chips lead, given by the host's navigation: each opens over the post or the Moment. */
data class BusinessActionRoutes(
    val openBusiness: (businessId: String) -> Unit = {},
    val openPlan: (planId: String) -> Unit = {},
    val openChat: (BusinessChat) -> Unit = {},
    /** Opens a payment page's address in the app; false when the host can't, and the browser does. */
    val openPayment: (url: String) -> Boolean = { false },
    /** Wave D: a business's page on one thing it sells (an `order_item` chip). */
    val openItem: (businessId: String, itemId: String) -> Unit = { _, _ -> },
    /** Wave D: a pickup order's pass, once it is placed. */
    val openOrder: (orderId: String) -> Unit = {},
    /** Wave D: where the person verifies their home, for pay at pickup. */
    val verifyHome: () -> Unit = {},
)

/** The chat with a business that its "Message" chip opened. */
data class BusinessChat(
    val roomId: String,
    val name: String,
    val firstWords: String? = null,
) {
    val initials: String
        get() = name.split(" ").mapNotNull { it.firstOrNull()?.toString() }.take(2).joinToString("").uppercase().ifEmpty { "?" }
}

/** Starts the chat a "Message" chip asks for, as the business page's Contact does. */
@HiltViewModel
class BusinessActionViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
    ) : ViewModel() {
        private val _chats = MutableSharedFlow<BusinessChat>(extraBufferCapacity = 1)
        val chats: SharedFlow<BusinessChat> = _chats.asSharedFlow()

        private val _problems = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val problems: SharedFlow<String> = _problems.asSharedFlow()

        private var starting = false

        fun message(link: BusinessActionLink) {
            if (starting) return
            starting = true
            viewModelScope.launch {
                val result =
                    businesses.startInquiry(
                        link.businessId,
                        "Inquiry for ${link.businessName}",
                        source = link.source,
                        // An "Ask for a quote" chip is a quote request in the business's Insights (Wave F).
                        asksForQuote = link.type == "message_quote",
                    )
                when (result) {
                    is NetworkResult.Success -> _chats.emit(BusinessChat(result.data.roomId, link.businessName, link.firstWords))
                    is NetworkResult.Failure -> _problems.emit(result.error.displayMessage("Couldn't open the chat. Try again."))
                }
                starting = false
            }
        }
    }

/**
 * Opens a business's action chip: the chat with it, its plan, its pay link's page, or (for the rest, an item and a
 * booking among them) its page. [onProblem] says why a chat couldn't start.
 */
@Composable
fun rememberBusinessActionOpener(
    routes: BusinessActionRoutes,
    onProblem: (String) -> Unit,
    viewModel: BusinessActionViewModel = hiltViewModel(),
): (BusinessActionLink) -> Unit {
    val to by rememberUpdatedState(routes)
    val problem by rememberUpdatedState(onProblem)
    val web = LocalUriHandler.current
    LaunchedEffect(viewModel) { viewModel.chats.collect { to.openChat(it) } }
    LaunchedEffect(viewModel) { viewModel.problems.collect { problem(it) } }
    return remember(viewModel, web) {
        { link ->
            val planId = link.id?.takeIf { link.type == "plan" && it.isNotBlank() && DeepLinkRouter.plansEnabled() }
            val payPath = link.href?.takeIf { link.type == "pay_link" && it.startsWith("/") }
            val ownScreen = link.href?.takeIf { link.type in OWN_SCREEN_TYPES && it.startsWith("/") && opensInApp(it) }
            when {
                link.type == "message" || link.type == "message_quote" -> viewModel.message(link)
                planId != null -> to.openPlan(planId)
                payPath != null -> {
                    val url = InviteLinks.publicPageUrl(payPath)
                    if (!to.openPayment(url)) runCatching { web.openUri(url) }
                }
                ownScreen != null -> DeepLinkRouter.handle(ownScreen)
                link.type == "order_item" && link.id != null -> to.openItem(link.businessId, link.id)
                else -> to.openBusiness(link.businessId)
            }
        }
    }
}

/** Actions whose address is a screen of its own: a service's times, and where a person's coupons are. */
private val OWN_SCREEN_TYPES = setOf("booking", "coupon")

private fun opensInApp(path: String): Boolean =
    !DeepLinkRouter.opensOnWeb(DeepLinkRouter.resolve(Uri.parse(InviteLinks.publicPageUrl(path))))

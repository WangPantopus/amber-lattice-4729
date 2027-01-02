@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.activity

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessActivityEntryDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

/** Nav-arg key of the activity log: the business. */
private const val ACTIVITY_BUSINESS_ID_KEY = "businessId"

/** Who on the team did what, newest first, by day. For those who manage the team. */
@HiltViewModel
class BusinessActivityLogViewModel
    @Inject
    constructor(
        private val team: BusinessTeamRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle[ACTIVITY_BUSINESS_ID_KEY] ?: ""

        private val _state = MutableStateFlow<ListOfRowsUiState>(ListOfRowsUiState.Loading)
        val state: StateFlow<ListOfRowsUiState> = _state.asStateFlow()

        private var entries: List<BusinessActivityEntryDto> = emptyList()
        private var hasMore = true
        private var job: Job? = null

        fun load() {
            job?.cancel()
            entries = emptyList()
            hasMore = true
            _state.value = ListOfRowsUiState.Loading
            more()
        }

        fun more() {
            if (job?.isActive == true || !hasMore) return
            job =
                viewModelScope.launch {
                    when (val result = team.activity(businessId, PAGE, entries.size)) {
                        is NetworkResult.Success -> {
                            hasMore = result.data.entries.size >= PAGE
                            // Something done meanwhile moves the pages: no line is listed twice.
                            entries = (entries + result.data.entries).distinctBy { it.id }
                            show(moreError = null)
                        }
                        is NetworkResult.Failure ->
                            if (entries.isEmpty()) {
                                _state.value =
                                    ListOfRowsUiState.Error(
                                        if (result.error is NetworkError.Forbidden) {
                                            "Only people who manage the team can see this."
                                        } else {
                                            "Couldn't load the activity log. Pull to retry."
                                        },
                                    )
                            } else {
                                show(moreError = "Couldn't load more.")
                            }
                    }
                }
        }

        private fun show(moreError: String?) {
            _state.value =
                if (entries.isEmpty()) {
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.History,
                        headline = "Nothing yet",
                        subcopy = "What your team changes shows up here.",
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                    )
                } else {
                    ListOfRowsUiState.Loaded(
                        sections =
                            entries.groupBy { dayOf(it) }.map { (day, rows) ->
                                RowSection(id = day, header = day, rows = rows.map(::row))
                            },
                        hasMore = hasMore && moreError == null,
                        loadMoreError = moreError,
                        onRetryLoadMore = ::more,
                    )
                }
        }

        private fun row(entry: BusinessActivityEntryDto): RowModel {
            val who =
                entry.actorSeat?.displayName?.takeIf { it.isNotBlank() }
                    ?: entry.actor?.name?.takeIf { it.isNotBlank() }
                    ?: if (entry.actor == null) "Pantopus or a former member" else "Someone on your team"
            return RowModel(
                id = entry.id,
                title = BusinessActivityWords.of(entry.action, entry.metadata.orEmpty()),
                subtitle = listOfNotNull(who, at(entry)?.format(TIME)).joinToString(" · "),
                template = RowTemplate.FileChevron,
                leading =
                    RowLeading.TypeIcon(
                        icon = BusinessActivityWords.icon(entry.action),
                        background = PantopusColors.businessBg,
                        foreground = PantopusColors.business,
                    ),
            )
        }

        private fun at(entry: BusinessActivityEntryDto) =
            runCatching { OffsetDateTime.parse(entry.createdAt).atZoneSameInstant(ZoneId.systemDefault()) }.getOrNull()

        private fun dayOf(entry: BusinessActivityEntryDto): String {
            val day = at(entry)?.toLocalDate() ?: return "Earlier"
            val today = LocalDate.now()
            return when (day) {
                today -> "Today"
                today.minusDays(1) -> "Yesterday"
                else -> day.format(if (day.year == today.year) DAY else DAY_YEAR)
            }
        }

        private companion object {
            const val PAGE = 50
            val TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
            val DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
            val DAY_YEAR: DateTimeFormatter = DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)
        }
    }

/**
 * Each logged action in plain words, the same on iPhone, Android and the web (`ActivityTab.tsx`). One this app has no words
 * for yet says where it happened, never its code.
 */
internal object BusinessActivityWords {
    private val WORDS =
        mapOf(
            "create_business" to "Set up the business",
            "delete_business" to "Deleted the business",
            "update_profile" to "Updated the profile",
            "publish" to "Published the page",
            "unpublish" to "Took the page down",
            "create_location" to "Added a location",
            "update_location" to "Changed a location",
            "delete_location" to "Removed a location",
            "create_mailing_address" to "Saved the mailing address",
            "set_hours" to "Changed the weekly hours",
            "assistant.paused" to "Paused Pantopus’s help",
            "assistant.resumed" to "Resumed Pantopus’s help",
            "create_special_hours" to "Added holiday hours",
            "update_special_hours" to "Changed holiday hours",
            "delete_special_hours" to "Removed holiday hours",
            "create_catalog_item" to "Added an item",
            "update_catalog_item" to "Changed an item",
            "delete_catalog_item" to "Archived an item",
            "reorder_catalog" to "Reordered the items",
            "bulk_update_catalog" to "Changed several items",
            "catalog_booking_request" to "Asked to book a service",
            "catalog.booking_on" to "Turned on online booking for a service",
            "catalog.booking_off" to "Turned off online booking for a service",
            "catalog.import_published" to "Published an imported catalog",
            "catalog.sold_out" to "Marked an item sold out",
            "catalog.back_in_stock" to "Put an item back in stock",
            "catalog.batch_offered" to "Offered a batch",
            "catalog.batch_changed" to "Changed a batch",
            "catalog.batch_taken_back" to "Stopped orders for a batch",
            "catalog.batch_ended" to "Sold an item without a batch again",
            "commerce.settings_update" to "Changed the order settings",
            "orders.accept" to "Accepted an order",
            "orders.completed" to "Handed over an order",
            "orders.no_show" to "Marked an order not picked up",
            "orders.decline" to "Declined an order",
            "orders.cancel" to "Cancelled an order",
            "pos.connect" to "Connected a POS",
            "pos.update" to "Changed a connected POS",
            "pos.disconnect" to "Disconnected a POS",
            "loyalty.save" to "Changed the punch card",
            "create_page" to "Added a page",
            "publish_page" to "Published a page",
            "restore_revision" to "Brought back an older version of a page",
            "delete_page" to "Deleted a page",
            "invite_member" to "Invited someone to the team",
            "create_invite" to "Invited someone to the team",
            "renew_invite" to "Sent a team invite again",
            "accept_invite" to "Joined the team",
            "decline_invite" to "Declined a team invite",
            "update_seat" to "Changed someone's place on the team",
            "remove_member" to "Removed someone from the team",
            "remove_seat" to "Removed someone from the team",
            "self_leave" to "Left the team",
            "change_role" to "Changed someone's role",
            "apply_role_preset" to "Changed someone's role",
            "toggle_permission" to "Changed someone's permissions",
            "transfer_ownership" to "Transferred ownership",
            "finance.invoice_send" to "Sent an invoice",
            "finance.invoice_void" to "Cancelled an invoice",
            "finance.pay_link_create" to "Made a payment link",
            "finance.refund" to "Refunded a customer",
            "finance.counter_qr_tips" to "Changed tips at the counter",
            "quotes.send" to "Sent a quote",
            "quotes.revise" to "Changed a quote",
            "quotes.withdraw" to "Withdrew a quote",
            "quotes.bill" to "Sent a quote's final bill",
            "quotes.book_visit" to "Booked a quote's visit",
            "quotes.unschedule" to "Took a quote's visit off the calendar",
            "quotes.deadline_cancel" to "Closed an unscheduled quote and refunded its deposit",
            "customers.meta_update" to "Updated a customer's note or tags",
            "review.responded" to "Replied to a review",
            "review.response_edited" to "Changed a reply to a review",
            "review.response_removed" to "Removed a reply to a review",
            "pulse.reply" to "Replied on Pulse",
            "pulse.reply_deleted" to "Deleted a reply on Pulse",
            "moments.post" to "Shared a Business Moment",
            "moments.reply" to "Replied to a Moment",
            "moments.deleted" to "Deleted a Business Moment",
            "plans.post" to "Posted a plan",
            "plans.edit" to "Changed a plan",
            "plans.cancel" to "Cancelled a plan",
            "plans.accept" to "Accepted someone into a plan",
            "plans.decline" to "Declined someone for a plan",
            "plans.remove" to "Removed someone from a plan",
            "coupons.redeem" to "Redeemed a coupon",
            "mail_campaign.create" to "Started a mail campaign",
            "mail_campaign.update" to "Changed a mail campaign",
            "mail_campaign.funded" to "Paid for a mail campaign",
            "mail_campaign.fund_started" to "Started paying for a mail campaign",
            "mail_campaign.pause" to "Paused a mail campaign",
            "mail_campaign.resume" to "Resumed a mail campaign",
            "mail_campaign.end" to "Ended a mail campaign",
            "mail_campaign.send_note" to "Sent a note to customers",
            "stripe_connect" to "Set up payouts",
            "entity_fee_set" to "Pantopus fee set for this kind of business",
            "set_fee_override" to "Pantopus fee changed",
            "update_private" to "Updated the legal details",
            "upload_verification_evidence" to "Sent verification documents",
            "review_verification" to "Reviewed the verification documents",
            "admin_review_verification" to "Reviewed the verification documents",
            "self_attest" to "Confirmed the business's details",
            "business_claim.proved" to "Proved the business is theirs",
            "business_claim.kyb_mismatch" to "Flagged a payout account in another name",
            "business_file.confirm" to "Confirmed a line in the business file",
            "business_file.fix" to "Corrected a line in the business file",
            "business_file.hide" to "Hid a line in the business file",
            "business_file.unhide" to "Showed a line in the business file again",
            "business_file.respond" to "Answered a line in the business file",
            "business_file.unrespond" to "Removed an answer in the business file",
            "claim_founding_offer" to "Claimed the founding offer",
            "assistant.visit_moved" to "Approved a new time for a visit",
        )

    /** Where an action without words of its own happened, by what its code contains; the first that fits. */
    private val AREAS =
        listOf(
            "Orders" to listOf("orders", "commerce"),
            "Quotes" to listOf("quote"),
            "Money" to listOf("finance", "stripe", "fee", "invoice"),
            "Loyalty & Offers" to listOf("mail_campaign", "coupon", "loyalty"),
            "the legal details" to listOf("business_file", "business_claim", "verification", "legal"),
            "Reviews" to listOf("review"),
            "Customers" to listOf("customers"),
            "the business's posts" to listOf("moments", "pulse", "plans"),
            "the team" to listOf("member", "invite", "role", "permission", "seat", "ownership"),
            "Locations & hours" to listOf("location", "hours", "address"),
            "the catalog" to listOf("catalog", "pos."),
            "the public page" to listOf("page", "profile", "publish"),
        )

    /** What it was done to, in the log's own words ("Main shop", "P-101"), when it says. */
    private val NAMES = listOf("label", "name", "title", "display_name", "order_number", "item_name")

    fun of(
        action: String,
        metadata: Map<String, Any?>,
    ): String {
        val area = AREAS.firstOrNull { (_, marks) -> marks.any { it in action } }?.first ?: "the business"
        val words = WORDS[action] ?: "Changed something in $area"
        val detail = NAMES.firstNotNullOfOrNull { (metadata[it] as? String)?.takeIf(String::isNotBlank) }
        return if (detail == null) words else "$words: $detail"
    }

    fun icon(action: String): PantopusIcon =
        when {
            action.startsWith("finance") || action.startsWith("quotes") || action == "stripe_connect" -> PantopusIcon.ReceiptText
            action.startsWith("mail_campaign") || action.startsWith("coupons") -> PantopusIcon.Mail
            action.contains("location") -> PantopusIcon.MapPin
            action.contains("hours") -> PantopusIcon.Clock
            action.contains("catalog") -> PantopusIcon.Tag
            listOf("member", "invite", "role", "permission", "leave", "ownership").any { it in action } -> PantopusIcon.Users
            action.startsWith("review") -> PantopusIcon.Star
            else -> PantopusIcon.Pencil
        }
}

/** The activity log, behind the side menu's row of the same name. */
@Composable
fun BusinessActivityLogScreen(
    onBack: () -> Unit,
    viewModel: BusinessActivityLogViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { if (state == ListOfRowsUiState.Loading) viewModel.load() }
    Box(modifier = Modifier.fillMaxSize().testTag("businessActivity")) {
        ListOfRowsScreen(
            title = "Activity log",
            state = state,
            onRefresh = viewModel::load,
            onEndReached = viewModel::more,
            onBack = onBack,
        )
    }
}

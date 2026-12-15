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

/** Each logged action in plain words. One this app doesn't know yet reads as its own name, without the underscores. */
internal object BusinessActivityWords {
    private val WORDS =
        mapOf(
            "create_business" to "Set up the business",
            "update_profile" to "Updated the profile",
            "publish" to "Published the page",
            "unpublish" to "Took the page down",
            "create_location" to "Added a location",
            "update_location" to "Changed a location",
            "delete_location" to "Removed a location",
            "set_hours" to "Changed the weekly hours",
            "create_special_hours" to "Added holiday hours",
            "update_special_hours" to "Changed holiday hours",
            "delete_special_hours" to "Removed holiday hours",
            "create_catalog_item" to "Added a service",
            "update_catalog_item" to "Changed a service",
            "delete_catalog_item" to "Archived a service",
            "reorder_catalog" to "Reordered the services",
            "catalog.booking_on" to "Turned on online booking for a service",
            "catalog.booking_off" to "Turned off online booking for a service",
            "create_page" to "Added a page",
            "publish_page" to "Published a page",
            "delete_page" to "Deleted a page",
            "invite_member" to "Invited someone to the team",
            "create_invite" to "Invited someone to the team",
            "accept_invite" to "Joined the team",
            "remove_member" to "Removed someone from the team",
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
            "customers.meta_update" to "Updated a customer's note or tags",
            "review.responded" to "Replied to a review",
            "pulse.reply" to "Replied on Pulse",
            "moments.post" to "Shared a Business Moment",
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
            "update_private" to "Updated the legal details",
            "upload_verification_evidence" to "Sent verification documents",
            "self_attest" to "Confirmed the business's details",
            "claim_founding_offer" to "Claimed the founding offer",
        )

    fun of(
        action: String,
        metadata: Map<String, Any?>,
    ): String {
        val words = WORDS[action] ?: action.replace('_', ' ').replace('.', ' ').replaceFirstChar { it.uppercase() }
        val names = listOf("label", "name", "title", "display_name")
        val detail = names.firstNotNullOfOrNull { (metadata[it] as? String)?.takeIf(String::isNotBlank) }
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

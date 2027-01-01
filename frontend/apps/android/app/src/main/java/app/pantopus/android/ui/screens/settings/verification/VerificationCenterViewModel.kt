@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.settings.verification

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.account.AccountRepository
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.identity.IdentityCenterRepository
import app.pantopus.android.data.phone.AccountPhone
import app.pantopus.android.data.phone.PhoneVerificationRepository
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListGroup
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListRow
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListUiState
import app.pantopus.android.ui.screens.shared.grouped_list.RowControl
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * P8 / T6.2c — Settings → Verification.
 *
 * Read-only status grid for Email · Phone · Home address · Photo ID.
 * Reads `user.verified` via `GET /api/identity-center`. Email row
 * offers a Resend CTA (`POST /api/users/resend-verification`).
 *
 * The Phone group shows once the server can verify a number: its row opens the two-step check ([PhoneVerifySheet]).
 * The home row stays hidden until its flow ships (WS5.2).
 */
@HiltViewModel
class VerificationCenterViewModel
    @Inject
    constructor(
        private val identity: IdentityCenterRepository,
        private val account: AccountRepository,
        private val auth: AuthRepository,
        private val phones: PhoneVerificationRepository? = null,
    ) : ViewModel() {
        val title: String = "Verification"
        val footerCaption: String =
            "People with a verified home can find you in search and reach you with confidence."

        private val _state = MutableStateFlow<GroupedListUiState>(GroupedListUiState.Loading)
        val state: StateFlow<GroupedListUiState> = _state.asStateFlow()

        private var emailVerified: Boolean = false
        private var emailAddress: String? = null
        private var phone: AccountPhone? = null
        private var isSendingVerification: Boolean = false
        private var resendStatus: ResendStatus = ResendStatus.Idle

        sealed interface ResendStatus {
            data object Idle : ResendStatus

            data object Sending : ResendStatus

            data object Sent : ResendStatus

            data class Failed(val message: String) : ResendStatus
        }

        fun load() {
            _state.value = GroupedListUiState.Loading
            val authState = auth.state.value
            if (authState is AuthRepository.State.SignedIn) {
                emailAddress = authState.user.email
            }
            viewModelScope.launch {
                val number = async { phones?.account() }
                val verified =
                    when (val result = identity.overview()) {
                        is NetworkResult.Success -> result.data.privateAccount?.verified
                        is NetworkResult.Failure -> null
                    }
                phone = number.await()
                if (verified == null) {
                    _state.value = GroupedListUiState.Error("Couldn't load verification status. Please try again.")
                    return@launch
                }
                emailVerified = verified
                rebuild()
            }
        }

        /** The sheet verified a number: its row says so, with the number the server now has. */
        fun phoneVerified() {
            viewModelScope.launch {
                phone = phones?.account() ?: phone
                rebuild()
            }
        }

        /** The account's number, proven or not, and the way to prove it while the server can send codes. */
        private fun phoneGroup(): GroupedListGroup? {
            val number = phone ?: return null
            val status =
                GroupedListRow(
                    id = "phone.status",
                    label = "Phone",
                    subtext = number.masked ?: "No number yet",
                    control =
                        if (number.verified) {
                            RowControl.ChipStatus("Verified", RowControl.ChipTone.Success, includesChevron = false)
                        } else {
                            RowControl.ChipStatus("Unverified", RowControl.ChipTone.Warning, includesChevron = false)
                        },
                )
            val verify =
                GroupedListRow(
                    id = PHONE_VERIFY_ROW,
                    label = if (number.verified) "Verify a different number" else "Verify your phone",
                    subtext = if (number.verified) null else "About 30 seconds, by text or call",
                    control = RowControl.Chevron,
                )
            return GroupedListGroup(
                id = "phone",
                overline = "Phone",
                helper = "With a verified phone you can pay at pickup when you order from a local business.",
                rows = listOfNotNull(status, verify.takeIf { number.canVerify }),
            )
        }

        fun onRow(rowId: String) {
            if (rowId != "email.resend" || emailVerified || _state.value !is GroupedListUiState.Loaded) return
            val email = emailAddress ?: return
            if (isSendingVerification) return
            isSendingVerification = true
            resendStatus = ResendStatus.Sending
            rebuild()
            viewModelScope.launch {
                when (account.resendVerification(email)) {
                    is NetworkResult.Success -> resendStatus = ResendStatus.Sent
                    is NetworkResult.Failure ->
                        resendStatus = ResendStatus.Failed("Couldn't send the verification email.")
                }
                isSendingVerification = false
                rebuild()
            }
        }

        private fun rebuild() {
            val emailControl =
                if (emailVerified) {
                    RowControl.ChipStatus("Verified", RowControl.ChipTone.Success, includesChevron = false)
                } else {
                    RowControl.ChipStatus("Unverified", RowControl.ChipTone.Warning, includesChevron = false)
                }
            val emailRow =
                GroupedListRow(
                    id = "email.status",
                    label = "Email",
                    subtext = emailAddress,
                    control = emailControl,
                )
            val resendLabel =
                when (resendStatus) {
                    is ResendStatus.Idle -> "Resend verification email"
                    is ResendStatus.Sending -> "Sending…"
                    is ResendStatus.Sent -> "Requested — check your inbox"
                    is ResendStatus.Failed -> "Try again"
                }
            val resendSubtext = (resendStatus as? ResendStatus.Failed)?.message
            val emailGroup =
                if (emailVerified) {
                    GroupedListGroup(id = "email", overline = "Email", rows = listOf(emailRow))
                } else {
                    val resendRow =
                        GroupedListRow(
                            id = "email.resend",
                            label = resendLabel,
                            subtext = resendSubtext,
                            control = RowControl.Chevron,
                        )
                    GroupedListGroup(
                        id = "email",
                        overline = "Email",
                        helper = "Verify your email to unlock posting and trust signals.",
                        rows = listOf(emailRow, resendRow),
                    )
                }
            val idGroup =
                GroupedListGroup(
                    id = "photoid",
                    overline = "Photo ID",
                    rows =
                        listOf(
                            GroupedListRow(
                                id = "photoid.status",
                                label = "Government-issued ID",
                                subtext = "Open My Homes to continue identity verification for your ownership claim.",
                                control = RowControl.Chevron,
                            ),
                        ),
                )
            _state.value =
                GroupedListUiState.Loaded(
                    groups = listOfNotNull(emailGroup, phoneGroup(), idGroup),
                )
        }

        companion object {
            /** The row that opens the phone check. */
            const val PHONE_VERIFY_ROW = "phone.verify"
        }
    }

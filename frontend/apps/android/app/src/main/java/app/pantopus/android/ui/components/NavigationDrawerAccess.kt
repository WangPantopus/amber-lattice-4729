package app.pantopus.android.ui.components

import app.pantopus.android.data.api.models.businesses.BusinessAccessDto
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.homes.HomeAccessDto
import app.pantopus.android.data.api.models.homes.holdsHomePermission
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessClaimRepository
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.BusinessSwitch
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.homes.HomeAdminRepository
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.rewards.Offered
import app.pantopus.android.data.rewards.RewardsRepository
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import javax.inject.Inject
import javax.inject.Singleton

/**
 * What the person may open in the Home or Business the side menu is on, read each time the menu opens, so its rows
 * follow the web sidebar's rules (`HomeSidebarNavigation`: a verified member's permissions; the business workspace
 * tabs: role, permission, Money and `business_file`). Mirrors iOS `NavigationDrawerAccess`.
 */
data class NavigationDrawerAccess(
    /** The read granted access to the Home or Business. */
    val hasAccess: Boolean = false,
    val isOwner: Boolean = false,
    val permissions: Set<String> = emptySet(),
    /** Home: the membership is verified (the web offers a Home's sections only then). */
    val isVerified: Boolean = false,
    /** Business: the Money hub is on for this member (the web's `moneyHubOn`). */
    val moneyHubOn: Boolean = false,
    /** Business: pay links are on, and with them the counter code anyone who sees the money may show. */
    val payLinksOn: Boolean = false,
    /** Business: the `business_file` server switch is on for the person. */
    val businessFileOn: Boolean = false,
    /** Business: its team can send mail campaigns and redeem their coupons (`business_mail_campaigns`). */
    val mailOffersOn: Boolean = false,
    /** Business: its Insights and the list of people it knows are on (the dashboard's own `insights_v2`). */
    val insightsOn: Boolean = false,
    /** Business: the server runs pickup orders (Wave D); an older one's dashboard says nothing about them. */
    val takesOrders: Boolean = false,
    /** Business: the server has punch cards, and this person may see the business's (Wave 1). */
    val punchCardOn: Boolean = false,
    /** Business: it takes orders now or has paused them; null while it takes none, or when that read failed. */
    val ordersNow: BusinessOrdersNow? = null,
    /** Business: its page is live, as the dashboard says; null when that read failed. */
    val isPublished: Boolean? = null,
) {
    /** A Home section the web sidebar shows: a verified member who may see the Home (`home.view`) and holds [permission]. */
    fun home(permission: String): Boolean =
        hasAccess && isVerified && "home.view" in permissions && holdsHomePermission(permission, permissions)

    /** A business permission as the web reads it: the owner holds every one. */
    fun business(permission: String): Boolean = hasAccess && (isOwner || permission in permissions)

    companion object {
        /** Nothing may be opened: the server refused the read. */
        val Refused = NavigationDrawerAccess()

        fun of(home: HomeAccessDto): NavigationDrawerAccess =
            NavigationDrawerAccess(
                hasAccess = home.hasAccess,
                isOwner = home.isOwner,
                permissions = home.permissions.toSet(),
                isVerified = home.verificationStatus == "verified",
            )
    }
}

/** Reads [NavigationDrawerAccess] for the side menu's Home or Business. */
@Singleton
class NavigationDrawerAccessReader
    @Inject
    constructor(
        private val homeAdmin: HomeAdminRepository,
        private val businessTeam: BusinessTeamRepository,
        private val businessMoney: BusinessMoneyRepository,
        private val businessClaim: BusinessClaimRepository,
        private val mailOffers: MailOffersRepository,
        private val businesses: BusinessesRepository,
        private val rewards: RewardsRepository,
    ) {
        /**
         * The person's access in [context]'s Home or Business; null for Personal, or when the read failed for a reason
         * other than a refusal (keep what the menu showed).
         */
        suspend fun read(context: NavigationDrawerContext): NavigationDrawerAccess? =
            when (context) {
                is NavigationDrawerContext.Personal -> null
                is NavigationDrawerContext.Home ->
                    when (val result = homeAdmin.myAccess(context.id)) {
                        is NetworkResult.Success -> NavigationDrawerAccess.of(result.data)
                        is NetworkResult.Failure -> refusal(result.error)
                    }
                is NavigationDrawerContext.Business -> readBusiness(context.id)
            }

        private suspend fun readBusiness(businessId: String): NavigationDrawerAccess? =
            coroutineScope {
                val money = async { businessMoney.hub(businessId) }
                val file = async { businessClaim.isOn(BusinessSwitch.File) }
                val offers = async { mailOffers.campaignsOn() == true }
                val dashboard = async { (businesses.dashboard(businessId) as? NetworkResult.Success)?.data }
                val punchCard = async { rewards.program(businessId) is Offered.Yes }
                when (val result = businessTeam.access(businessId)) {
                    is NetworkResult.Failure -> {
                        money.cancel()
                        file.cancel()
                        offers.cancel()
                        dashboard.cancel()
                        punchCard.cancel()
                        refusal(result.error)
                    }
                    is NetworkResult.Success -> {
                        val board = dashboard.await()
                        business(result.data, money.await(), file.await(), offers.await()).copy(
                            insightsOn = board?.features?.insightsV2 == true,
                            takesOrders = board?.commerceSettings != null,
                            punchCardOn = punchCard.await(),
                            ordersNow = BusinessOrdersNow.of(board?.commerceSettings),
                            isPublished = board?.profile?.isPublished,
                        )
                    }
                }
            }

        private fun business(
            access: BusinessAccessDto,
            money: NetworkResult<BusinessMoneyHubDto>,
            fileOn: Boolean,
            offersOn: Boolean,
        ): NavigationDrawerAccess {
            val hub = (money as? NetworkResult.Success)?.data
            return NavigationDrawerAccess(
                hasAccess = access.hasAccess,
                isOwner = access.isOwner,
                permissions = access.permissions.toSet(),
                // A failed Money read leaves Invoices and Payments, as the web does.
                moneyHubOn = hub?.hubOn == true,
                payLinksOn = hub?.switches?.payLinks == true,
                businessFileOn = fileOn,
                mailOffersOn = offersOn,
            )
        }

        /** A refused read (403, 404) opens nothing; any other failure is unknown. */
        private fun refusal(error: NetworkError): NavigationDrawerAccess? =
            when (error) {
                is NetworkError.Forbidden, NetworkError.NotFound -> NavigationDrawerAccess.Refused
                else -> null
            }
    }

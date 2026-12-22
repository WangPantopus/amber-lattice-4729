@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.scheduling.SchedulingOwner

/** The business a screen was opened for (its route's owner arguments), or null when it was opened for none. */
internal fun SavedStateHandle.businessOwner(): SchedulingOwner.Business? =
    SchedulingOwner.fromRoute(this[SchedulingRoutes.ARG_OWNER_KIND], this[SchedulingRoutes.ARG_OWNER_ID]) as? SchedulingOwner.Business

/** Where this owner's payouts are set up: a business's own, else the person's. */
internal fun SchedulingOwner.payoutsRoute(): String =
    (this as? SchedulingOwner.Business)?.let { SchedulingRoutes.businessPayouts(it.businessUserId) } ?: SchedulingRoutes.PAYMENTS_SETUP

/** The first steps of this owner's bookings. */
internal fun SchedulingOwner.startSetupRoute(): String =
    when (this) {
        is SchedulingOwner.Personal -> SchedulingRoutes.SETUP_WIZARD
        is SchedulingOwner.Business -> SchedulingRoutes.onboarding(SchedulingRoutes.FLOW_BUSINESS, routeKind, ownerRouteId)
        is SchedulingOwner.Home -> SchedulingRoutes.onboarding(SchedulingRoutes.FLOW_HOME, routeKind, ownerRouteId)
    }

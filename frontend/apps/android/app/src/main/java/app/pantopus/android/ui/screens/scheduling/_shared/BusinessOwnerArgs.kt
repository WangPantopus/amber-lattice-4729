@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.scheduling.SchedulingOwner

/** The business a screen was opened for (its route's owner arguments), or null when it was opened for none. */
internal fun SavedStateHandle.businessOwner(): SchedulingOwner.Business? =
    SchedulingOwner.fromRoute(this[SchedulingRoutes.ARG_OWNER_KIND], this[SchedulingRoutes.ARG_OWNER_ID]) as? SchedulingOwner.Business

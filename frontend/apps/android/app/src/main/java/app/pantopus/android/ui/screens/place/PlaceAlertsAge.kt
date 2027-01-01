package app.pantopus.android.ui.screens.place

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceSectionAccess
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.PlaceSectionStatus
import app.pantopus.android.data.store.StoreKind
import kotlinx.coroutines.delay

private const val AGE_CHECK_MS = 60_000L

/**
 * Whether the alert check that came with a copy read at [fetchedAt] still counts (contract §4: 30 minutes). It ends by
 * itself while the page stays open, and is looked at again each time the app comes back.
 */
@Composable
internal fun rememberAlertsCount(fetchedAt: Long): Boolean {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val counts by produceState(alertsCount(fetchedAt), fetchedAt, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            value = alertsCount(fetchedAt)
            while (value) {
                delay(AGE_CHECK_MS)
                value = alertsCount(fetchedAt)
            }
        }
    }
    return counts
}

private fun alertsCount(fetchedAt: Long): Boolean = System.currentTimeMillis() - fetchedAt <= StoreKind.TODAY_ALERTS.maxShownAgeMs

/** This Place with its alert check left out, as one that couldn't be read: an old "none" is never shown as an all-clear. */
internal fun PlaceIntelligence.withoutAlertCheck(): PlaceIntelligence =
    copy(
        groups =
            groups.map { group ->
                group.copy(
                    sections =
                        group.sections.map {
                            if (it.sectionId == PlaceSectionId.ALERTS && it.access != PlaceSectionAccess.LOCKED) {
                                it.copy(status = PlaceSectionStatus.ERROR, data = null)
                            } else {
                                it
                            }
                        },
                )
            },
    )

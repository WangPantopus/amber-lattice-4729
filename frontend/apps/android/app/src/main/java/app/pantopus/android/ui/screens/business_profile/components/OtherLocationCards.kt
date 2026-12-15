@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.business_profile.BusinessOtherLocation
import app.pantopus.android.ui.screens.business_profile.ServiceAreaCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/**
 * One more place the business is at: its name, then the cards its main place has (where it is, its hours, its holidays).
 * Hours nobody set aren't mentioned. Mirrors iOS `OtherLocationCards`.
 */
@Composable
internal fun OtherLocationCards(
    location: BusinessOtherLocation,
    onDirectionsTapped: () -> Unit,
    onCallNumber: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.testTag("businessProfile.location.${location.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = location.name,
            color = PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.1).sp,
            modifier = Modifier.semantics { heading() },
        )
        ServiceAreaCard(
            area = location.place,
            onDirectionsTapped = onDirectionsTapped,
            phoneNumber = location.phoneNumber,
            onCallNumber = onCallNumber,
        )
        val status = location.status
        if (status != null && location.hours.isNotEmpty()) {
            HoursTable(status = status, rows = location.hours, holidays = location.holidayHours)
        } else if (location.holidayHours.isNotEmpty()) {
            HolidayHoursCard(location.holidayHours)
        }
    }
}

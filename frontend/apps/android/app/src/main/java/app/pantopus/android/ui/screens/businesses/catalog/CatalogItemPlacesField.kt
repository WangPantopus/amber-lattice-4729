@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.shared.form.FormFieldGroup
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/**
 * "Sold at", in the item editor of a business with several locations: every one of them ([soldAt] null), or only the ones
 * switched on.
 */
@Composable
internal fun CatalogItemPlacesField(
    places: List<StorefrontPlace>,
    /** Something people buy is sold somewhere; a service is offered there. */
    isBought: Boolean,
    soldAt: List<String>?,
    onChange: (List<String>?) -> Unit,
) {
    FormFieldGroup(title = if (isBought) "Sold at" else "Offered at") {
        PlaceRow(
            title = "Every location",
            detail = "Also at any you open later.",
            checked = soldAt == null,
            testTag = "businessCatalog.editor.everywhere",
        ) { onChange(if (it) null else emptyList()) }
        if (soldAt != null) {
            places.forEach { place ->
                PlaceRow(
                    title = place.name,
                    detail = place.address,
                    checked = place.id in soldAt,
                    testTag = "businessCatalog.editor.place.${place.id}",
                ) { on ->
                    val next = places.map { it.id }.filter { if (it == place.id) on else it in soldAt }
                    // Every one switched on is every location, the ones opened later too.
                    onChange(next.takeUnless { it.size == places.size })
                }
            }
            if (soldAt.isEmpty()) {
                Text(
                    text = "Choose the locations that have it.",
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.error,
                    modifier = Modifier.testTag("businessCatalog.editor.places.error"),
                )
            }
        }
    }
}

@Composable
private fun PlaceRow(
    title: String,
    detail: String?,
    checked: Boolean,
    testTag: String,
    onToggle: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = title, color = PantopusColors.appText, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            detail?.let { Text(text = it, color = PantopusColors.appTextSecondary, fontSize = 11.sp) }
        }
        Switch(
            checked = checked,
            onCheckedChange = onToggle,
            colors =
                SwitchDefaults.colors(
                    checkedThumbColor = PantopusColors.appTextInverse,
                    checkedTrackColor = PantopusColors.business,
                ),
            modifier = Modifier.semantics { contentDescription = title }.testTag(testTag),
        )
    }
}

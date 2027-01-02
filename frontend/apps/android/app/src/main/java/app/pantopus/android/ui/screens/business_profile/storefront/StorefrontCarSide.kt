@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.LocationWordsDto
import app.pantopus.android.data.api.models.orders.OrderPreviewDto
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.orders.typedAfter
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/** Whether the shop brings orders out to the car: where to park, and that it doesn't (any more), as the page or the server says. */
data class CarSideUi(
    val parkAt: String? = null,
    val off: Boolean = false,
    /** Where to come and to park at each location, where one has words of its own. */
    val places: List<LocationWordsDto> = emptyList(),
) {
    /** As the server just priced the bag: the page can be minutes old. */
    fun after(preview: OrderPreviewDto): CarSideUi =
        if (preview.warnings.orEmpty().any { it.code == CommerceCode.CAR_SIDE_OFF }) copy(parkAt = null, off = true) else this

    companion object {
        /** A page that wasn't read says nothing: what the bag has stands until the server answers. */
        fun of(commerce: StorefrontCommerceDto?): CarSideUi =
            CarSideUi(
                parkAt = commerce?.carSideInstructions,
                off = commerce != null && commerce.carSideInstructions == null,
                places = commerce?.locationWords.orEmpty(),
            )
    }
}

private val StorefrontCheckoutUi.wordsHere: LocationWordsDto? get() = car.places.firstOrNull { it.locationId == place?.id }

/** Where to park at the location it is picked up at. */
internal val StorefrontCheckoutUi.parkAt: String? get() = if (car.off) null else wordsHere?.carSideInstructions ?: car.parkAt

/** Where to come there, as the server just said it. While it hasn't answered for a location that was just chosen, the page's words for it. */
internal val StorefrontCheckoutUi.comeTo: String?
    get() {
        val here = wordsHere?.takeIf { pricing || failed != null }
        return (if (here != null) here.pickupInstructions else preview?.pickupInstructions)?.takeIf { it.isNotBlank() }
    }

internal val StorefrontCheckoutUi.goesToCar: Boolean get() = bag.toCar && !car.off && !delivery.isOn

/** They chose it, and the shop doesn't do it any more: that is said, and waits for their yes to come inside. */
internal val StorefrontCheckoutUi.carGone: Boolean get() = bag.toCar && car.off && !delivery.isOn

/** When a bag that isn't paid by card is paid. */
internal val StorefrontCheckoutUi.payAtPickupWhen: String get() = if (goesToCar) "when they bring it out" else "at the counter"

internal val StorefrontCheckoutUi.fulfillmentMode: String
    get() =
        when {
            delivery.how != null -> delivery.how
            goesToCar -> "curbside"
            else -> BY_PICKUP
        }

/** "Bring it to my car", with where to park once it is chosen. */
@Composable
internal fun CarSideChoice(
    ui: StorefrontCheckoutUi,
    onChange: (Boolean) -> Unit,
) {
    val palette = commercePalette
    if (ui.carGone) {
        return CommerceBanner(
            "They don't bring orders out to the car right now.",
            CommerceTone.Wait,
            modifier = Modifier.testTag("checkout.car.off"),
            action = {
                CommerceButton(
                    "Pick it up inside",
                    { onChange(false) },
                    style = CommerceButtonStyle.Outline,
                    enabled = !ui.placing,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("checkout.car.inside"),
                )
            },
        )
    }
    if (ui.parkAt == null && !ui.goesToCar) return
    CommerceCard {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .toggleable(value = ui.goesToCar, enabled = !ui.placing, role = Role.Checkbox, onValueChange = onChange)
                    .testTag("checkout.car"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = PantopusIcon.Car, contentDescription = null, size = 20.dp, tint = palette.accent)
            Text(
                "Bring it to my car",
                color = palette.text,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            Checkbox(checked = ui.goesToCar, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = palette.accent))
        }
        if (ui.goesToCar) {
            ui.parkAt?.let {
                Text(typedAfter("Where to park:", it), color = palette.textStrong, fontSize = 13.5.sp, lineHeight = 19.sp)
            }
            Text(
                "Once it's ready, tap “I'm here” on your order.",
                color = palette.textSecondary,
                fontSize = 13.5.sp,
                lineHeight = 19.sp,
                modifier = Modifier.testTag("checkout.car.how"),
            )
        }
    }
}

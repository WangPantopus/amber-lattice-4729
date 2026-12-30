@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.OrderDeliveryDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** On the ticket of a shop that seals what it brings: it leaves only once it is sealed. Still open, so that what is in it shows. */
@Composable
internal fun TicketSeal(
    delivery: OrderDeliveryDto,
    main: Boolean,
    working: Boolean,
    onSeal: () -> Unit,
) {
    CommerceButton(
        title = if (delivery.seal == null) "Photo and seal" else "Seal it again",
        onClick = onSeal,
        style = if (main) CommerceButtonStyle.Filled else CommerceButtonStyle.Outline,
        enabled = !working,
        minHeight = if (main) 54.dp else 48.dp,
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.delivery.seal"),
    )
    Quiet(
        if (delivery.seal?.stands == false) {
            "Something was left out since it was sealed. Take a new photo and seal it again."
        } else {
            "It can't leave without a photo of what's in it and the number of its seal."
        },
    )
}

/** The photo of what was packed, and the number on the seal it is closed with. */
@Composable
internal fun SealPhotoSheet(
    sealing: Sealing,
    viewModel: BusinessOrderDeliveryViewModel,
) {
    SecureScreenEffect()
    val picture = remember(sealing.jpeg) { BitmapFactory.decodeByteArray(sealing.jpeg, 0, sealing.jpeg.size)?.asImageBitmap() }
    OrdersSheetFrame(
        title = "Seal ${sealing.shot.of.orderNumber}",
        text = "Everything in it should show. Then close it, and type the number on the seal.",
        onDismiss = viewModel::closeSealing,
        tag = "sealPhoto",
        error = sealing.problem,
        busy = sealing.sending,
    ) {
        picture?.let {
            Image(
                bitmap = it,
                contentDescription = "Your photo of what is packed",
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxWidth().heightIn(max = 300.dp).clip(RoundedCornerShape(Radii.lg)),
            )
        }
        PantopusTextField(
            label = "Number on the seal",
            value = sealing.number,
            onValueChange = viewModel::sealNumber,
            placeholder = "As it is on the seal",
            // Letters come out large by themselves, and nothing is put right or suggested.
            keyboardType = KeyboardType.Ascii,
            enabled = !sealing.sending,
            cursorAtEnd = true,
            fieldTestTag = "sealPhoto.number",
        )
        Quiet("${sealing.shot.customer} sees the photo and the number once it is delivered.")
        CommerceButton(
            title = "Save the seal",
            onClick = viewModel::sendSeal,
            loading = sealing.sending,
            enabled = sealing.number.isNotEmpty(),
            minHeight = 54.dp,
            modifier = Modifier.fillMaxWidth().testTag("sealPhoto.send"),
        )
        CommerceButton(
            title = "Take it again",
            onClick = viewModel::again,
            style = CommerceButtonStyle.Outline,
            enabled = !sealing.sending,
            modifier = Modifier.fillMaxWidth().testTag("sealPhoto.again"),
        )
    }
}

/** At the door: how the seal is. Broken is no failure; it is written down. */
@Composable
internal fun SealAtDoor(
    number: String,
    door: DoorPhoto,
    onSay: (String) -> Unit,
) = Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
    Text(
        "Is seal $number unbroken?",
        color = commercePalette.text,
        fontSize = 16.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )
    Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        listOf(DeliveryStepRequest.UNBROKEN to "Yes, it is unbroken", DeliveryStepRequest.BROKEN to "No, it is broken").forEach {
                (key, words) ->
            CommerceChip(
                text = words,
                selected = door.seal == key,
                onClick = { onSay(key) },
                enabled = !door.saving,
                modifier = Modifier.testTag("doorPhoto.seal.$key"),
            )
        }
    }
    Quiet("It is written down either way, and ${door.shot.customer} reads it.")
}

@Composable
private fun Quiet(words: String) = Text(words, color = commercePalette.textSecondary, fontSize = 13.5.sp, lineHeight = 19.sp)

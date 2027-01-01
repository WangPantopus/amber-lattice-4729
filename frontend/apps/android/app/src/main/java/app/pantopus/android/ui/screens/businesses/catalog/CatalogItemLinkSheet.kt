@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.scheduling.bookingpage.QrCanvas
import app.pantopus.android.ui.screens.scheduling.bookingpage.saveQrToPhotos
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

/**
 * One item's own link: to share, to copy, to save as a code to print, and to look at as a customer. It stays the same while
 * the item is changed, sells out or comes back, so a printed code is never wrong about the price: it says none.
 *
 * iOS twin: `Features/Businesses/Catalog/BusinessCatalogItemLinkSheet.swift`. Web: `business/catalog/ItemShare.tsx`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CatalogItemLinkSheet(
    row: BusinessCatalogItemRow,
    /** The business's public page; null while it isn't published. */
    pageUrl: String?,
    takesOrders: Boolean,
    onCopied: () -> Unit,
    onDismiss: () -> Unit,
) {
    val url = pageUrl?.let { "$it?${if (takesOrders && row.orderable == true) "order=1&" else ""}item=${row.id}" }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s5)
                    .testTag("businessCatalog.link"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                row.name,
                color = PantopusColors.appText,
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                modifier = Modifier.semantics { heading() },
            )
            waitsFor(row, pageUrl, takesOrders)?.let {
                CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("businessCatalog.link.waits"))
            }
            if (url != null) ReadyLink(row, url, onCopied, onDismiss)
        }
    }
}

@Composable
private fun ReadyLink(
    row: BusinessCatalogItemRow,
    url: String,
    onCopied: () -> Unit,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val browser = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val shape = RoundedCornerShape(Radii.lg)
    // Dark on white in either appearance, so scanners read it.
    Box(
        modifier =
            Modifier
                .size(240.dp)
                .clip(shape)
                .background(Color.White)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s4),
    ) {
        QrCanvas(
            url = url,
            foreground = Color.Black,
            modifier = Modifier.fillMaxWidth().aspectRatio(1f).testTag("businessCatalog.link.code"),
        )
    }
    Text(
        url,
        color = PantopusColors.appTextSecondary,
        fontSize = 12.sp,
        textAlign = TextAlign.Center,
        modifier = Modifier.testTag("businessCatalog.link.url"),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CommerceButton(
            title = "Copy link",
            onClick = {
                clipboard.setText(AnnotatedString(url))
                onCopied()
                onDismiss()
            },
            icon = PantopusIcon.Copy,
            modifier = Modifier.weight(1f).testTag("businessCatalog.link.copy"),
        )
        CommerceButton(
            title = "Share",
            onClick = { context.shareText(url, "Share ${row.name}") },
            icon = PantopusIcon.Share,
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.weight(1f).testTag("businessCatalog.link.share"),
        )
    }
    CommerceButton(
        title = "Save the code to print",
        onClick = { scope.launch { saveQrToPhotos(context, url, "pantopus-item-qr") } },
        style = CommerceButtonStyle.Outline,
        modifier = Modifier.fillMaxWidth().testTag("businessCatalog.link.save"),
    )
    if (row.status == BusinessCatalogStatus.Active) {
        CommerceButton(
            title = "See it as a customer",
            onClick = { runCatching { browser.openUri(url) } },
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.fillMaxWidth().testTag("businessCatalog.link.preview"),
        )
    }
    Text(
        "Put it on your website, in a message to your regulars, or on your counter. Nobody needs an account to open it.",
        color = PantopusColors.appTextSecondary,
        fontSize = 13.sp,
        textAlign = TextAlign.Center,
    )
}

/** Why somebody who opens it now can't order; null when they can. */
private fun waitsFor(
    row: BusinessCatalogItemRow,
    pageUrl: String?,
    takesOrders: Boolean,
): String? =
    when {
        pageUrl == null -> "Your page isn't published yet. This item gets its link once it is."
        row.status == BusinessCatalogStatus.Draft -> "${row.name} is a draft. Its link starts to work once you show it on your page."
        row.orderable != true -> null
        !takesOrders -> "You aren't taking orders right now, so people who open this can look but not order."
        !row.inStock -> "It's sold out right now. The link says so, and shows what else you have."
        else -> null
    }

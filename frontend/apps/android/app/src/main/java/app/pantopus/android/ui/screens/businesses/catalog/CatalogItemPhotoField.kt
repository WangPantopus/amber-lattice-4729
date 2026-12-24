@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.businesses.CatalogItemPhotoDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Uploads a picked photo (null bytes: it couldn't be read), and hands it back once it is up. */
internal typealias PickItemPhoto = (bytes: ByteArray?, mimeType: String, onDone: (CatalogItemPhotoDto) -> Unit) -> Unit

/** An item's photo in its editor: uploaded as soon as it is picked, and on the item once the item is saved. */
@Composable
internal fun CatalogItemPhotoField(
    imageUrl: String?,
    isUploading: Boolean,
    onPick: PickItemPhoto,
    onChange: (url: String?, fileId: String?) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker =
        rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
            if (uri == null) return@rememberLauncherForActivityResult
            scope.launch {
                val bytes =
                    withContext(Dispatchers.IO) {
                        runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
                    }
                onPick(bytes, context.contentResolver.getType(uri) ?: "image/jpeg") { onChange(it.url, it.fileId) }
            }
        }
    val pick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(64.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.businessBg)
                    .clickable(enabled = !isUploading, onClick = pick),
            contentAlignment = Alignment.Center,
        ) {
            when {
                isUploading ->
                    CircularProgressIndicator(
                        modifier = Modifier.size(22.dp),
                        color = PantopusColors.business,
                        strokeWidth = 2.dp,
                    )
                imageUrl != null -> CatalogItemPicture(imageUrl, 64.dp)
                else ->
                    PantopusIconImage(
                        icon = PantopusIcon.Image,
                        contentDescription = null,
                        size = 24.dp,
                        tint = PantopusColors.business,
                    )
            }
        }
        Column {
            TextButton(onClick = pick, enabled = !isUploading, modifier = Modifier.testTag("businessCatalog.editor.photo")) {
                Text(
                    text =
                        when {
                            isUploading -> "Uploading your photo…"
                            imageUrl == null -> "Add a photo"
                            else -> "Change photo"
                        },
                    color = PantopusColors.business,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            if (imageUrl != null && !isUploading) {
                TextButton(onClick = { onChange(null, null) }, modifier = Modifier.testTag("businessCatalog.editor.photo.remove")) {
                    Text(text = "Remove photo", color = PantopusColors.error)
                }
            }
        }
    }
}

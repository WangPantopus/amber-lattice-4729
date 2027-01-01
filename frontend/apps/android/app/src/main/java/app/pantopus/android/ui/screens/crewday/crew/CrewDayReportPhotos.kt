package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import app.pantopus.android.data.crewday.CrewDayReport
import app.pantopus.android.data.crewday.CrewDayReportPhoto
import app.pantopus.android.ui.screens.crewday.RemoveCorner
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import java.nio.ByteBuffer

private const val COLUMNS = 2
private const val SHAPE = 1.45f

/** The report's own photos, two in a row, each saying where it is until it has arrived. */
@Composable
internal fun ReportPhotoGrid(
    report: CrewDayReport,
    read: suspend (String) -> ByteArray?,
    onRemove: ((String) -> Unit)?,
    tag: String,
) {
    if (report.photos.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        report.photos.chunked(COLUMNS).forEachIndexed { row, photos ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                photos.forEachIndexed { at, photo ->
                    ReportPhoto(photo, row * COLUMNS + at + 1, read, onRemove, tag, Modifier.weight(1f))
                }
                if (photos.size < COLUMNS) Box(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun ReportPhoto(
    photo: CrewDayReportPhoto,
    number: Int,
    read: suspend (String) -> ByteArray?,
    onRemove: ((String) -> Unit)?,
    tag: String,
    modifier: Modifier,
) {
    val bytes by produceState<ByteBuffer?>(null, photo.id) { value = read(photo.id)?.let(ByteBuffer::wrap) }
    val where = if (photo.path != null) "Uploaded" else tag
    Box(
        modifier =
            modifier
                .fillMaxWidth()
                .aspectRatio(SHAPE)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken),
    ) {
        AsyncImage(
            model = bytes,
            contentDescription = "Photo $number, $where",
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        Text(
            where,
            style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold),
            color = PantopusColors.appText,
            modifier =
                Modifier
                    .align(Alignment.BottomStart)
                    .padding(Spacing.s2)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                    .clearAndSetSemantics {},
        )
        onRemove?.let { RemoveCorner(number, true, Modifier.align(Alignment.TopEnd)) { it(photo.id) } }
    }
}

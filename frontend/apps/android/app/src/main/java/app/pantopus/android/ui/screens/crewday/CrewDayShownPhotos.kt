package app.pantopus.android.ui.screens.crewday

import androidx.compose.runtime.Composable
import app.pantopus.android.data.api.models.crewday.CrewDayPhotoDto
import app.pantopus.android.data.api.models.crewday.CrewDayProofDto

/** The photos of finished work: by what they show where the work asked for named ones, with why one is missing. */
@Composable
internal fun CrewDayShownPhotos(
    photos: List<CrewDayPhotoDto>,
    proof: List<CrewDayProofDto>,
    proofNote: String?,
    lead: Boolean = false,
) {
    if (proof.isEmpty()) {
        CrewDayPhotos(photos, "Photo of the finished work", lead = lead)
    } else {
        proof.forEach {
            CrewDayQuiet(it.label)
            CrewDayPhotos(it.photos, "Photo: ${it.label}")
        }
    }
    proofNote?.takeIf(String::isNotBlank)?.let { CrewDayQuiet("Why a photo is missing: $it") }
}

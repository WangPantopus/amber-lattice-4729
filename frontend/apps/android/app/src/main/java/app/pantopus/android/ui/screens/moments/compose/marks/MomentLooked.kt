package app.pantopus.android.ui.screens.moments.compose.marks

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember

/** The marks editor's picture with the photo's look over it (the same bitmap with none). */
@Composable
internal fun rememberLooked(
    picture: Bitmap?,
    look: MomentLook,
): Bitmap? = remember(picture, look) { picture?.let { MomentLooks.applied(it, look) } }

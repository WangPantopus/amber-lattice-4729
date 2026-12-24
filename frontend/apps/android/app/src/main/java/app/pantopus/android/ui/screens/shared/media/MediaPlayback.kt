package app.pantopus.android.ui.screens.shared.media

import android.content.Context
import androidx.annotation.OptIn
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory

/** What a video's request carries: a chat's own files are read with the person's sign-in. Empty everywhere else. */
val LocalMediaHeaders = staticCompositionLocalOf<Map<String, String>> { emptyMap() }

/** A player that starts before all of a video is here, sending [headers] with its requests. */
@OptIn(UnstableApi::class)
fun mediaPlayer(
    context: Context,
    headers: Map<String, String>,
): ExoPlayer {
    val builder = ExoPlayer.Builder(context)
    if (headers.isNotEmpty()) {
        val http = DefaultHttpDataSource.Factory().setDefaultRequestProperties(headers)
        builder.setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(context, http)))
    }
    return builder.build()
}

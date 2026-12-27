package app.pantopus.android.ui.screens.profile.sources

import app.pantopus.android.ui.theme.SkyPalette

/** The sky over the person's city: the time of day there and, when the server knows it, the weather. */
internal data class ProfileSky(
    val phase: SkyPalette.Phase,
    val weather: SkyPalette.Weather,
) {
    val colors: SkyPalette.Sky get() = SkyPalette.sky(phase, weather)
    val night: Boolean get() = phase == SkyPalette.Phase.NIGHT
}

/** The server's sky word, "<time>" or "<time>_<weather>" ("evening_rain"); a weather this app doesn't know is a plain sky. */
internal fun profileSky(word: String?): ProfileSky {
    val parts = word.orEmpty().split('_')
    return ProfileSky(
        phase =
            when (parts.first()) {
                "dawn" -> SkyPalette.Phase.DAWN
                "evening" -> SkyPalette.Phase.DUSK
                "night" -> SkyPalette.Phase.NIGHT
                else -> SkyPalette.Phase.DAY
            },
        weather =
            when (parts.getOrNull(1)) {
                "cloudy" -> SkyPalette.Weather.OVERCAST
                "fog" -> SkyPalette.Weather.FOG
                "rain" -> SkyPalette.Weather.WET
                "snow" -> SkyPalette.Weather.SNOW
                "storm" -> SkyPalette.Weather.STORM
                else -> SkyPalette.Weather.CLEAR
            },
    )
}

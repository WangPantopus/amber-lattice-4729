package app.pantopus.android.core.search

import app.pantopus.android.data.api.net.NetworkError

/** What a search that didn't go through says: the server's own sentence when it asks for a pause (429), else [otherwise]. */
fun NetworkError.searchFailure(otherwise: String = "Couldn't search right now."): String =
    if (code == HTTP_TOO_MANY_REQUESTS) message else otherwise

private const val HTTP_TOO_MANY_REQUESTS = 429

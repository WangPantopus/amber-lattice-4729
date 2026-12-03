package app.pantopus.android.ui.screens.inbox.conversation

import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.net.ApiOrigin
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.io.File
import java.util.UUID

/**
 * Resolves chat attachment URLs for Coil. Upload stores proxy paths like
 * `/api/chat/files/:id`; loaders need an absolute origin. The sign-in rides
 * in the `Authorization` header, which the API client adds for the API's
 * origin only, never in the URL.
 */
internal object ChatMediaUrl {
    private val chatFilePath = Regex("/api/chat/files/[^/]+")
    private const val CAMERA_PREFIX = "chat-camera-"

    /** Where a file opened from a chat is saved: the viewer app needs a file on the phone. */
    fun openedFilesFolder(cacheDir: File) = File(cacheDir, "chat-files")

    /** Where photos taken with the camera for a chat go: one of the FileProvider's folders. */
    private fun cameraFolder(cacheDir: File) = File(cacheDir, "chat-camera")

    /** A photo taken with the camera for a chat (shared with the camera app through the FileProvider). */
    fun cameraFile(cacheDir: File) = File(cameraFolder(cacheDir).apply { mkdirs() }, "$CAMERA_PREFIX${UUID.randomUUID()}.jpg")

    /**
     * Files opened from chats and photos taken for them go at sign-out (all of them, so nothing of one person's chats
     * stays for the next) and at a later launch (those older than [olderThanMs]: a viewer, or a camera capture the app
     * was restarted for, may still need a newer one).
     */
    fun removeLocalFiles(
        cacheDir: File,
        olderThanMs: Long = 0,
    ) {
        val cutoff = System.currentTimeMillis() - olderThanMs
        val old = { file: File -> olderThanMs == 0L || file.lastModified() < cutoff }
        openedFilesFolder(cacheDir).listFiles()?.filter(old)?.forEach { it.deleteRecursively() }
        // Earlier builds took them at the top of the cache.
        for (dir in listOf(cameraFolder(cacheDir), cacheDir)) {
            dir.listFiles { file -> file.isFile && file.name.startsWith(CAMERA_PREFIX) && old(file) }?.forEach { it.delete() }
        }
    }

    /** Only the authenticated chat proxy provides a bounded thumbnail; external URLs stay originals. */
    fun thumbnail(raw: String): String? {
        val url = resolve(raw)?.toHttpUrlOrNull() ?: return null
        val api = BuildConfig.PANTOPUS_API_BASE_URL.toHttpUrlOrNull() ?: return null
        if (!ApiOrigin(api).matches(url) || !chatFilePath.matches(url.encodedPath)) {
            return null
        }
        return url.newBuilder().setQueryParameter("variant", "thumbnail").build().toString()
    }

    fun resolve(
        raw: String?,
        apiBaseUrl: String = BuildConfig.PANTOPUS_API_BASE_URL,
    ): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return null

        return when {
            trimmed.startsWith("http://") || trimmed.startsWith("https://") -> trimmed
            trimmed.startsWith("/") -> apiBaseUrl.trimEnd('/') + trimmed
            else -> apiBaseUrl.trimEnd('/') + "/" + trimmed.trimStart('/')
        }
    }
}

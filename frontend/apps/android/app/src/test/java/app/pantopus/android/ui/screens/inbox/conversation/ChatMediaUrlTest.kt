package app.pantopus.android.ui.screens.inbox.conversation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatMediaUrlTest {
    @Test
    fun resolve_relative_chat_file_gets_api_origin_and_no_token() {
        val resolved =
            ChatMediaUrl.resolve(
                raw = "/api/chat/files/abc-123",
                apiBaseUrl = "http://192.168.0.176:8000",
            )
        assertEquals(
            "http://192.168.0.176:8000/api/chat/files/abc-123",
            resolved,
        )
    }

    @Test
    fun resolve_https_passthrough() {
        val resolved =
            ChatMediaUrl.resolve(
                raw = "https://cdn.example.com/photo.jpg",
                apiBaseUrl = "http://192.168.0.176:8000",
            )
        assertEquals("https://cdn.example.com/photo.jpg", resolved)
    }

    @Test
    fun resolve_blank_returns_null() {
        assertNull(ChatMediaUrl.resolve("   "))
    }

    @Test
    fun resolve_preserves_existing_query() {
        val resolved =
            ChatMediaUrl.resolve(
                raw = "/api/chat/files/x?download=1",
                apiBaseUrl = "http://10.0.0.1:8000",
            )
        assertTrue(resolved!!.contains("download=1"))
        assertFalse(resolved.contains("token="))
    }
}

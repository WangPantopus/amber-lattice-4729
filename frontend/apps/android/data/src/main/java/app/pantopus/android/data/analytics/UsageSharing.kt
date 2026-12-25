package app.pantopus.android.data.analytics

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * "Share how I use Pantopus" (Settings → Privacy): off unless the person signed in turned it on. Only while it is on does
 * anything go to the analytics vendor. The trail kept for crash reports (`Observability`) doesn't go by it.
 *
 * The answer lives on the server with the account's other privacy settings. This phone keeps a copy while the account is
 * signed in, so a launch without a connection goes by the last one. iOS: `Core/Analytics/UsageSharing.swift`.
 */
object UsageSharing {
    private const val PREFS = "pantopus_usage_sharing"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var copies: SharedPreferences? = null
    private var vendor: AnalyticsVendor? = null
    private var readSetting: (suspend () -> Boolean?)? = null
    private var account: String? = null

    /**
     * Call once from `PantopusApplication.onCreate`. [vendor] is null in a build without the vendor's key: then nothing is
     * ever sent and there is nothing to ask the server for. [readSetting] answers null when the setting can't be read.
     */
    @Synchronized
    fun bind(
        context: Context,
        vendor: AnalyticsVendor?,
        readSetting: suspend () -> Boolean?,
    ) {
        copies = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        this.vendor = vendor
        this.readSetting = readSetting
    }

    /** Someone signed in (or, with null, the session ended). */
    @Synchronized
    fun accountChanged(userId: String?) {
        if (userId == account) return
        val before = account
        if (userId == null && before != null) copies?.edit()?.remove(before)?.apply()
        account = userId
        vendor?.stop()
        if (userId == null || vendor == null) return
        if (copies?.getBoolean(userId, false) == true) vendor?.start(userId)
        scope.launch { readSetting?.invoke()?.let { learned(it, userId) } }
    }

    /**
     * The setting as the server just said it: read or saved on the Privacy screen, or read here after a sign-in (it may
     * have been changed on the web or another phone).
     */
    @Synchronized
    fun learned(
        isOn: Boolean,
        userId: String,
    ) {
        if (userId != account) return
        copies?.edit()?.putBoolean(userId, isOn)?.apply()
        if (isOn) vendor?.start(userId) else vendor?.stop()
    }

    @Synchronized
    internal fun capture(
        name: String,
        properties: Map<String, String>,
    ) {
        vendor?.capture(name, properties)
    }
}

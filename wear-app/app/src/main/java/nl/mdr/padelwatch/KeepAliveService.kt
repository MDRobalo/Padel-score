package nl.mdr.padelwatch

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status

/** Of het scherm in de stand-by-weergave (ambient) staat. */
object AmbientState { var on by mutableStateOf(false) }

/**
 * Lopende activiteit: zolang het horloge gekoppeld is, blijft de app actief.
 * Wear OS toont de app dan weer bij pols optillen of aanraken, en er staat een
 * icoontje onderaan de wijzerplaat om er meteen naar terug te gaan.
 */
class KeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.ongoing_channel), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_ball)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(getString(R.string.ongoing_text))
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        OngoingActivity.Builder(applicationContext, NOTE_ID, builder)
            .setStaticIcon(R.drawable.ic_ball)
            .setTouchIntent(open)
            .setStatus(Status.Builder().addTemplate(getString(R.string.ongoing_text)).build())
            .build()
            .apply(applicationContext)
        val note: Notification = builder.build()
        ServiceCompat.startForeground(
            this, NOTE_ID, note,
            if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0,
        )
        return START_STICKY
    }

    companion object {
        private const val CHANNEL = "match"
        private const val NOTE_ID = 7
        fun start(c: Context) { runCatching { c.startForegroundService(Intent(c, KeepAliveService::class.java)) } }
        fun stop(c: Context) { c.stopService(Intent(c, KeepAliveService::class.java)) }
    }
}

package io.langya.moffmusic;

import java.util.function.BiConsumer;

import android.app.*;
import android.content.*;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.*;
import android.util.Log;
import org.json.JSONException;
import org.json.JSONObject;

public final class PlaybackService extends Service {
    private static final String CHANNEL = "playback";
    private static final int NOTIFICATION_ID = 1;
    private static final long PAUSE_TIMEOUT_MS = 180000;
    private static final long TRACK_CHANGE_MS = 5000;
    private static final long WAKE_TIMEOUT_MS = 30 * 60 * 1000;
    private static final long ACTIONS = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS;
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

    // Delivery is confined to the application main thread. The WebView owns the queue.
    static BiConsumer<String, Double> command;
    private static PlaybackService active;
    private static JSONObject latest;
    private static JSONObject track;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::stopSelf;
    private final Runnable renew = this::keepAwake;
    private MediaSession session;
    private PowerManager.WakeLock wake;

    private static void send(String action) {
        if (command != null) command.accept(action, 0.0);
    }

    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (playing()) send("pause");
        }
    };

    private static boolean playing() {
        return latest != null && "Playing".equals(latest.optString("status"));
    }

    static void publish(Activity owner, String message) {
        try {
            latest = new JSONObject(message);
        } catch (JSONException e) {
            Log.w("MoffMusic", "Invalid media update");
            return;
        }
        if (latest.has("track")) track = latest.optJSONObject("track");
        if (active != null) {
            active.update();
        } else if (playing() && track != null) {
            try {
                owner.startForegroundService(new Intent(owner, PlaybackService.class));
            } catch (IllegalStateException e) {
                // Android can refuse a first start if the screen was locked during buffering.
                send("pause");
            }
        }
    }

    @Override public void onCreate() {
        super.onCreate();
        active = this;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "音樂播放", NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
        session = new MediaSession(this, "MoffMusic");
        session.setSessionActivity(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), FLAGS));
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { send("play"); }
            @Override public void onPause() { send("pause"); }
            @Override public void onSkipToNext() { send("next"); }
            @Override public void onSkipToPrevious() { send("previous"); }
            @Override public void onStop() { send("stop"); }
            @Override public void onSeekTo(long position) {
                if (command != null) command.accept("seekto", position / 1000.0);
            }
        });
        session.setActive(true);
        // WebView owns audio focus. A second request here would pause its audio element.
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MoffMusic:playback");
        wake.setReferenceCounted(false);
        registerReceiver(unplugged, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent != null && intent.getAction() != null) send(intent.getAction());
        update();
        return START_NOT_STICKY;
    }

    private Notification.Action action(int icon, String label, String name) {
        Intent intent = new Intent(this, PlaybackService.class).setAction(name);
        return new Notification.Action.Builder(icon, label, PendingIntent.getService(this, 0, intent, FLAGS)).build();
    }

    private void keepAwake() {
        // Long tracks may not publish another transport event before the lock expires.
        wake.acquire(WAKE_TIMEOUT_MS);
        handler.postDelayed(renew, WAKE_TIMEOUT_MS / 2);
    }

    private void releaseWakeLock() {
        handler.removeCallbacks(renew);
        if (wake.isHeld()) wake.release();
    }

    private void update() {
        if (track == null || latest == null) {
            releaseWakeLock();
            stopSelf();
            return;
        }
        if ("Stopped".equals(latest.optString("status"))) {
            // A track end precedes the successor's metadata and Android forbids a new background start.
            releaseWakeLock();
            session.setPlaybackState(new PlaybackState.Builder().setActions(ACTIONS)
                    .setState(PlaybackState.STATE_STOPPED, 0, 0).build());
            handler.removeCallbacks(expire);
            handler.postDelayed(expire, TRACK_CHANGE_MS);
            return;
        }
        boolean play = playing();
        String title = track.optString("title");
        String artist = track.optString("artist");
        session.setMetadata(new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, track.optString("album"))
                .putLong(MediaMetadata.METADATA_KEY_DURATION, Math.round(latest.optDouble("duration", 0) * 1000))
                .build());
        session.setPlaybackState(new PlaybackState.Builder().setActions(ACTIONS)
                .setState(play ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                        Math.round(latest.optDouble("position", 0) * 1000), play ? (float) latest.optDouble("rate", 1) : 0)
                .build());
        Notification notification = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.music).setContentTitle(title).setContentText(artist)
                .setOngoing(play).setOnlyAlertOnce(true).setShowWhen(false)
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), FLAGS))
                .addAction(action(android.R.drawable.ic_media_previous, "上一首", "previous"))
                .addAction(play ? action(android.R.drawable.ic_media_pause, "暫停", "pause")
                        : action(android.R.drawable.ic_media_play, "播放", "play"))
                .addAction(action(android.R.drawable.ic_media_next, "下一首", "next"))
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
                .build();
        startForeground(NOTIFICATION_ID, notification);
        handler.removeCallbacks(expire);
        if (play) {
            if (!wake.isHeld()) keepAwake();
        } else {
            releaseWakeLock();
            handler.postDelayed(expire, PAUSE_TIMEOUT_MS);
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onDestroy() {
        handler.removeCallbacks(expire);
        active = null;
        unregisterReceiver(unplugged);
        releaseWakeLock();
        session.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}

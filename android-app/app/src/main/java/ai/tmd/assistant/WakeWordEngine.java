package ai.tmd.assistant;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;

import java.util.ArrayList;

/**
 * محرّك نداء آسو: يستمع باستمرار ويحوّل الكلام إلى نص فقط.
 *
 * <p>لا يقرر هذا الصنف ما إذا كانت العبارة هي «يلا يا آسو» أو "Okay Asu"؛
 * يرسل كل تفريغ إلى صفحة الفقاعة، حيث يطبّق {@code aso-wake.js} نفس المطابق
 * المستخدم في الموقع. بهذا لا تختلف النسختان أبدًا. المحرّك يعمل داخل خدمة
 * الواجهة الأمامية ويمر عبر أذونات الميكروفون الصريحة للمستخدم.</p>
 */
final class WakeWordEngine {
    interface Listener {
        /** نص مسموع يحتمل أن يحتوي النداء. */
        void onHeard(String text);

        /** الميكروفون يفتح أو يغلق (لسجل الواجهة وإضاءة الحدود). */
        void onListening(boolean listening);

        /** permission · unsupported · busy */
        void onProblem(String code);
    }

    private static final String TAG = "AsoWake";
    private static final long RESTART_MS = 320L;
    private static final long ERROR_RESTART_MS = 900L;
    private static final long MAX_RESTART_MS = 8000L;

    private final Context context;
    private final Listener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private SpeechRecognizer recognizer;
    private Intent intent;
    private boolean running;
    private boolean paused;
    private boolean listening;
    private boolean announcedListening;
    private int failures;
    private int clientErrors;

    private final Runnable restart = new Runnable() {
        @Override
        public void run() {
            startListening();
        }
    };

    WakeWordEngine(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
    }

    boolean isRunning() {
        return running;
    }

    /** Called on the main thread after the microphone permission is granted. */
    @SuppressLint("MissingPermission")
    void start() {
        if (running) {
            if (!listening && !paused) startListening();
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            listener.onProblem("unsupported");
            return;
        }
        try {
            recognizer = SpeechRecognizer.createSpeechRecognizer(context);
        } catch (RuntimeException error) {
            Log.w(TAG, "recognizer unavailable", error);
            listener.onProblem("unsupported");
            return;
        }
        recognizer.setRecognitionListener(new Events());
        intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        // Arabic is the default ear; English phrases arrive as Latin text when the
        // device recognises them, and aso-wake.js matches both scripts.
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-SA");
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "ar-SA");
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 4);
        intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.getPackageName());
        intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1200L);
        intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 700L);
        running = true;
        paused = false;
        failures = 0;
        clientErrors = 0;
        startListening();
    }

    /** Paused while ASO speaks or another microphone is open, so it never hears itself. */
    void setPaused(boolean value) {
        paused = value;
        handler.removeCallbacks(restart);
        if (paused) {
            cancelListening();
        } else if (running) {
            startListening();
        }
    }

    void stop() {
        running = false;
        paused = false;
        handler.removeCallbacks(restart);
        if (recognizer != null) {
            try { recognizer.cancel(); } catch (RuntimeException ignored) { }
            try { recognizer.destroy(); } catch (RuntimeException ignored) { }
            recognizer = null;
        }
        listening = false;
        announceListening(false);
    }

    @SuppressLint("MissingPermission")
    private void startListening() {
        if (!running || paused || listening || recognizer == null) return;
        handler.removeCallbacks(restart);
        try {
            recognizer.startListening(intent);
            listening = true;
            announceListening(true);
        } catch (RuntimeException error) {
            Log.w(TAG, "startListening failed", error);
            listening = false;
            scheduleRestart(ERROR_RESTART_MS);
        }
    }

    private void cancelListening() {
        if (recognizer != null && listening) {
            try { recognizer.cancel(); } catch (RuntimeException ignored) { }
        }
        listening = false;
        announceListening(false);
    }

    private void scheduleRestart(long delay) {
        handler.removeCallbacks(restart);
        if (!running || paused) return;
        long wait = Math.min(MAX_RESTART_MS, delay * (1L << Math.min(failures, 4)));
        handler.postDelayed(restart, wait);
    }

    private void announceListening(boolean value) {
        if (announcedListening == value) return;
        announcedListening = value;
        listener.onListening(value);
    }

    private void deliver(Bundle results) {
        if (results == null) return;
        ArrayList<String> heard = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (heard == null || heard.isEmpty()) return;
        String chosen = null;
        for (String option : heard) {
            if (mentionsName(option)) { chosen = option; break; }
        }
        // Keep the best guess even without the name: the page applies the full
        // phrase rules, and a transliteration we did not anticipate may match.
        if (chosen == null) chosen = heard.get(0);
        if (chosen == null || chosen.trim().isEmpty()) return;
        failures = 0;
        clientErrors = 0;
        listener.onHeard(chosen);
    }

    /** Cheap pre-filter before sending a transcript across the JS bridge. */
    private static boolean mentionsName(String text) {
        if (text == null) return false;
        String value = text.toLowerCase();
        if (value.contains("اسو") || value.contains("آسو") || value.contains("أوسو")
                || value.contains("أسو") || value.contains("اوسو")) {
            return true;
        }
        return value.matches(".*\\bas[ou]+\\b.*") || value.matches(".*\\baso\\b.*");
    }

    private final class Events implements RecognitionListener {
        @Override public void onReadyForSpeech(Bundle params) { }
        @Override public void onBeginningOfSpeech() { }
        @Override public void onRmsChanged(float rmsdB) { }
        @Override public void onBufferReceived(byte[] buffer) { }
        @Override public void onEndOfSpeech() { }

        @Override
        public void onError(int code) {
            // Cancelling while ASO speaks reports ERROR_CLIENT on many devices;
            // that is our own pause, not a broken recognizer.
            if (paused || !running) return;
            listening = false;
            announceListening(false);
            switch (code) {
                case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                    running = false;
                    listener.onProblem("permission");
                    return;
                case SpeechRecognizer.ERROR_CLIENT:
                    clientErrors += 1;
                    if (clientErrors >= 4) {
                        running = false;
                        listener.onProblem("busy");
                        return;
                    }
                    failures = Math.min(failures + 1, 4);
                    scheduleRestart(ERROR_RESTART_MS);
                    return;
                case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                    failures = Math.min(failures + 1, 4);
                    scheduleRestart(ERROR_RESTART_MS);
                    return;
                case SpeechRecognizer.ERROR_NETWORK:
                case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                case SpeechRecognizer.ERROR_SERVER:
                    failures = Math.min(failures + 1, 4);
                    scheduleRestart(ERROR_RESTART_MS);
                    return;
                case SpeechRecognizer.ERROR_NO_MATCH:
                case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                    // Silence is normal: reopen the ear immediately, no backoff.
                    failures = 0;
                    scheduleRestart(RESTART_MS);
                    return;
                case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
                case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
                    // The device has no Arabic speech model here; English covers
                    // "Okay Asu" / "Yalla ya Asu" just as well.
                    if (!"en-US".equals(intent.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE))) {
                        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US");
                        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-US");
                        failures = 0;
                        scheduleRestart(RESTART_MS);
                    } else {
                        running = false;
                        listener.onProblem("unsupported");
                    }
                    return;
                default:
                    failures = Math.min(failures + 1, 4);
                    scheduleRestart(ERROR_RESTART_MS);
            }
        }

        @Override
        public void onResults(Bundle results) {
            if (paused || !running) return;
            listening = false;
            announceListening(false);
            deliver(results);
            scheduleRestart(RESTART_MS);
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
            // Only finished transcripts are used; partial guesses flicker and
            // would wake ASO on half a word.
        }

        @Override
        public void onEvent(int eventType, Bundle params) { }
    }
}

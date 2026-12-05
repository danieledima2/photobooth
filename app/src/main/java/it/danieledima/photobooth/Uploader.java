package it.danieledima.photobooth;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.util.Base64;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Tiene in coda le foto per il QR e le carica su GitHub
 * appena il tablet ha una connessione a internet.
 */
public class Uploader {
    private static final String TAG = "Uploader";
    public static final String DEFAULT_REPO = "danieledima2/photobooth-foto";
    public static final String DEFAULT_VIEWER = "https://danieledima2.github.io/photobooth-foto/";

    private final Context context;
    private final File queueDir;
    private final Object wake = new Object();
    private volatile boolean running = true;
    private volatile String lastError = "";
    private volatile String lastOk = "";
    private volatile boolean uploading = false;

    public Uploader(Context context) {
        this.context = context.getApplicationContext();
        this.queueDir = new File(this.context.getFilesDir(), "coda");
        //noinspection ResultOfMethodCallIgnored
        queueDir.mkdirs();
        Thread t = new Thread(this::loop, "uploader");
        t.setDaemon(true);
        t.start();
    }

    // ---------------------------------------------------------------- impostazioni

    public SharedPreferences prefs() {
        return context.getSharedPreferences("photobooth", Context.MODE_PRIVATE);
    }

    public String token() {
        return prefs().getString("token", "");
    }

    public String repo() {
        return prefs().getString("repo", DEFAULT_REPO);
    }

    public String viewer() {
        return prefs().getString("viewer", DEFAULT_VIEWER);
    }

    public void setConfig(JSONObject in) {
        SharedPreferences.Editor e = prefs().edit();
        if (in.has("token")) e.putString("token", in.optString("token", "").trim());
        if (in.has("repo")) e.putString("repo", in.optString("repo", DEFAULT_REPO).trim());
        if (in.has("viewer")) e.putString("viewer", in.optString("viewer", DEFAULT_VIEWER).trim());
        e.apply();
        kick();
    }

    public JSONObject status() {
        JSONObject o = new JSONObject();
        try {
            o.put("pending", pendingCount());
            o.put("hasToken", !token().isEmpty());
            o.put("repo", repo());
            o.put("viewer", viewer());
            o.put("online", internetNetwork() != null);
            o.put("uploading", uploading);
            o.put("lastError", lastError);
            o.put("lastOk", lastOk);
        } catch (Exception ignored) {
        }
        return o;
    }

    // ---------------------------------------------------------------- coda

    public void enqueue(String id, byte[] jpeg) throws IOException {
        // nome: <scadenza in secondi>-<codice casuale>
        if (!id.matches("[0-9]{9,11}-[A-Za-z0-9]{6,40}")) throw new IOException("codice foto non valido");
        File f = new File(queueDir, id + ".jpg");
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(jpeg);
        }
        kick();
    }

    public int pendingCount() {
        File[] files = queueDir.listFiles();
        return files == null ? 0 : files.length;
    }

    public void kick() {
        synchronized (wake) {
            wake.notifyAll();
        }
    }

    private void loop() {
        while (running) {
            try {
                uploadAll();
            } catch (Exception e) {
                Log.w(TAG, "loop", e);
            }
            synchronized (wake) {
                try {
                    wake.wait(30000);
                } catch (InterruptedException ie) {
                    return;
                }
            }
        }
    }

    private void uploadAll() {
        File[] files = queueDir.listFiles();
        if (files == null || files.length == 0) return;
        String token = token();
        if (token.isEmpty()) {
            lastError = "Manca la chiave GitHub nelle impostazioni";
            return;
        }
        Network net = internetNetwork();
        if (net == null) {
            lastError = "In attesa di internet";
            return;
        }
        Arrays.sort(files);
        uploading = true;
        try {
            for (File f : files) {
                String id = f.getName().replace(".jpg", "");
                if (isExpired(id)) { // scaduta prima di poter essere caricata: non la pubblichiamo
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                    continue;
                }
                int code = upload(net, token, id, readFile(f));
                if (code == 200 || code == 201 || code == 422) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                    lastOk = id;
                    lastError = "";
                } else if (code == 401 || code == 403 || code == 404) {
                    lastError = "GitHub ha rifiutato il caricamento (errore " + code + "): controlla chiave e nome del repository";
                    return;
                } else {
                    lastError = "Errore di caricamento " + code + ", riprovo";
                    return;
                }
            }
        } catch (Exception e) {
            lastError = "Caricamento interrotto: " + e.getMessage();
        } finally {
            uploading = false;
        }
    }

    private int upload(Network net, String token, String id, byte[] jpeg) throws Exception {
        URL u = new URL("https://api.github.com/repos/" + repo() + "/contents/foto/" + id + ".jpg");
        HttpURLConnection c = (HttpURLConnection) net.openConnection(u);
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setRequestMethod("PUT");
        c.setDoOutput(true);
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("Accept", "application/vnd.github+json");
        c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        c.setRequestProperty("Content-Type", "application/json");
        JSONObject body = new JSONObject();
        body.put("message", "Foto " + id);
        body.put("content", Base64.encodeToString(jpeg, Base64.NO_WRAP));
        byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(b.length);
        try (OutputStream os = c.getOutputStream()) {
            os.write(b);
        }
        int code = c.getResponseCode();
        c.disconnect();
        return code;
    }

    private static boolean isExpired(String id) {
        try {
            long exp = Long.parseLong(id.substring(0, id.indexOf('-')));
            return System.currentTimeMillis() / 1000L > exp;
        } catch (Exception e) {
            return false;
        }
    }

    /** Una rete con internet vero (non il Wi-Fi della fotocamera). */
    public Network internetNetwork() {
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                if (caps != null
                        && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                    return n;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "internetNetwork", e);
        }
        return null;
    }

    private static byte[] readFile(File f) throws IOException {
        try (InputStream is = new FileInputStream(f)) {
            return SonyCamera.readAll(is);
        }
    }
}

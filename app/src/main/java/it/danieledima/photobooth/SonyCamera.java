package it.danieledima.photobooth;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Collegamento con la Sony A7II tramite "Controllo remoto intell. incorporato"
 * (Sony Camera Remote API, JSON-RPC su HTTP).
 */
public class SonyCamera {
    private static final String TAG = "SonyCamera";
    private static final String[] FALLBACK_ENDPOINTS = {
            "http://192.168.122.1:8080/sony/camera",
            "http://192.168.122.1:10000/sony/camera",
            "http://10.0.0.1:10000/sony/camera"
    };

    private final Context context;
    private volatile String endpoint = null;
    private volatile String liveviewUrl = null;
    private volatile byte[] latestFrame = null;
    private volatile long frameCount = 0;
    private volatile boolean liveRunning = false;
    private volatile String lastError = "";
    private volatile boolean connecting = false;
    private Thread liveThread;
    private volatile int liveGen = 0;
    private int requestId = 1;
    private volatile Network keptWifi = null;

    public SonyCamera(Context context) {
        this.context = context.getApplicationContext();
        keepWifiAlive();
    }

    /**
     * Chiede ad Android di NON scollegare il Wi-Fi della fotocamera anche se non ha internet
     * (succede quando c'e' un'altra connessione con internet, es. saponetta via cavo).
     */
    private void keepWifiAlive() {
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            NetworkRequest req = new NetworkRequest.Builder()
                    .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                    .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            cm.requestNetwork(req, new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    keptWifi = network;
                }

                @Override
                public void onLost(Network network) {
                    if (network.equals(keptWifi)) keptWifi = null;
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "keepWifiAlive", e);
        }
    }

    /** Descrive le connessioni che il tablet vede (per le impostazioni). */
    public String describeNetworks() {
        StringBuilder sb = new StringBuilder();
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities c = cm.getNetworkCapabilities(n);
                if (c == null) continue;
                String name = c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "Wi-Fi"
                        : c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "Cavo USB/Ethernet"
                        : c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "SIM"
                        : c.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH) ? "Bluetooth"
                        : c.hasTransport(NetworkCapabilities.TRANSPORT_USB) ? "Cavo USB"
                        : "Altra rete";
                boolean net = c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                if (sb.length() > 0) sb.append(" \u00b7 ");
                sb.append(name).append(net ? " (con internet)" : " (senza internet)");
            }
        } catch (Exception ignored) {
        }
        return sb.length() == 0 ? "Nessuna connessione" : sb.toString();
    }

    // ---------------------------------------------------------------- rete

    /** Restituisce la rete Wi-Fi (quella della fotocamera), anche se senza internet. */
    public Network wifiNetwork() {
        Network kept = keptWifi;
        if (kept != null) return kept;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    return n;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "wifiNetwork", e);
        }
        return null;
    }

    public HttpURLConnection open(String url) throws IOException {
        Network n = wifiNetwork();
        URL u = new URL(url);
        if (n != null) return (HttpURLConnection) n.openConnection(u);
        return (HttpURLConnection) u.openConnection();
    }

    // ---------------------------------------------------------------- stato

    public JSONObject status() {
        JSONObject o = new JSONObject();
        try {
            o.put("connected", endpoint != null);
            o.put("connecting", connecting);
            o.put("endpoint", endpoint == null ? "" : endpoint);
            o.put("liveview", liveRunning && latestFrame != null);
            o.put("wifi", wifiNetwork() != null);
            o.put("frames", frameCount);
            o.put("error", lastError);
            o.put("networks", describeNetworks());
        } catch (Exception ignored) {
        }
        return o;
    }

    public byte[] getLatestFrame() {
        return latestFrame;
    }

    // ---------------------------------------------------------------- collegamento

    /** Trova la fotocamera, la mette in modalita' scatto e avvia l'anteprima dal vivo. */
    public synchronized JSONObject connect() {
        connecting = true;
        lastError = "";
        try {
            stopLiveview();
            endpoint = null;

            String found = discover();
            if (found == null) {
                for (String e : FALLBACK_ENDPOINTS) {
                    if (ping(e)) {
                        found = e;
                        break;
                    }
                }
            }
            if (found == null) {
                lastError = "Fotocamera non trovata. Il tablet e' collegato al Wi-Fi DIRECT-... della macchina?";
                return status();
            }
            endpoint = found;

            // Alcune Sony (serie A7) vogliono startRecMode prima di scattare
            JSONObject apis = call("getAvailableApiList", new JSONArray());
            String list = apis.toString();
            if (list.contains("startRecMode")) {
                call("startRecMode", new JSONArray());
                Thread.sleep(2500);
            }
            safeCall("setShootMode", new JSONArray().put("still"));
            safeCall("setPostviewImageSize", new JSONArray().put("2M"));

            startLiveview();
        } catch (Exception e) {
            lastError = "Errore di collegamento: " + e.getMessage();
            Log.w(TAG, "connect", e);
        } finally {
            connecting = false;
        }
        return status();
    }

    private boolean ping(String ep) {
        try {
            JSONObject r = callAt(ep, "getVersions", new JSONArray(), "1.0", 3000);
            return r.has("result");
        } catch (Exception e) {
            return false;
        }
    }

    /** Ricerca SSDP della fotocamera sulla rete Wi-Fi. */
    private String discover() {
        WifiManager.MulticastLock lock = null;
        DatagramSocket socket = null;
        try {
            WifiManager wm = (WifiManager) context.getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                lock = wm.createMulticastLock("photobooth-ssdp");
                lock.setReferenceCounted(false);
                lock.acquire();
            }
            socket = new DatagramSocket();
            Network n = wifiNetwork();
            if (n != null) n.bindSocket(socket);
            socket.setSoTimeout(1500);

            String msg = "M-SEARCH * HTTP/1.1\r\n" +
                    "HOST: 239.255.255.250:1900\r\n" +
                    "MAN: \"ssdp:discover\"\r\n" +
                    "MX: 1\r\n" +
                    "ST: urn:schemas-sony-com:service:ScalarWebAPI:1\r\n\r\n";
            byte[] data = msg.getBytes(StandardCharsets.US_ASCII);
            InetAddress group = InetAddress.getByName("239.255.255.250");

            for (int attempt = 0; attempt < 3; attempt++) {
                socket.send(new DatagramPacket(data, data.length, group, 1900));
                long end = System.currentTimeMillis() + 2000;
                while (System.currentTimeMillis() < end) {
                    byte[] buf = new byte[2048];
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    try {
                        socket.receive(p);
                    } catch (SocketTimeoutException t) {
                        break;
                    }
                    String reply = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                    Matcher m = Pattern.compile("(?im)^LOCATION:\\s*(\\S+)").matcher(reply);
                    if (m.find()) {
                        String ep = endpointFromDescription(m.group(1));
                        if (ep != null) return ep;
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "discover", e);
        } finally {
            if (socket != null) socket.close();
            if (lock != null) {
                try {
                    lock.release();
                } catch (Exception ignored) {
                }
            }
        }
        return null;
    }

    private String endpointFromDescription(String location) {
        try {
            String xml = new String(httpGet(location, 5000), StandardCharsets.UTF_8);
            Matcher block = Pattern.compile("(?s)<av:X_ScalarWebAPI_Service>(.*?)</av:X_ScalarWebAPI_Service>").matcher(xml);
            while (block.find()) {
                String b = block.group(1);
                if (b.contains("<av:X_ScalarWebAPI_ServiceType>camera<")) {
                    Matcher u = Pattern.compile("<av:X_ScalarWebAPI_ActionList_URL>\\s*(\\S+?)\\s*</").matcher(b);
                    if (u.find()) {
                        String base = u.group(1);
                        if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
                        return base + "/camera";
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "description", e);
        }
        return null;
    }

    // ---------------------------------------------------------------- chiamate API

    public JSONObject call(String method, JSONArray params) throws Exception {
        return call(method, params, "1.0");
    }

    public JSONObject call(String method, JSONArray params, String version) throws Exception {
        String ep = endpoint;
        if (ep == null) throw new IOException("Fotocamera non collegata");
        return callAt(ep, method, params, version, 35000);
    }

    private void safeCall(String method, JSONArray params) {
        try {
            call(method, params);
        } catch (Exception e) {
            Log.i(TAG, method + " non disponibile: " + e.getMessage());
        }
    }

    private JSONObject callAt(String ep, String method, JSONArray params, String version, int timeout) throws Exception {
        JSONObject req = new JSONObject();
        req.put("method", method);
        req.put("params", params);
        req.put("id", nextId());
        req.put("version", version);

        HttpURLConnection c = open(ep);
        c.setConnectTimeout(Math.min(timeout, 5000));
        c.setReadTimeout(timeout);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        byte[] body = req.toString().getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(body.length);
        try (OutputStream os = c.getOutputStream()) {
            os.write(body);
        }
        try (InputStream is = c.getInputStream()) {
            return new JSONObject(new String(readAll(is), StandardCharsets.UTF_8));
        } finally {
            c.disconnect();
        }
    }

    private synchronized int nextId() {
        return requestId++;
    }

    // ---------------------------------------------------------------- scatto

    /** Scatta e restituisce l'indirizzo della foto (postview). */
    public String takePicture() throws Exception {
        JSONObject r = call("actTakePicture", new JSONArray());
        for (int i = 0; i < 10 && r.has("error"); i++) {
            int code = r.getJSONArray("error").optInt(0);
            if (code == 40403) { // scatto ancora in corso
                r = call("awaitTakePicture", new JSONArray());
            } else {
                throw new IOException("La fotocamera ha risposto con errore " + code
                        + " (" + r.getJSONArray("error").optString(1) + ")");
            }
        }
        if (!r.has("result")) throw new IOException("Risposta inattesa: " + r);
        return r.getJSONArray("result").getJSONArray(0).getString(0);
    }

    public byte[] httpGet(String url, int timeout) throws IOException {
        HttpURLConnection c = open(url);
        c.setConnectTimeout(Math.min(timeout, 5000));
        c.setReadTimeout(timeout);
        try (InputStream is = c.getInputStream()) {
            return readAll(is);
        } finally {
            c.disconnect();
        }
    }

    // ---------------------------------------------------------------- anteprima dal vivo

    private void startLiveview() throws Exception {
        JSONObject r = call("startLiveview", new JSONArray());
        if (!r.has("result")) throw new IOException("Anteprima non disponibile: " + r);
        liveviewUrl = r.getJSONArray("result").getString(0);
        liveRunning = true;
        final int gen = ++liveGen;
        liveThread = new Thread(() -> liveLoop(gen), "liveview");
        liveThread.start();
    }

    public void stopLiveview() {
        liveRunning = false;
        liveGen++;
        if (liveThread != null) liveThread.interrupt();
        liveThread = null;
        latestFrame = null;
    }

    private void liveLoop(int gen) {
        while (liveRunning && gen == liveGen) {
            HttpURLConnection c = null;
            try {
                c = open(liveviewUrl);
                c.setConnectTimeout(5000);
                c.setReadTimeout(10000);
                InputStream is = c.getInputStream();
                byte[] common = new byte[8];
                byte[] payload = new byte[128];
                while (liveRunning && gen == liveGen) {
                    readFully(is, common);
                    if ((common[0] & 0xFF) != 0xFF) throw new IOException("flusso fuori sincrono");
                    int type = common[1] & 0xFF;
                    readFully(is, payload);
                    if ((payload[0] & 0xFF) != 0x24 || (payload[1] & 0xFF) != 0x35
                            || (payload[2] & 0xFF) != 0x68 || (payload[3] & 0xFF) != 0x79) {
                        throw new IOException("intestazione anteprima non valida");
                    }
                    int size = ((payload[4] & 0xFF) << 16) | ((payload[5] & 0xFF) << 8) | (payload[6] & 0xFF);
                    int padding = payload[7] & 0xFF;
                    byte[] data = new byte[size];
                    readFully(is, data);
                    if (padding > 0) readFully(is, new byte[padding]);
                    if (type == 0x01 && gen == liveGen) {
                        latestFrame = data;
                        frameCount++;
                    }
                }
            } catch (Exception e) {
                if (!liveRunning || gen != liveGen) break;
                Log.w(TAG, "liveview interrotta, riprovo", e);
                latestFrame = null;
                try {
                    Thread.sleep(1500);
                    // dopo uno scatto alcune fotocamere chiudono il flusso: lo riapriamo
                    JSONObject r = call("startLiveview", new JSONArray());
                    if (r.has("result")) liveviewUrl = r.getJSONArray("result").getString(0);
                } catch (InterruptedException ie) {
                    break;
                } catch (Exception ignored) {
                }
            } finally {
                if (c != null) c.disconnect();
            }
        }
    }

    // ---------------------------------------------------------------- utilita'

    static void readFully(InputStream is, byte[] buf) throws IOException {
        int off = 0;
        while (off < buf.length) {
            int n = is.read(buf, off, buf.length - off);
            if (n < 0) throw new EOFException();
            off += n;
        }
    }

    static byte[] readAll(InputStream is) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        return bos.toByteArray();
    }
}

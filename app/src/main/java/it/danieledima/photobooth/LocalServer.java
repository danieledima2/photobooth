package it.danieledima.photobooth;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Piccolo server web interno (solo sul tablet, indirizzo 127.0.0.1).
 * Serve l'interfaccia e fa da ponte verso la fotocamera.
 */
public class LocalServer {
    private static final String TAG = "LocalServer";
    public static final int PORT = 8765;

    public interface Host {
        void exit();

        void pickFolder();
    }

    private final Context context;
    private final SonyCamera camera;
    private final Host host;
    private final Uploader uploader;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket server;
    private volatile boolean running;

    public LocalServer(Context context, SonyCamera camera, Uploader uploader, Host host) {
        this.context = context.getApplicationContext();
        this.camera = camera;
        this.uploader = uploader;
        this.host = host;
    }

    public void start() throws IOException {
        server = new ServerSocket(PORT, 50, InetAddress.getByName("127.0.0.1"));
        server.setReuseAddress(true);
        running = true;
        Thread t = new Thread(() -> {
            while (running) {
                try {
                    Socket s = server.accept();
                    pool.execute(() -> handle(s));
                } catch (IOException e) {
                    if (running) Log.w(TAG, "accept", e);
                }
            }
        }, "local-server");
        t.start();
    }

    public void stop() {
        running = false;
        try {
            if (server != null) server.close();
        } catch (IOException ignored) {
        }
        pool.shutdownNow();
    }

    // ---------------------------------------------------------------- richieste

    private static class Request {
        String method;
        String path;
        Map<String, String> query = new HashMap<>();
        byte[] body = new byte[0];
    }

    private void handle(Socket s) {
        try (Socket socket = s) {
            socket.setSoTimeout(60000);
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();
            Request req = parse(in);
            if (req == null) return;
            try {
                route(req, out);
            } catch (Exception e) {
                Log.w(TAG, "route " + req.path, e);
                JSONObject err = new JSONObject();
                err.put("ok", false);
                err.put("error", String.valueOf(e.getMessage()));
                send(out, 500, "application/json", err.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            Log.w(TAG, "handle", e);
        }
    }

    private Request parse(InputStream in) throws IOException {
        String line = readLine(in);
        if (line == null || line.isEmpty()) return null;
        String[] parts = line.split(" ");
        if (parts.length < 2) return null;
        Request r = new Request();
        r.method = parts[0];
        String target = parts[1];
        int q = target.indexOf('?');
        r.path = q >= 0 ? target.substring(0, q) : target;
        if (q >= 0) {
            for (String kv : target.substring(q + 1).split("&")) {
                int eq = kv.indexOf('=');
                if (eq > 0) {
                    r.query.put(URLDecoder.decode(kv.substring(0, eq), "UTF-8"),
                            URLDecoder.decode(kv.substring(eq + 1), "UTF-8"));
                }
            }
        }
        int contentLength = 0;
        String h;
        while ((h = readLine(in)) != null && !h.isEmpty()) {
            int c = h.indexOf(':');
            if (c > 0 && h.substring(0, c).trim().equalsIgnoreCase("Content-Length")) {
                contentLength = Integer.parseInt(h.substring(c + 1).trim());
            }
        }
        if (contentLength > 0) {
            r.body = new byte[contentLength];
            SonyCamera.readFully(in, r.body);
        }
        return r;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) >= 0) {
            if (b == '\n') break;
            if (b != '\r') bos.write(b);
        }
        if (b < 0 && bos.size() == 0) return null;
        return bos.toString("UTF-8");
    }

    // ---------------------------------------------------------------- instradamento

    private void route(Request req, OutputStream out) throws Exception {
        String p = req.path;

        if (p.equals("/api/status")) {
            JSONObject st = camera.status();
            st.put("version", appVersion());
            sendJson(out, st);

        } else if (p.equals("/api/connect")) {
            sendJson(out, camera.connect());

        } else if (p.equals("/api/live.jpg")) {
            byte[] f = camera.getLatestFrame();
            if (f == null) send(out, 204, "image/jpeg", new byte[0]);
            else send(out, 200, "image/jpeg", f);

        } else if (p.equals("/api/shoot")) {
            String url = camera.takePicture();
            byte[] img = camera.httpGet(url, 30000);
            send(out, 200, "image/jpeg", img);

        } else if (p.equals("/api/camera")) {
            // chiamata libera all'API Sony (per prove)
            JSONObject in = new JSONObject(new String(req.body, StandardCharsets.UTF_8));
            JSONObject r = camera.call(in.getString("method"),
                    in.optJSONArray("params") == null ? new JSONArray() : in.getJSONArray("params"),
                    in.optString("version", "1.0"));
            sendJson(out, r);

        } else if (p.equals("/api/save")) {
            String name = savePhoto(req.body);
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("name", name);
            String id = req.query.get("id");
            if (id != null && !id.isEmpty()) {
                uploader.enqueue(id, req.body);
                o.put("queued", true);
            }
            sendJson(out, o);

        } else if (p.equals("/api/config")) {
            if (req.method.equals("POST")) {
                uploader.setConfig(new JSONObject(new String(req.body, StandardCharsets.UTF_8)));
            }
            sendJson(out, uploader.status());

        } else if (p.equals("/api/queue")) {
            if (req.method.equals("POST")) uploader.kick();
            sendJson(out, uploader.status());

        } else if (p.equals("/api/folder")) {
            if (req.method.equals("DELETE")) {
                uploader.prefs().edit().remove("folder").apply();
            }
            JSONObject o = new JSONObject();
            String f = uploader.prefs().getString("folder", "");
            o.put("custom", !f.isEmpty());
            o.put("name", f.isEmpty() ? "Galleria → Pictures/Photobooth" : folderLabel(f));
            sendJson(out, o);

        } else if (p.equals("/api/pickfolder")) {
            if (host != null) host.pickFolder();
            sendJson(out, new JSONObject().put("ok", true));

        } else if (p.equals("/api/frame")) {
            String q = req.query.get("type");
            String type = "strip".equals(q) ? "strip" : "logo".equals(q) ? "logo" : "single";
            File f = new File(context.getFilesDir(), "cornice-" + type + ".png");
            if (req.method.equals("POST")) {
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(req.body);
                }
                sendJson(out, new JSONObject().put("ok", true));
            } else if (req.method.equals("DELETE")) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
                sendJson(out, new JSONObject().put("ok", true));
            } else if (f.exists()) {
                send(out, 200, "image/png", readFile(f));
            } else {
                send(out, 404, "text/plain", "nessuna cornice".getBytes(StandardCharsets.UTF_8));
            }

        } else if (p.equals("/api/exit")) {
            sendJson(out, new JSONObject().put("ok", true));
            if (host != null) host.exit();

        } else {
            serveAsset(p, out);
        }
    }

    // ---------------------------------------------------------------- salvataggio foto

    private String appVersion() {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    private String folderLabel(String uri) {
        try {
            String doc = DocumentsContract.getTreeDocumentId(Uri.parse(uri));
            int c = doc.indexOf(':');
            String vol = c > 0 ? doc.substring(0, c) : "";
            String path = c >= 0 ? doc.substring(c + 1) : doc;
            String where = "primary".equals(vol) ? "Memoria interna" : "Scheda SD";
            return path.isEmpty() ? where : where + " → " + path;
        } catch (Exception e) {
            return "Cartella scelta";
        }
    }

    private String savePhoto(byte[] jpeg) throws IOException {
        String name = "Photobooth_" + new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.ITALY).format(new Date()) + ".jpg";
        String folder = uploader.prefs().getString("folder", "");
        if (!folder.isEmpty()) {
            try {
                ContentResolver cr = context.getContentResolver();
                Uri tree = Uri.parse(folder);
                Uri dir = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
                Uri file = DocumentsContract.createDocument(cr, dir, "image/jpeg", name);
                if (file == null) throw new IOException("cartella non scrivibile");
                try (OutputStream os = cr.openOutputStream(file)) {
                    if (os == null) throw new IOException("cartella non scrivibile");
                    os.write(jpeg);
                }
                return name;
            } catch (Exception e) {
                Log.w(TAG, "cartella scelta non disponibile, salvo in galleria", e);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver cr = context.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Images.Media.DISPLAY_NAME, name);
            v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Photobooth");
            Uri uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("Impossibile salvare nella galleria");
            try (OutputStream os = cr.openOutputStream(uri)) {
                if (os == null) throw new IOException("Impossibile scrivere la foto");
                os.write(jpeg);
            }
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Photobooth");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            File f = new File(dir, name);
            try (FileOutputStream fos = new FileOutputStream(f)) {
                fos.write(jpeg);
            }
        }
        return name;
    }

    // ---------------------------------------------------------------- file dell'interfaccia

    private void serveAsset(String path, OutputStream out) throws IOException {
        if (path.equals("/") || path.isEmpty()) path = "/index.html";
        if (path.contains("..")) {
            send(out, 403, "text/plain", new byte[0]);
            return;
        }
        try (InputStream is = context.getAssets().open("www" + path)) {
            send(out, 200, mime(path), SonyCamera.readAll(is));
        } catch (IOException e) {
            send(out, 404, "text/plain", "non trovato".getBytes(StandardCharsets.UTF_8));
        }
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg")) return "image/jpeg";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".wav")) return "audio/wav";
        return "application/octet-stream";
    }

    private static byte[] readFile(File f) throws IOException {
        try (FileInputStream fis = new FileInputStream(f)) {
            return SonyCamera.readAll(fis);
        }
    }

    private static void sendJson(OutputStream out, JSONObject o) throws IOException {
        send(out, 200, "application/json; charset=utf-8", o.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static void send(OutputStream out, int code, String type, byte[] body) throws IOException {
        String status;
        switch (code) {
            case 200: status = "OK"; break;
            case 204: status = "No Content"; break;
            case 403: status = "Forbidden"; break;
            case 404: status = "Not Found"; break;
            default: status = "Error";
        }
        String head = "HTTP/1.1 " + code + " " + status + "\r\n" +
                "Content-Type: " + type + "\r\n" +
                "Content-Length: " + body.length + "\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }
}

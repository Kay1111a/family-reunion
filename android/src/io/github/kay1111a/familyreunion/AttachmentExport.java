package io.github.kay1111a.familyreunion;

import android.net.Uri;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Stages exports privately until the user chooses a document in Android's picker. */
public final class AttachmentExport {
    static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private final MainActivity owner;
    private File file;
    private FileOutputStream stream;
    private String name, type;
    private long expected, written;
    private boolean waiting;

    AttachmentExport(MainActivity owner) { this.owner = owner; }

    @JavascriptInterface public synchronized boolean begin(String suggested, String mime, long size) {
        if (file != null || suggested == null || mime == null || size < 1 || size > 256L * 1024 * 1024)
            return false;
        String extension;
        if ("image/svg+xml".equals(mime)) extension = ".svg";
        else if ("image/png".equals(mime)) extension = ".png";
        else if (XLSX.equals(mime)) extension = ".xlsx";
        else return false;
        name = suggested.replaceAll("[\\p{Cntrl}/\\\\]", "_").trim();
        if (name.isEmpty() || name.length() > 180 || !name.toLowerCase(java.util.Locale.ROOT).endsWith(extension))
            name = "Family-Reunion" + extension;
        try {
            file = File.createTempFile("reunion-", ".part", owner.getCacheDir());
            stream = new FileOutputStream(file);
            type = mime; expected = size; written = 0;
            return true;
        } catch (IOException e) { close(); return false; }
    }
    @JavascriptInterface public synchronized boolean append(String encoded) {
        if (stream == null || encoded == null || encoded.length() > 65536) return false;
        try {
            byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
            if (written + bytes.length > expected) { close(); return false; }
            stream.write(bytes); written += bytes.length;
            return true;
        } catch (IllegalArgumentException | IOException e) { close(); return false; }
    }
    @JavascriptInterface public synchronized void discard() { if (!waiting) close(); }
    @JavascriptInterface public synchronized boolean choose() {
        if (stream == null || written != expected || waiting) return false;
        try { stream.close(); stream = null; } catch (IOException e) { close(); return false; }
        waiting = true;
        final String title = name, mime = type;
        owner.runOnUiThread(() -> owner.chooseDestination(title, mime));
        return true;
    }
    synchronized void writeTo(Uri target) {
        if (!waiting || file == null) return;
        if (target == null) { complete("cancel"); return; }
        final File staged = file;
        new Thread(() -> {
            String result = "saved";
            try (FileInputStream src = new FileInputStream(staged);
                 OutputStream dest = owner.getContentResolver().openOutputStream(target, "wt")) {
                if (dest == null) throw new IOException();
                byte[] buffer = new byte[32768]; int count;
                while ((count = src.read(buffer)) != -1) dest.write(buffer, 0, count);
            } catch (IOException | RuntimeException e) { result = "Android could not save this file."; }
            complete(result);
        }, "reunion-document").start();
    }
    synchronized void complete(String result) {
        close();
        owner.runOnUiThread(() -> owner.notifyExport(result));
    }
    synchronized void close() {
        if (stream != null) try { stream.close(); } catch (IOException ignored) { }
        stream = null;
        if (file != null) file.delete();
        file = null; waiting = false;
    }
}

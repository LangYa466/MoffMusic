package io.langya.moffmusic;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.file.*;
import java.security.*;
import java.util.concurrent.CompletableFuture;
import java.util.zip.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Log;

final class RuntimeHost {
    record Endpoint(String origin, String key) {}

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "MoffMusic.account";
    private static final int NONCE_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int NODE_STACK_BYTES = 8 * 1024 * 1024;
    private static CompletableFuture<Endpoint> server;
    static Runnable onAccountChanged;

    private static native int start(String script, String home, String cache);

    static synchronized CompletableFuture<Endpoint> launch(Context context) {
        if (server != null && !server.isCompletedExceptionally()) return server;
        server = new CompletableFuture<>();
        new Thread(null, () -> {
            try {
                File home = context.getNoBackupFilesDir();
                File entry = unpack(context, home);
                System.loadLibrary("moff");
                int status = start(entry.getPath(), home.getPath(), context.getCacheDir().getPath());
                throw new IOException("Local service exited: " + status);
            } catch (Exception | LinkageError failure) {
                Log.e("MoffMusic", "Local service unavailable", failure);
                server.completeExceptionally(failure);
            }
        }, "MoffMusic-Node", NODE_STACK_BYTES).start();
        return server;
    }

    private static File unpack(Context context, File home) throws IOException {
        File app = new File(home, "server");
        File entry = new File(app, "start.mjs");
        String version;
        try (ZipFile apk = new ZipFile(context.getApplicationInfo().sourceDir)) {
            version = Long.toHexString(apk.getEntry("assets/server.zip").getCrc());
        }
        File complete = new File(app, ".ready-" + version);
        if (complete.exists() && entry.isFile()) return entry;
        if (app.exists()) removeBundle(app);
        Path root = app.toPath();
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(context.getAssets().open("server.zip")))) {
            for (ZipEntry item; (item = zip.getNextEntry()) != null; ) {
                Path target = root.resolve(item.getName()).normalize();
                if (!target.startsWith(root)) throw new IOException("Invalid bundle path");
                if (item.isDirectory()) continue;
                Files.createDirectories(target.getParent());
                Files.copy(zip, target);
            }
        }
        Files.createFile(complete.toPath());
        return entry;
    }

    private static void removeBundle(File file) throws IOException {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeBundle(child);
        Files.delete(file.toPath());
    }

    private static void ready(int port, String key) {
        server.complete(new Endpoint("http://127.0.0.1:" + port, key));
    }

    private static void changed() {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (onAccountChanged != null) onAccountChanged.run();
        });
    }

    static byte[] crypt(byte[] data, boolean encrypt) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        Key key = store.getKey(ALIAS, null);
        if (key == null && encrypt) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
            generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build());
            key = generator.generateKey();
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        if (encrypt) {
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] ciphertext = cipher.doFinal(data);
            return ByteBuffer.allocate(NONCE_BYTES + ciphertext.length).put(cipher.getIV()).put(ciphertext).array();
        }
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, data, 0, NONCE_BYTES));
        return cipher.doFinal(data, NONCE_BYTES, data.length - NONCE_BYTES);
    }
}

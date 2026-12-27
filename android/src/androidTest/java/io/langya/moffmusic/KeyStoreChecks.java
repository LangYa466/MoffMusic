package io.langya.moffmusic;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import javax.crypto.AEADBadTagException;

import android.app.Activity;
import android.app.Instrumentation;
import android.os.Bundle;

public final class KeyStoreChecks extends Instrumentation {
    private boolean restore;

    @Override public void onCreate(Bundle arguments) {
        restore = "restore".equals(arguments.getString("phase"));
        start();
    }

    @Override public void onStart() {
        var result = new Bundle();
        try {
            Path path = getTargetContext().getCacheDir().toPath().resolve("keystore-fixture");
            byte[] original = "機密測試資料 / device storage".getBytes(StandardCharsets.UTF_8);
            if (restore) {
                byte[] sealed = Files.readAllBytes(path);
                Files.delete(path);
                if (!Arrays.equals(original, RuntimeHost.crypt(sealed, false))) throw new AssertionError("Wrong data");
                sealed[sealed.length - 1] ^= 1;
                try {
                    RuntimeHost.crypt(sealed, false);
                    throw new AssertionError("Invalid data accepted");
                } catch (AEADBadTagException expected) {
                    result.putString("storage", "restored");
                }
            } else {
                byte[] first = RuntimeHost.crypt(original, true);
                if (Arrays.equals(first, original) || Arrays.equals(first, RuntimeHost.crypt(original, true))) {
                    throw new AssertionError("Missing randomized encryption");
                }
                Files.write(path, first);
                result.putString("storage", "saved");
            }
            finish(Activity.RESULT_OK, result);
        } catch (Exception | AssertionError error) {
            result.putString("failure", error.toString());
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}

// SPDX-License-Identifier: GPL-3.0-or-later
package com.streetwriters.notesnook;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Base64;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.goterl.lazysodium.LazySodiumAndroid;
import com.goterl.lazysodium.SodiumAndroid;
import com.goterl.lazysodium.interfaces.Box;
import com.goterl.lazysodium.interfaces.PwHash;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.ChecksumException;
import com.google.zxing.DecodeHintType;
import com.google.zxing.FormatException;
import com.google.zxing.NotFoundException;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;

/**
 * Windnotes QR pairing primitive. Holds one short-lived ephemeral X25519
 * keypair per pairing session (secret never leaves native memory, single
 * active session), seals/opens libsodium sealed boxes, and decodes QR codes
 * from a local photo without Google Play Services.
 */
public final class WindnotesPairingModule extends ReactContextBaseJavaModule {
    private static final int MAX_IMAGE_DIMENSION = 2048;
    private static final int SESSION_ID_BYTES = 16;

    private final ScheduledExecutorService io = Executors.newSingleThreadScheduledExecutor();
    private final LazySodiumAndroid sodium = new LazySodiumAndroid(new SodiumAndroid());
    private final SecureRandom random = new SecureRandom();
    private volatile byte[] sessionSecretKey;
    private volatile byte[] sessionPublicKey;

    public WindnotesPairingModule(ReactApplicationContext context) { super(context); }

    @Override public String getName() { return "WindnotesPairing"; }

    @ReactMethod public void deriveVaultKey(String passphrase, String saltBase64, Promise promise) {
        io.execute(() -> {
            byte[] password = passphrase.getBytes(StandardCharsets.UTF_8);
            byte[] key = new byte[32];
            try {
                byte[] salt = Base64.decode(saltBase64, Base64.NO_WRAP);
                if (password.length == 0 || password.length > 4096 || salt.length != PwHash.ARGON2ID_SALTBYTES)
                    throw new IllegalArgumentException("Invalid vault key derivation input.");
                // Fixed parameters for argon2id-v1. Keep this format readable if defaults change.
                if (!sodium.cryptoPwHash(key, key.length, password, password.length, salt, 3,
                        PwHash.MEMLIMIT_INTERACTIVE, PwHash.Alg.PWHASH_ALG_ARGON2ID13))
                    throw new IllegalStateException("Could not derive the vault wrapping key.");
                promise.resolve(Base64.encodeToString(key, Base64.NO_WRAP));
            } catch (Exception error) {
                promise.reject("WINDNOTES_KDF", error.getMessage(), error);
            } finally {
                Arrays.fill(password, (byte) 0);
                Arrays.fill(key, (byte) 0);
            }
        });
    }

    @ReactMethod public void createSession(double ttlSeconds, Promise promise) {
        io.execute(() -> {
            try {
                if (!Double.isFinite(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 900)
                    throw new IllegalArgumentException("Invalid pairing session duration.");
                byte[] publicKey = new byte[Box.PUBLICKEYBYTES];
                byte[] secretKey = new byte[Box.SECRETKEYBYTES];
                if (!sodium.cryptoBoxKeypair(publicKey, secretKey))
                    throw new IllegalStateException("Could not generate the pairing keys.");
                byte[] previousSecret = sessionSecretKey;
                sessionSecretKey = secretKey;
                sessionPublicKey = publicKey;
                if (previousSecret != null) java.util.Arrays.fill(previousSecret, (byte) 0);
                byte[] sessionId = new byte[SESSION_ID_BYTES];
                random.nextBytes(sessionId);
                WritableMap session = Arguments.createMap();
                session.putString("sessionId", toHex(sessionId));
                session.putString("publicKey", Base64.encodeToString(publicKey, Base64.NO_WRAP));
                long ttlMillis = (long) (ttlSeconds * 1000);
                session.putDouble("expiresAt", System.currentTimeMillis() + ttlMillis);
                io.schedule(() -> { if (sessionSecretKey == secretKey) wipeSession(); }, ttlMillis, TimeUnit.MILLISECONDS);
                promise.resolve(session);
            } catch (Exception error) {
                promise.reject("WINDNOTES_PAIRING", error.getMessage(), error);
            }
        });
    }

    @ReactMethod public void sealToPublicKey(String publicKeyBase64, String plaintextBase64, Promise promise) {
        io.execute(() -> {
            try {
                byte[] publicKey = Base64.decode(publicKeyBase64, Base64.NO_WRAP);
                if (publicKey.length != Box.PUBLICKEYBYTES) throw new IllegalArgumentException("Invalid pairing request.");
                byte[] message = Base64.decode(plaintextBase64, Base64.NO_WRAP);
                byte[] cipher = new byte[Box.SEALBYTES + message.length];
                if (!sodium.cryptoBoxSeal(cipher, message, message.length, publicKey))
                    throw new IllegalStateException("Could not encrypt the pairing response.");
                promise.resolve(Base64.encodeToString(cipher, Base64.NO_WRAP));
            } catch (Exception error) {
                promise.reject("WINDNOTES_PAIRING", error.getMessage(), error);
            }
        });
    }

    @ReactMethod public void sealOpenWithSession(String sealedBase64, Promise promise) {
        io.execute(() -> {
            try {
                byte[] secretKey = sessionSecretKey;
                byte[] publicKey = sessionPublicKey;
                if (secretKey == null || publicKey == null) throw new IllegalStateException("No active pairing session. Start pairing again.");
                byte[] cipher = Base64.decode(sealedBase64, Base64.NO_WRAP);
                if (cipher.length <= Box.SEALBYTES) throw new IllegalArgumentException("The scanned code is not a valid pairing response.");
                byte[] message = new byte[cipher.length - Box.SEALBYTES];
                if (!sodium.cryptoBoxSealOpen(message, cipher, cipher.length, publicKey, secretKey))
                    throw new IllegalStateException("The scanned pairing response is invalid or was meant for a different device.");
                promise.resolve(Base64.encodeToString(message, Base64.NO_WRAP));
            } catch (Exception error) {
                promise.reject("WINDNOTES_PAIRING", error.getMessage(), error);
            }
        });
    }

    @ReactMethod public void destroySession(Promise promise) {
        io.execute(() -> {
            wipeSession();
            promise.resolve(null);
        });
    }

    private void wipeSession() {
        byte[] secret = sessionSecretKey;
        sessionSecretKey = null;
        sessionPublicKey = null;
        if (secret != null) java.util.Arrays.fill(secret, (byte) 0);
    }

    private static String toHex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) builder.append(String.format("%02x", value));
        return builder.toString();
    }

    /** Decodes all QR payloads from a local image (bounded attempts, no Play Services). */
    @ReactMethod public void decodeImageQr(String uri, Promise promise) {
        io.execute(() -> {
            try {
                Bitmap bitmap = loadBitmap(Uri.parse(uri));
                if (bitmap == null) throw new IllegalArgumentException("Could not read the scanned image.");
                JSONArray results = new JSONArray();
                Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
                hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
                for (int scale = 0; scale < 3 && results.length() == 0; scale++) {
                    Bitmap variant = scale == 0 ? bitmap : scaleBitmap(bitmap, scale);
                    if (variant == null) continue;
                    try {
                        for (int rotation = 0; rotation < 4 && results.length() == 0; rotation++) {
                            Bitmap rotated = rotation == 0 ? variant : rotateBitmap(variant, rotation * 90);
                            try {
                                String text = decodeQr(rotated, hints);
                                if (text != null && text.length() <= 4096) results.put(text);
                            } catch (NotFoundException | ChecksumException | FormatException ignored) {
                                // Try the next rotation or scale.
                            } finally {
                                if (rotated != variant) rotated.recycle();
                            }
                        }
                    } finally {
                        if (variant != bitmap) variant.recycle();
                    }
                }
                bitmap.recycle();
                if (results.length() == 0) throw NotFoundException.getNotFoundInstance();
                promise.resolve(results.toString());
            } catch (NotFoundException error) {
                promise.reject("WINDNOTES_QR_NOT_FOUND", "No QR code found in the scanned image. Retake the photo with the code filling the frame.", error);
            } catch (Exception error) {
                promise.reject("WINDNOTES_PAIRING", error.getMessage(), error);
            }
        });
    }

    private static String decodeQr(Bitmap bitmap, Map<DecodeHintType, Object> hints)
        throws NotFoundException, ChecksumException, FormatException {
        int[] pixels = new int[bitmap.getWidth() * bitmap.getHeight()];
        bitmap.getPixels(pixels, 0, bitmap.getWidth(), 0, 0, bitmap.getWidth(), bitmap.getHeight());
        com.google.zxing.RGBLuminanceSource source = new com.google.zxing.RGBLuminanceSource(
            bitmap.getWidth(), bitmap.getHeight(), pixels);
        Result result = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)), hints);
        return result.getText();
    }

    private Bitmap loadBitmap(Uri uri) throws Exception {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream input = open(uri)) {
            if (input == null) return null;
            BitmapFactory.decodeStream(input, null, bounds);
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        BitmapFactory.Options options = new BitmapFactory.Options();
        int sample = 1;
        while (Math.max(bounds.outWidth, bounds.outHeight) / sample > MAX_IMAGE_DIMENSION) sample *= 2;
        options.inSampleSize = sample;
        try (InputStream input = open(uri)) {
            if (input == null) return null;
            return BitmapFactory.decodeStream(input, null, options);
        }
    }

    private InputStream open(Uri uri) throws Exception {
        if (uri.getScheme() == null) uri = Uri.fromFile(new java.io.File(uri.toString()));
        if (!"file".equals(uri.getScheme()) && !"content".equals(uri.getScheme()))
            throw new IllegalArgumentException("Expected a local camera image.");
        return getReactApplicationContext().getContentResolver().openInputStream(uri);
    }

    private static Bitmap scaleBitmap(Bitmap source, int level) {
        double factor = level == 1 ? 0.75 : 0.5;
        int width = Math.max(1, (int) (source.getWidth() * factor));
        int height = Math.max(1, (int) (source.getHeight() * factor));
        return Bitmap.createScaledBitmap(source, width, height, true);
    }

    private static Bitmap rotateBitmap(Bitmap source, int degrees) {
        if (degrees == 0) return source;
        android.graphics.Matrix matrix = new android.graphics.Matrix();
        matrix.postRotate(degrees);
        return Bitmap.createBitmap(source, 0, 0, source.getWidth(), source.getHeight(), matrix, true);
    }
}

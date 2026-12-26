package com.dronez.data.auth;

import com.dronez.common.Tokens;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import org.bouncycastle.crypto.generators.SCrypt;

/** {@code scrypt:N:r:p:salt:hash}, the format the console's simulator uses too. */
public final class Passwords {
    public static final String PATTERN = "scrypt:\\d+:\\d+:\\d+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+";
    private static final int N = 16_384;
    private static final int R = 8;
    private static final int P = 1;
    private static final int KEY_LENGTH = 32;
    private static final long MAX_MEMORY = 64L * 1024 * 1024;
    private static final String DUMMY = hash(Tokens.create());

    private Passwords() {}

    public static String hash(String password) {
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        Base64.Encoder b64 = Base64.getEncoder();
        return String.join(":", "scrypt", "" + N, "" + R, "" + P, b64.encodeToString(salt),
                b64.encodeToString(derive(password, salt, N, R, P)));
    }

    /** {@code stored} = null takes the same time, so response time does not reveal which accounts exist. */
    public static boolean verify(String password, String stored) {
        String record = stored == null ? DUMMY : stored;
        if (!record.matches(PATTERN)) return false;
        String[] f = record.split(":");
        try {
            byte[] expected = Base64.getDecoder().decode(f[5]);
            int n = Integer.parseInt(f[1]);
            int r = Integer.parseInt(f[2]);
            if (expected.length != KEY_LENGTH || 128L * n * r > MAX_MEMORY) return false;
            byte[] actual = derive(password, Base64.getDecoder().decode(f[4]), n, r, Integer.parseInt(f[3]));
            return MessageDigest.isEqual(actual, expected) && stored != null;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static byte[] derive(String password, byte[] salt, int n, int r, int p) {
        return SCrypt.generate(password.getBytes(StandardCharsets.UTF_8), salt, n, r, p, KEY_LENGTH);
    }
}

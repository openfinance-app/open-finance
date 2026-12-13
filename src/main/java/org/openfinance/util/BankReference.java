package org.openfinance.util;

/** Opaque origin embedded in the existing account-scoped external reference. */
public final class BankReference {
    private static final String PREFIX = "ofb1:";

    private BankReference() {}

    public static String of(String accountHash, String entryHash) {
        return PREFIX + accountHash + ":" + entryHash;
    }

    public static boolean isBank(String value) {
        return value != null
                && value.length() == 134
                && value.startsWith(PREFIX)
                && value.charAt(69) == ':';
    }

    /** File references and IDs from a different provider need normal fuzzy matching. */
    public static boolean comparable(String a, String b) {
        return !isBank(a) && !isBank(b) || isBank(a) && isBank(b) && a.regionMatches(0, b, 0, 70);
    }
}

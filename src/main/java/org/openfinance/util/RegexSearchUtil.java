package org.openfinance.util;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Objects;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

/**
 * Shared helper for keyword search fields that can optionally be treated as a regular expression.
 *
 * <p>Used by every in-memory keyword search (accounts, assets, liabilities, real estate, recurring
 * transactions, transactions, and global search) since sensitive fields are encrypted at rest and
 * cannot be matched at the SQL level.
 */
public final class RegexSearchUtil {

    private static final Pattern MARKS = Pattern.compile("\\p{M}+");
    private static final Pattern GRAPHEME = Pattern.compile("\\X");

    private RegexSearchUtil() {}

    /** Same comparison form as the UI. Never use it to replace a stored name or an exact ID. */
    public static String normalizeSearchText(String text) {
        String decomposed = Normalizer.normalize(text, Normalizer.Form.NFKD);
        return MARKS.matcher(decomposed).replaceAll("").toLowerCase(Locale.ROOT);
    }

    /** Clearing a picker filter should restore all named options. */
    public static Predicate<String> pickerMatcher(String query) {
        return query != null && query.isBlank() ? Objects::nonNull : matcher(query, false);
    }

    /** Prepare the query once when scanning multiple fields or many decrypted records. */
    public static Predicate<String> matcher(String query, boolean regex) {
        if (query == null || query.isEmpty()) return text -> false;
        if (regex) {
            try {
                Pattern pattern = Pattern.compile(query, Pattern.CASE_INSENSITIVE);
                return text -> text != null && pattern.matcher(text).find();
            } catch (PatternSyntaxException e) {
                return text -> false;
            }
        }
        String needle = normalizeSearchText(query).strip();
        return text ->
                !needle.isEmpty() && text != null && normalizeSearchText(text).contains(needle);
    }

    /** Matches individual fields so anchored regexes behave consistently on every surface. */
    public static boolean matchesAny(String query, boolean regex, String... fields) {
        Predicate<String> matches = matcher(query, regex);
        for (String field : fields) {
            if (matches.test(field)) return true;
        }
        return false;
    }

    /**
     * Returns true when {@code text} matches {@code query}.
     *
     * <p>Literal substrings ignore case and accents. In regex mode, {@code query} is compiled as a
     * case-insensitive regular expression and matched anywhere within {@code text} (partial match,
     * like {@link java.util.regex.Matcher#find()}).
     *
     * <p>An invalid regex pattern never matches (returns false) rather than throwing, so a
     * mid-typing/malformed pattern simply yields no results instead of an error.
     *
     * @param text the text to search within (null-safe)
     * @param query the literal substring or regex pattern to search for (null/empty-safe)
     * @param regex whether {@code query} should be treated as a regular expression
     * @return true if {@code text} matches {@code query} under the selected mode
     */
    public static boolean matches(String text, String query, boolean regex) {
        return matcher(query, regex).test(text);
    }

    /** Locate a literal in the original text so snippets keep their accents and context. */
    public static int literalIndexOf(String text, String query) {
        String folded = normalizeSearchText(text);
        int index = folded.indexOf(normalizeSearchText(query));
        if (index < 0 || (folded.length() == text.length() && !MARKS.matcher(text).find())) {
            return index;
        }

        // A decomposed accent or compatibility character can shift the original UTF-16 offsets.
        Matcher characters = GRAPHEME.matcher(text);
        while (characters.find()) {
            index -= normalizeSearchText(characters.group()).length();
            if (index < 0) return characters.start();
        }
        return -1;
    }
}

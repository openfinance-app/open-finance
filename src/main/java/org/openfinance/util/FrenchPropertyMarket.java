package org.openfinance.util;

import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.openfinance.entity.PropertyType;
import org.openfinance.entity.RealEstateProperty;

/** Match locally. A currency or an unqualified five-digit postcode alone cannot identify France. */
public final class FrenchPropertyMarket {
    private FrenchPropertyMarket() {}

    private static final Pattern POSTCODE = Pattern.compile("\\b(\\d{2})\\d{3}\\b");
    private static final Pattern COUNTRY =
            Pattern.compile("(?:^|[\\s,])(?:france(?: métropolitaine)?|fr)\\s*$");
    private static final Pattern TOWN = Pattern.compile("[\\p{L}][\\p{L} '’-]*");
    private static final Pattern STREET =
            Pattern.compile(
                    "\\b(?:rue|chemin|allée|impasse|quai|faubourg|place de|avenue de|boulevard de)\\b");
    private static final Map<String, String> CITIES =
            Map.ofEntries(
                    Map.entry("paris", "75"),
                    Map.entry("lyon", "69"),
                    Map.entry("marseille", "13"),
                    Map.entry("bordeaux", "33"),
                    Map.entry("lille", "59"),
                    Map.entry("nantes", "44"),
                    Map.entry("strasbourg", "67"),
                    Map.entry("montpellier", "34"),
                    Map.entry("toulouse", "31"),
                    Map.entry("nice", "06"),
                    Map.entry("grenoble", "38"),
                    Map.entry("rennes", "35"),
                    Map.entry("aix-en-provence", "13"),
                    Map.entry("versailles", "78"),
                    Map.entry("rouen", "76"));

    public static String series(RealEstateProperty property) {
        if (property.getPropertyType() != PropertyType.RESIDENTIAL
                || property.getAddress() == null
                || !"EUR".equalsIgnoreCase(property.getCurrency())) return null;
        String address = property.getAddress().strip().toLowerCase(Locale.ROOT);
        String locality = COUNTRY.matcher(address).replaceFirst("").replaceAll("[,\\s]+$", "");
        boolean france = COUNTRY.matcher(address).find() && !locality.endsWith(" de");
        Matcher postcode = POSTCODE.matcher(locality);
        String department = postcode.find() ? postcode.group(1) : null;
        // A street such as "rue de Lyon" can be in another city. Use a distinct locality.
        int separator = Math.max(locality.lastIndexOf(','), locality.lastIndexOf('\n'));
        String town = locality.substring(separator + 1).strip();
        if (department != null) {
            String after = locality.substring(postcode.end()).strip();
            town = after.isEmpty() ? POSTCODE.matcher(town).replaceFirst("").strip() : after;
        }
        String city = CITIES.get(town);
        if (city != null && department != null && !department.equals(city)) return null;
        if (!france && city == null) {
            if (department == null
                    || !STREET.matcher(locality.substring(0, postcode.start())).find()
                    || !TOWN.matcher(locality.substring(postcode.end()).strip()).matches())
                return null;
        }
        if (department == null) department = city;
        if (department == null)
            return address.endsWith("métropolitaine") ? "010567058" : "010567118";
        return switch (department) {
            case "75" -> "010567078";
            case "77" -> "010567016";
            case "78" -> "010567022";
            case "91" -> "010567028";
            case "92" -> "010567034";
            case "93" -> "010567040";
            case "94" -> "010567046";
            case "95" -> "010567052";
            case "02", "59", "60", "62", "80" -> "010567124";
            case "01",
                    "03",
                    "07",
                    "15",
                    "26",
                    "38",
                    "42",
                    "43",
                    "63",
                    "69",
                    "73",
                    "74" -> "010567130";
            case "04", "05", "06", "13", "83", "84" -> "010567112";
            case "97" -> postcode.group().matches("97[1234]\\d\\d")
                            && !postcode.group().matches("971(?:33|50)")
                    ? "010567118"
                    : null;
            case "00", "96", "98", "99" -> null;
            default -> "010567072";
        };
    }
}

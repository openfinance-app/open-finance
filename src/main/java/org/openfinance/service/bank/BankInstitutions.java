package org.openfinance.service.bank;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.InstitutionMatch;
import org.openfinance.dto.BankApi.Selection;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.entity.Institution;
import org.openfinance.repository.InstitutionRepository;
import org.openfinance.repository.InstitutionRepository.DirectoryEntry;
import org.openfinance.service.bank.BankState.Remote;

/** One lazy directory per overview or mapping transaction, scoped to the current user. */
@RequiredArgsConstructor
final class BankInstitutions {
    private final InstitutionRepository repository;
    private final Long owner;
    private Map<String, List<InstitutionMatch>> directory;

    InstitutionMatch suggest(BankState state, Remote remote) {
        // Older direct connections stored the selected bank only on the connection.
        // For SimpleFIN that field identifies the bridge, never the underlying bank.
        String name = remote.institutionName();
        if (name == null && state.provider != Provider.SIMPLEFIN) name = state.name;
        if (name == null || name.length() > 200 || name.chars().anyMatch(Character::isISOControl))
            return null;
        String key = normalize(name);
        if (key.isEmpty()) return null;
        String country = state.country;
        List<InstitutionMatch> matches = directory().getOrDefault(key, List.of());
        if (country != null) {
            List<InstitutionMatch> local =
                    matches.stream()
                            .filter(row -> country.equalsIgnoreCase(row.country()))
                            .toList();
            matches =
                    local.isEmpty()
                            ? matches.stream().filter(row -> row.country() == null).toList()
                            : local;
        }
        if (matches.size() == 1) return matches.getFirst();
        return new InstitutionMatch(null, name, country, !matches.isEmpty());
    }

    Long resolve(BankState state, Remote remote, Selection choice) {
        if (choice.skipInstitution()) return null;
        // AccountService validates the visibility of an explicit local selection.
        if (choice.institutionId() != null) return choice.institutionId();
        InstitutionMatch match = suggest(state, remote);
        if (match == null || match.ambiguous()) return null;
        if (match.id() != null) return match.id();
        // No network logo lookup inside the account creation transaction.
        Institution created =
                repository.save(
                        Institution.builder()
                                .name(match.name())
                                .country(match.country())
                                .userId(owner)
                                .isSystem(false)
                                .build());
        remember(created.getId(), created.getName(), created.getCountry());
        return created.getId();
    }

    private Map<String, List<InstitutionMatch>> directory() {
        if (directory == null) {
            directory = new HashMap<>();
            for (DirectoryEntry row : repository.findVisibleDirectory(owner)) {
                remember(row.getId(), row.getName(), row.getCountry());
            }
        }
        return directory;
    }

    private void remember(Long id, String name, String country) {
        directory
                .computeIfAbsent(normalize(name), key -> new ArrayList<>())
                .add(new InstitutionMatch(id, name, country, false));
    }

    private static String normalize(String name) {
        return Normalizer.normalize(name, Normalizer.Form.NFD)
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]", "");
    }
}

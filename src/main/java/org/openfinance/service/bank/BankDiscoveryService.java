package org.openfinance.service.bank;

import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Directory;
import org.openfinance.dto.BankApi.Discovery;
import org.openfinance.dto.BankApi.Listing;
import org.openfinance.dto.BankApi.Lookup;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.repository.BankConnectionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** One provider per request, so a slow directory cannot delay other search results. */
@Service
@RequiredArgsConstructor
@Transactional(propagation = Propagation.NOT_SUPPORTED)
public class BankDiscoveryService {
    private static final Pattern NAME =
            Pattern.compile("[\\p{L}\\p{M}\\p{Nd} .,'’&/+()_#\\-\\[\\]–—]+");
    private static final Pattern IDENTIFIER = Pattern.compile("\\d{9,}|[A-Za-z0-9+/]{40,}|^aHR0c");
    private final BankConnectionRepository connections;
    private final BankVault vault;
    private final EnableBankingConnector enable;
    private final SophtronConnector sophtron;
    private final PublicBankDirectories publicBanks;

    public Discovery find(Long owner, Directory directory, Lookup request) {
        vault.requireKey();
        String term = request.query().strip();
        if (!NAME.matcher(term).matches()
                || term.contains("//")
                || term.codePoints().filter(Character::isLetterOrDigit).limit(2).count() < 2
                || term.codePoints().noneMatch(Character::isLetter)
                || IDENTIFIER.matcher(term).find()) throw new BankSyncException(Code.INVALID_SETUP);
        try {
            return switch (directory) {
                case ENABLE_BANKING -> enable(owner, term, request.country());
                case SOPHTRON -> sophtron(owner, term);
                case LUNCH_FLOW -> publicBanks.lunchFlow(term);
                case BANKSYNC -> publicBanks.bankSync(term);
                case SIMPLEFIN_BRIDGE -> publicBanks.simpleFin(term);
            };
        } catch (BankSyncException error) {
            throw error;
        } catch (RuntimeException error) {
            // Provider response details and URLs can contain the user's search.
            throw new BankSyncException(Code.PROVIDER);
        }
    }

    private Optional<BankState> active(Long owner, Provider provider) {
        return connections
                .findForDiscovery(owner, provider)
                .map(vault::open)
                .filter(state -> state.clientId != null && state.secret != null);
    }

    private Discovery enable(Long owner, String term, String country) {
        Optional<BankState> state = active(owner, Provider.ENABLE_BANKING);
        if (state.isPresent()) {
            try {
                return publicBanks.filterEnable(enable.directory(state.get(), null), term);
            } catch (BankSyncException error) {
                if (error.getCode() != Code.AUTHORIZATION) throw error;
            }
        }
        // The anonymous personal AIS picker requires a country. The signed API does not.
        return publicBanks.enable(term, country);
    }

    private Discovery sophtron(Long owner, String term) {
        Optional<BankState> state = active(owner, Provider.SOPHTRON);
        if (state.isPresent()) {
            try {
                List<Listing> rows =
                        sophtron.search(state.get(), term).stream()
                                .map(bank -> new Listing(bank.name(), null, null, "UNKNOWN", false))
                                .toList();
                return PublicBankDirectories.results(rows, false);
            } catch (BankSyncException error) {
                if (error.getCode() != Code.AUTHORIZATION) throw error;
            }
        }
        return publicBanks.sophtron(term);
    }
}

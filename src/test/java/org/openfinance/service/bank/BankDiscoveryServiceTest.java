package org.openfinance.service.bank;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.util.List;
import java.util.Optional;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.BankApi.Directory;
import org.openfinance.dto.BankApi.Discovery;
import org.openfinance.dto.BankApi.Institution;
import org.openfinance.dto.BankApi.Listing;
import org.openfinance.dto.BankApi.Lookup;
import org.openfinance.entity.BankConnection;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.repository.BankConnectionRepository;

@ExtendWith(MockitoExtension.class)
class BankDiscoveryServiceTest {
    private static final Long OWNER = 41L;
    private static final URI FRENCH =
            URI.create(
                    "https://auth.enablebanking.com/api/aspsps?sandbox=false&country=FR&psu_type=personal&service=AIS");
    @Mock private BankConnectionRepository connections;
    @Mock private BankVault vault;
    @Mock private BankHttp http;
    @Mock private EnableBankingConnector enable;
    @Mock private SophtronConnector sophtron;
    private final ObjectMapper json = new ObjectMapper();
    private BankDiscoveryService service;

    @BeforeEach
    void setUp() {
        service =
                new BankDiscoveryService(
                        connections,
                        vault,
                        enable,
                        sophtron,
                        new PublicBankDirectories(http, json));
    }

    private BankState connected(Provider provider) {
        BankConnection connection = new BankConnection();
        connection.setUserId(OWNER);
        connection.setProvider(provider);
        BankState state = new BankState();
        state.clientId = "app";
        state.secret = "never return";
        when(connections.findForDiscovery(OWNER, provider)).thenReturn(Optional.of(connection));
        when(vault.open(connection)).thenReturn(state);
        return state;
    }

    @Test
    void publicEnableSearchFiltersPersonalBanksLocallyByNameAndCachesTheCountry() {
        when(http.directory(FRENCH))
                .thenReturn(
                        """
            {"aspsps":[{"country":"FR","name":"Épargne","beta":true},{"country":"FR","name":"Autre"}]}
            """);
        Discovery response =
                service.find(OWNER, Directory.ENABLE_BANKING, new Lookup("Epargne", "FR"));
        assertThat(response.limited()).isTrue();
        assertThat(response.banks())
                .containsExactly(new Listing("Épargne", "FR", null, null, true));
        assertThat(service.find(OWNER, Directory.ENABLE_BANKING, new Lookup("autre", "FR")).banks())
                .hasSize(1);
        assertThat(
                        service.find(OWNER, Directory.ENABLE_BANKING, new Lookup("test", null))
                                .limited())
                .isTrue();
        verify(http).directory(FRENCH);
        verifyNoInteractions(enable);
    }

    @Test
    void signedEnableSearchIncludesForeignBanksAndDoesNotExposeDetails() throws Exception {
        BankState state = connected(Provider.ENABLE_BANKING);
        when(enable.directory(state, null))
                .thenReturn(
                        json.readTree(
                                """
            [{"country":"DE","name":"Nordbank","authorization":"private"},{"country":"FR","name":"Other"}]
            """));
        Discovery response =
                service.find(OWNER, Directory.ENABLE_BANKING, new Lookup("Nord", "FR"));
        assertThat(response)
                .isEqualTo(
                        new Discovery(
                                List.of(new Listing("Nordbank", "DE", null, null, false)), false));
        verifyNoInteractions(http);
    }

    @Test
    void unauthorizedCredentialsUseOnlyPublicFallback() {
        BankState state = connected(Provider.ENABLE_BANKING);
        when(enable.directory(state, null)).thenThrow(new BankSyncException(Code.AUTHORIZATION));
        when(http.directory(FRENCH)).thenReturn("{\"aspsps\":[]}");
        assertThat(
                        service.find(OWNER, Directory.ENABLE_BANKING, new Lookup("Bank", "FR"))
                                .limited())
                .isTrue();
        verify(http).directory(FRENCH);
    }

    @Test
    void signedSophtronResultsDropLoginIdentifiersAndDeduplicate() {
        BankState state = connected(Provider.SOPHTRON);
        when(sophtron.search(state, "Nord"))
                .thenReturn(
                        List.of(
                                new Institution("private", "Nord Bank"),
                                new Institution("login2", "Nord Bank")));
        Discovery response = service.find(OWNER, Directory.SOPHTRON, new Lookup("Nord", null));
        assertThat(response.banks())
                .containsExactly(new Listing("Nord Bank", null, null, "UNKNOWN", false));
        verifyNoInteractions(http);
    }

    @Test
    void publicSophtronReadsOnlyBanksAndCachesPublicDirectoryWithoutCredentials() {
        URI catalog =
                URI.create(
                        "https://sophtron.com/supported-institutions/assets/institutions-data.js");
        when(http.directory(catalog))
                .thenReturn(
                        """
            window.SOPHTRON_DIRECTORY={"total":2,"categories":[{"slug":"bank","count":1}],"records":[
            ["private","Épargne","https://login.example.test/account%path","bank"],
            ["ignored","Épargne Insurance","https://insurance.example.test","insurance"]]};
            """);
        Discovery first = service.find(OWNER, Directory.SOPHTRON, new Lookup("Epargne", null));
        assertThat(first.banks())
                .containsExactly(new Listing("Épargne", null, "login.example.test", null, false));
        assertThat(service.find(18L, Directory.SOPHTRON, new Lookup("none", null)).banks())
                .isEmpty();
        verify(http).directory(catalog);
        verify(vault, never()).open(any());
        verifyNoInteractions(sophtron);
    }

    @Test
    void incompletePublicCatalogsAreNotCachedAsEmptyResults() {
        String catalog =
                """
          window.SOPHTRON_DIRECTORY={"total":1,"categories":[{"slug":"bank","count":1}],
            "records":[["private","Harbor","https://harbor.example","bank"]]};
          """
                        .strip();
        when(http.directory(any()))
                .thenReturn(
                        catalog.replace("\"total\":1", "\"total\":2"),
                        catalog + "unexpected",
                        catalog);
        Lookup term = new Lookup("Harbor", null);
        for (int attempt = 0; attempt < 2; attempt++) {
            assertThatThrownBy(() -> service.find(OWNER, Directory.SOPHTRON, term))
                    .hasMessage("INVALID_DATA");
        }
        assertThat(service.find(OWNER, Directory.SOPHTRON, term).banks()).hasSize(1);
    }

    @Test
    void publicLookupNeverTriesAnotherUsersCredentialsOrPausedConnections() {
        when(http.directory(FRENCH)).thenReturn("{\"aspsps\":[]}");
        service.find(18L, Directory.ENABLE_BANKING, new Lookup("Nord", "FR"));
        verify(connections).findForDiscovery(18L, Provider.ENABLE_BANKING);
        verify(vault, never()).open(any());
        verifyNoInteractions(enable);
    }

    @Test
    void lunchFlowUsesPublicSearchAndDistinguishesCountriesFromBroadMarkets() {
        URI url =
                URI.create(
                        "https://www.lunchflow.app/api/public/institutions?search=Caf%C3%A9+%26+Bank");
        when(http.directory(url))
                .thenReturn(
                        """
            {"institutions":[{"name":"Café & Bank [ae2019]","countries":["CA","US"],"raw":{"private":"x"}},
            {"name":"Café & Bank","countries":["FR","UK","GB"]},{"name":"Café Login","countries":null}]}
            """);
        Discovery response =
                service.find(OWNER, Directory.LUNCH_FLOW, new Lookup("Café & Bank", "FR"));
        assertThat(response.banks())
                .containsExactly(
                        new Listing("Café & Bank", null, null, "US_CA", false),
                        new Listing("Café & Bank", "FR", null, null, false),
                        new Listing("Café & Bank", "GB", null, null, false),
                        new Listing("Café Login", null, null, "UNKNOWN", false));
        verifyNoInteractions(connections);
    }

    @Test
    void bankSyncRequiresLiveMarketsAndExcludesTheWaitlist() {
        when(http.directory(
                        URI.create("https://banksync.io/api/banks?page=1&limit=100&search=Open")))
                .thenReturn(
                        """
                {"banks":[{"countryCode":"FR","name":"Open Bank"},{"countryCode":"IS","name":"Open Bank"}],"totalDocs":2}
                """);
        when(http.directory(URI.create("https://banksync.io/banks")))
                .thenReturn(
                        """
               <script>countryAvailability:$R[15]={FR:"live",IS:"waitlist"}</script>
               """);
        Discovery response = service.find(OWNER, Directory.BANKSYNC, new Lookup("Open", null));
        assertThat(response.banks())
                .containsExactly(new Listing("Open Bank", "FR", null, null, false));
        verifyNoInteractions(connections);
    }

    @Test
    void simpleFinReadsOnlySupportedRowsAndChecksTheProvidersTotal() {
        URI query =
                URI.create("https://beta-bridge.simplefin.org/search-institutions?query=Credit");
        String page =
                """
            <div>1 found:</div>
            <div class="result"><img src="https://unused.test"><span class="name">Bank &amp; Credit</span></div>
            <h2>Unsupported institutions</h2><table><tr><td class="name">Other Credit</td></tr></table>
            """;
        when(http.directory(query))
                .thenReturn(
                        page,
                        page.replace("1 found:", "2 found:"),
                        "No institutions found matching that name.");
        Lookup lookup = new Lookup("Credit", null);
        assertThat(service.find(OWNER, Directory.SIMPLEFIN_BRIDGE, lookup).banks())
                .containsExactly(new Listing("Bank & Credit", null, null, "US_CA", false));
        assertThatThrownBy(() -> service.find(OWNER, Directory.SIMPLEFIN_BRIDGE, lookup))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("INVALID_DATA");
        assertThat(service.find(OWNER, Directory.SIMPLEFIN_BRIDGE, lookup).banks()).isEmpty();
        verifyNoInteractions(connections);
    }

    @Test
    void malformedOrFailedProviderResponsesAreNotPresentedAsNegativeMatches() {
        when(http.directory(any()))
                .thenReturn("broken", "<html>sign in</html>")
                .thenThrow(new IllegalStateException("private URL"));
        for (Directory directory :
                List.of(Directory.BANKSYNC, Directory.SIMPLEFIN_BRIDGE, Directory.SOPHTRON)) {
            assertThatThrownBy(() -> service.find(OWNER, directory, new Lookup("Public", null)))
                    .isInstanceOf(BankSyncException.class)
                    .hasMessageMatching("INVALID_DATA|PROVIDER");
        }
    }

    @Test
    void lockedVaultStopsLookupBeforeContactingAnyProvider() {
        org.mockito.Mockito.doThrow(new BankSyncException(Code.LOCKED)).when(vault).requireKey();
        assertThatThrownBy(
                        () -> service.find(OWNER, Directory.LUNCH_FLOW, new Lookup("Public", null)))
                .hasMessage("LOCKED");
        verifyNoInteractions(http, connections);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "   ",
                "a",
                "href://invalid",
                "example@bank",
                "aHR0cHM6Ly9leGFtcGxl",
                "Secret1234567890",
                "12345",
                "A\nB"
            })
    void invalidTermsAndSetupTokensStayPrivate(String value) {
        Lookup request = new Lookup(value, null);
        assertThat(request.toString()).isEqualTo("Lookup[redacted]");
        assertThatThrownBy(() -> service.find(OWNER, Directory.SIMPLEFIN_BRIDGE, request))
                .hasMessage("INVALID_SETUP");
        verifyNoInteractions(http, connections);
    }

    @Test
    void resultsCannotReturnUnsafeLabelsOrUnboundedMatches() {
        assertThatThrownBy(
                        () ->
                                PublicBankDirectories.results(
                                        List.of(new Listing("<script>", "FR", null, null, false)),
                                        false))
                .hasMessage("INVALID_DATA");
        Discovery many =
                PublicBankDirectories.results(
                        IntStream.range(0, 200)
                                .mapToObj(i -> new Listing("Bank " + i, "FR", null, null, false))
                                .toList(),
                        false);
        assertThat(many.banks()).hasSize(100);
        assertThat(many.limited()).isTrue();
    }
}

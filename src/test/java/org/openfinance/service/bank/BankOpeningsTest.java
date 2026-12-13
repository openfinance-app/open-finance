package org.openfinance.service.bank;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankAccountLink;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.service.bank.BankConnector.Entry;
import org.openfinance.service.bank.BankState.Remote;
import org.springframework.jdbc.core.JdbcTemplate;

class BankOpeningsTest {
    private final LocalDate today = LocalDate.of(2026, 12, 12);
    private final LocalDate start = today.minusDays(30);
    private final BankAccountLink link = new BankAccountLink();
    private final Account target =
            Account.builder().id(1L).currency("USD").openingDate(start).build();
    private final BankOpenings openings =
            new BankOpenings(mock(TransactionRepository.class), mock(JdbcTemplate.class));
    private final Remote bank =
            new Remote("key", "id", "Bank", "USD", AccountType.SAVINGS, null)
                    .withBalance(new BigDecimal("23935.59"), "2026-12-13T00:00:00Z", false);

    BankOpeningsTest() {
        link.setStartDate(start);
        link.setOpeningPending(true);
    }

    private Entry movement(String currency, String amount) {
        return new Entry(null, today, new BigDecimal(amount), currency, null, null, null);
    }

    @Test
    void keepsExactPrecisionAndAllowsNegativeOpeningBalances() {
        var checking =
                openings.initial(
                        link,
                        target,
                        bank,
                        List.of(movement("USD", "-5131.96"), movement("USD", "5128.96")),
                        today);
        assertThat(checking.estimate()).isEqualTo("23938.59");
        var negative =
                openings.initial(
                        link,
                        target,
                        bank,
                        List.of(movement("USD", "23936.123456789012345678")),
                        today);
        assertThat(negative.estimate()).isEqualTo("-0.533456789012345678");
    }

    @Test
    void skipsMixedCurrencyAndNonBookedOrOutOfWindowBalances() {
        assertThat(openings.initial(link, target, bank, List.of(movement("EUR", "-5.50")), today))
                .isNull();
        Remote available = bank.withBalance(bank.balance(), bank.reportedAt(), true);
        assertThat(openings.initial(link, target, available, List.of(), today)).isNull();
        Remote later = bank.withBalance(bank.balance(), "2026-12-13T00:00:01Z", false);
        assertThat(openings.initial(link, target, later, List.of(), today)).isNull();
        Remote earlier = bank.withBalance(bank.balance(), "2026-11-11T12:00:00Z", false);
        assertThat(openings.initial(link, target, earlier, List.of(), today)).isNull();
    }

    @Test
    void preservesStatementDatesAndRejectsBalancesOutsideTheBookedDays() {
        List<Entry> booked = List.of(movement("USD", "-5.50"));
        Remote same = bank.withBalance(bank.balance(), "2026-12-12", false);
        assertThat(openings.initial(link, target, same, booked, today).reportedAt())
                .isEqualTo("2026-12-12");
        for (String date : List.of("2026-12-11", "2026-12-13")) {
            Remote outside = bank.withBalance(bank.balance(), date, false);
            assertThat(openings.initial(link, target, outside, booked, today)).isNull();
        }
    }

    @Test
    void onlyEstimatesForANewUnchangedLedgerOnTheFirstWindow() {
        link.setOpeningPending(null);
        assertThat(openings.initial(link, target, bank, List.of(), today)).isNull();
        link.setOpeningPending(false);
        assertThat(openings.initial(link, target, bank, List.of(), today)).isNull();
        link.setOpeningPending(true);
        link.setSyncedThrough(today.minusDays(5));
        assertThat(openings.initial(link, target, bank, List.of(), today)).isNull();
        link.setSyncedThrough(null);
        target.setOpeningBalance(BigDecimal.ONE);
        assertThat(openings.initial(link, target, bank, List.of(), today)).isNull();
    }
}

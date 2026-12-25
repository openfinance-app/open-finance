package org.openfinance.repository;

import static org.assertj.core.api.Assertions.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.User;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.test.context.ActiveProfiles;

/**
 * Integration tests for AccountRepository.
 *
 * <p>Uses the real SQLite test datasource (application-test.yml) with Flyway migrations applied,
 * matching production's dialect and schema.
 *
 * <p>Requirement REQ-2.2: Account repository tests covering CRUD and custom queries
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@ActiveProfiles("test")
@DisplayName("AccountRepository Integration Tests")
class AccountRepositoryTest {

    @Autowired private AccountRepository accountRepository;

    @Autowired private UserRepository userRepository;

    private User testUser;
    private Account testAccount;

    @BeforeEach
    void setUp() {
        // Clear repositories before each test
        accountRepository.deleteAll();
        userRepository.deleteAll();

        // Create and save a test user
        testUser =
                User.builder()
                        .username("testuser")
                        .email("test@example.com")
                        .passwordHash("$2a$10$hashedPasswordExample123456789")
                        .masterPasswordSalt("base64EncodedSaltExample==")
                        .baseCurrency("USD")
                        .build();
        testUser = userRepository.save(testUser);

        // Create a test account
        testAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Test Checking Account")
                        .type(AccountType.CHECKING)
                        .currency("USD")
                        .balance(new BigDecimal("1000.00"))
                        .description("Primary checking account")
                        .isActive(true)
                        .build();
    }

    // === CRUD Operation Tests ===

    @Test
    void deletedAccountsAreHiddenFromListsAndOwnershipLookupsButAvailableForHistory() {
        testAccount.setOpeningDate(LocalDate.now().minusYears(1));
        testAccount.setIsActive(false);
        Account closed = accountRepository.saveAndFlush(testAccount);
        assertThat(accountRepository.findByUserIdAndIsActive(testUser.getId(), false)).hasSize(1);
        closed.setDeletedDate(LocalDate.now());
        accountRepository.saveAndFlush(closed);
        assertThat(accountRepository.findByUserIdAndIsActive(testUser.getId(), false)).isEmpty();
        assertThat(accountRepository.findByUserIdAndDeletedDateIsNull(testUser.getId())).isEmpty();
        assertThat(accountRepository.findByIdAndUserId(closed.getId(), testUser.getId())).isEmpty();
        assertThat(accountRepository.findByUserId(testUser.getId())).hasSize(1);
        assertThat(accountRepository.findByUserIdWithInstitution(testUser.getId())).isEmpty();
        assertThat(accountRepository.findAllForHistoryWithInstitution(testUser.getId())).hasSize(1);
    }

    @Test
    void correctionFromOpeningDoesNotAddEmptyYearsToTheDashboard() {
        LocalDate start = LocalDate.now().minusYears(2);
        testAccount.setOpeningDate(start);
        testAccount.setIsActive(false);
        testAccount.setDeletedDate(start);
        accountRepository.saveAndFlush(testAccount);
        assertThat(accountRepository.findByUserId(testUser.getId())).hasSize(1);
        assertThat(accountRepository.findAllForHistoryWithInstitution(testUser.getId())).isEmpty();
    }

    @Test
    @DisplayName("Should save account and generate ID")
    void shouldSaveAccountAndGenerateId() {
        // When
        Account savedAccount = accountRepository.save(testAccount);

        // Then
        assertThat(savedAccount).isNotNull();
        assertThat(savedAccount.getId()).isNotNull();
        assertThat(savedAccount.getUserId()).isEqualTo(testUser.getId());
        assertThat(savedAccount.getName()).isEqualTo("Test Checking Account");
        assertThat(savedAccount.getType()).isEqualTo(AccountType.CHECKING);
        assertThat(savedAccount.getCurrency()).isEqualTo("USD");
        assertThat(savedAccount.getBalance()).isEqualByComparingTo(new BigDecimal("1000.00"));
        assertThat(savedAccount.getIsActive()).isTrue();
        assertThat(savedAccount.getCreatedAt()).isNotNull();
    }

    @Test
    @DisplayName("Should find account by ID")
    void shouldFindAccountById() {
        // Given
        Account savedAccount = accountRepository.save(testAccount);

        // When
        Optional<Account> found = accountRepository.findById(savedAccount.getId());

        // Then
        assertThat(found).isPresent();
        assertThat(found.get().getName()).isEqualTo("Test Checking Account");
    }

    @Test
    @DisplayName("Should update account balance")
    void shouldUpdateAccountBalance() {
        // Given
        Account savedAccount = accountRepository.save(testAccount);
        BigDecimal newBalance = new BigDecimal("1500.00");

        // When
        savedAccount.setBalance(newBalance);
        Account updatedAccount = accountRepository.save(savedAccount);

        // Then
        assertThat(updatedAccount.getBalance()).isEqualByComparingTo(newBalance);
        assertThat(updatedAccount.getUpdatedAt()).isNotNull();
    }

    @Test
    @DisplayName("Should soft delete account by setting isActive to false")
    void shouldSoftDeleteAccount() {
        // Given
        Account savedAccount = accountRepository.save(testAccount);

        // When
        savedAccount.setIsActive(false);
        Account deletedAccount = accountRepository.save(savedAccount);

        // Then
        assertThat(deletedAccount.getIsActive()).isFalse();
        assertThat(accountRepository.findById(deletedAccount.getId())).isPresent();
    }

    @Test
    @DisplayName("Should hard delete account")
    void shouldHardDeleteAccount() {
        // Given
        Account savedAccount = accountRepository.save(testAccount);
        Long accountId = savedAccount.getId();

        // When
        accountRepository.delete(savedAccount);

        // Then
        assertThat(accountRepository.findById(accountId)).isEmpty();
    }

    // === Custom Query Tests ===

    @Test
    @DisplayName("Should find accounts by user ID")
    void shouldFindAccountsByUserId() {
        // Given
        accountRepository.save(testAccount);
        Account secondAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Savings Account")
                        .type(AccountType.SAVINGS)
                        .currency("USD")
                        .balance(new BigDecimal("5000.00"))
                        .isActive(true)
                        .build();
        accountRepository.save(secondAccount);

        // When
        List<Account> accounts = accountRepository.findByUserId(testUser.getId());

        // Then
        assertThat(accounts).hasSize(2);
        assertThat(accounts)
                .extracting(Account::getName)
                .containsExactlyInAnyOrder("Test Checking Account", "Savings Account");
    }

    @Test
    @DisplayName("Should find only active accounts by user ID")
    void shouldFindActiveAccountsByUserId() {
        // Given
        accountRepository.save(testAccount);
        Account inactiveAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Closed Account")
                        .type(AccountType.SAVINGS)
                        .currency("USD")
                        .balance(BigDecimal.ZERO)
                        .isActive(false)
                        .build();
        accountRepository.save(inactiveAccount);

        // When
        List<Account> activeAccounts =
                accountRepository.findByUserIdAndIsActive(testUser.getId(), true);

        // Then
        assertThat(activeAccounts).hasSize(1);
        assertThat(activeAccounts.get(0).getName()).isEqualTo("Test Checking Account");
        assertThat(activeAccounts.get(0).getIsActive()).isTrue();
    }

    @Test
    @DisplayName("Should find accounts by user ID and type")
    void shouldFindAccountsByUserIdAndType() {
        // Given
        accountRepository.save(testAccount); // CHECKING
        Account savingsAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Savings Account")
                        .type(AccountType.SAVINGS)
                        .currency("USD")
                        .balance(new BigDecimal("5000.00"))
                        .isActive(true)
                        .build();
        accountRepository.save(savingsAccount);

        // When
        List<Account> checkingAccounts =
                accountRepository.findByUserIdAndType(testUser.getId(), AccountType.CHECKING);

        // Then
        assertThat(checkingAccounts).hasSize(1);
        assertThat(checkingAccounts.get(0).getType()).isEqualTo(AccountType.CHECKING);
    }

    @Test
    @DisplayName("Should find account by ID and user ID")
    void shouldFindAccountByIdAndUserId() {
        // Given
        Account savedAccount = accountRepository.save(testAccount);

        // When
        Optional<Account> found =
                accountRepository.findByIdAndUserId(savedAccount.getId(), testUser.getId());

        // Then
        assertThat(found).isPresent();
        assertThat(found.get().getName()).isEqualTo("Test Checking Account");
    }

    @Test
    @DisplayName("Should not find account with wrong user ID")
    void shouldNotFindAccountWithWrongUserId() {
        // Given
        Account savedAccount = accountRepository.save(testAccount);
        Long wrongUserId = 999L;

        // When
        Optional<Account> found =
                accountRepository.findByIdAndUserId(savedAccount.getId(), wrongUserId);

        // Then
        assertThat(found).isEmpty();
    }

    @Test
    @DisplayName("Should check if account exists by user ID and name")
    void shouldCheckIfAccountExistsByUserIdAndName() {
        // Given
        accountRepository.save(testAccount);

        // When
        boolean exists =
                accountRepository.existsByUserIdAndName(testUser.getId(), "Test Checking Account");
        boolean notExists =
                accountRepository.existsByUserIdAndName(testUser.getId(), "Non-existent Account");

        // Then
        assertThat(exists).isTrue();
        assertThat(notExists).isFalse();
    }

    @Test
    @DisplayName("Should count accounts by user ID")
    void shouldCountAccountsByUserId() {
        // Given
        accountRepository.save(testAccount);
        Account secondAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Savings Account")
                        .type(AccountType.SAVINGS)
                        .currency("USD")
                        .balance(new BigDecimal("5000.00"))
                        .isActive(true)
                        .build();
        accountRepository.save(secondAccount);

        // When
        long count = accountRepository.countByUserId(testUser.getId());

        // Then
        assertThat(count).isEqualTo(2);
    }

    @Test
    @DisplayName("Should count active accounts by user ID")
    void shouldCountActiveAccountsByUserId() {
        // Given
        accountRepository.save(testAccount);
        Account inactiveAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Closed Account")
                        .type(AccountType.SAVINGS)
                        .currency("USD")
                        .balance(BigDecimal.ZERO)
                        .isActive(false)
                        .build();
        accountRepository.save(inactiveAccount);

        // When
        long activeCount = accountRepository.countByUserIdAndIsActive(testUser.getId(), true);

        // Then
        assertThat(activeCount).isEqualTo(1);
    }

    // === Multi-Account Type Tests ===

    @Test
    @DisplayName("Should handle multiple account types for same user")
    void shouldHandleMultipleAccountTypesForSameUser() {
        // Given
        Account checking = testAccount; // CHECKING
        Account savings =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Savings Account")
                        .type(AccountType.SAVINGS)
                        .currency("USD")
                        .balance(new BigDecimal("5000.00"))
                        .isActive(true)
                        .build();
        Account creditCard =
                Account.builder()
                        .userId(testUser.getId())
                        .name("Credit Card")
                        .type(AccountType.CREDIT_CARD)
                        .currency("USD")
                        .balance(new BigDecimal("500.00"))
                        .isActive(true)
                        .build();

        accountRepository.save(checking);
        accountRepository.save(savings);
        accountRepository.save(creditCard);

        // When
        List<Account> allAccounts = accountRepository.findByUserId(testUser.getId());

        // Then
        assertThat(allAccounts).hasSize(3);
        assertThat(allAccounts)
                .extracting(Account::getType)
                .containsExactlyInAnyOrder(
                        AccountType.CHECKING, AccountType.SAVINGS, AccountType.CREDIT_CARD);
    }

    // === Non-USD Currency Tests ===

    @Test
    @DisplayName("Should save and round-trip account with JPY currency (zero decimal)")
    void shouldSaveAndRoundTripJpyAccount() {
        // Given
        Account jpyAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("JPY Cash Account")
                        .type(AccountType.CASH)
                        .currency("JPY")
                        .balance(new BigDecimal("50000"))
                        .isActive(true)
                        .build();

        // When
        Account saved = accountRepository.save(jpyAccount);
        Optional<Account> found = accountRepository.findById(saved.getId());

        // Then
        assertThat(found).isPresent();
        assertThat(found.get().getCurrency()).isEqualTo("JPY");
        assertThat(found.get().getBalance()).isEqualByComparingTo(new BigDecimal("50000"));
        assertThat(found.get().getBalance().scale()).isEqualTo(0);
    }

    @Test
    @DisplayName("Should save and round-trip account with BTC currency (high precision)")
    void shouldSaveAndRoundTripBtcAccount() {
        // Given
        Account btcAccount =
                Account.builder()
                        .userId(testUser.getId())
                        .name("BTC Wallet")
                        .type(AccountType.INVESTMENT)
                        .currency("BTC")
                        .balance(new BigDecimal("0.12345678"))
                        .isActive(true)
                        .build();

        // When
        Account saved = accountRepository.save(btcAccount);
        Optional<Account> found = accountRepository.findById(saved.getId());

        // Then
        assertThat(found).isPresent();
        assertThat(found.get().getCurrency()).isEqualTo("BTC");
        assertThat(found.get().getBalance()).isEqualByComparingTo(new BigDecimal("0.12345678"));
        assertThat(found.get().getBalance().scale()).isEqualTo(8);
    }

    // === Empty Result Tests ===

    @Test
    @DisplayName("Should return empty list when user has no accounts")
    void shouldReturnEmptyListWhenUserHasNoAccounts() {
        // Given - no accounts saved

        // When
        List<Account> accounts = accountRepository.findByUserId(testUser.getId());

        // Then
        assertThat(accounts).isEmpty();
    }

    @Test
    @DisplayName("Should return empty list when filtering by non-existent type")
    void shouldReturnEmptyListWhenFilteringByNonExistentType() {
        // Given
        accountRepository.save(testAccount); // CHECKING type

        // When
        List<Account> investmentAccounts =
                accountRepository.findByUserIdAndType(testUser.getId(), AccountType.INVESTMENT);

        // Then
        assertThat(investmentAccounts).isEmpty();
    }
}

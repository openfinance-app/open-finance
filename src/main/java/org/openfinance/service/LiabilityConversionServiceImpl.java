package org.openfinance.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.LiabilityConversionCandidate;
import org.openfinance.dto.LiabilityConversionCandidate.Settlement;
import org.openfinance.dto.LiabilityConversionRequest;
import org.openfinance.dto.LiabilityRequest;
import org.openfinance.dto.LiabilityResponse;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LiabilityConversionReceipt;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.Transaction;
import org.openfinance.exception.AccountNotFoundException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.LiabilityConversionReceiptRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.util.ReportingClock;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@RequiredArgsConstructor
public class LiabilityConversionServiceImpl implements LiabilityConversionService {
    private final AccountRepository accounts;
    private final AssetRepository assets;
    private final TransactionRepository transactions;
    private final LiabilityRepository liabilities;
    private final LiabilityConversionReceiptRepository receipts;
    private final AccountService accountService;
    private final LiabilityService liabilityService;
    private final LiabilityConversionPayments paymentAssociations;
    private final SettledLoanLedger settledLoans;
    private final ObjectMapper mapper;

    @Override
    @Transactional(readOnly = true)
    public LiabilityConversionPayments.Candidates payments(
            Long userId, Long accountId, String search) {
        Source source = source(userId, accountId);
        if (source.settlement() != null)
            return new LiabilityConversionPayments.Candidates(List.of(), false);
        return paymentAssociations.candidates(source.account(), search);
    }

    @Override
    @Transactional(readOnly = true)
    public List<LiabilityConversionCandidate> candidates(Long userId) {
        return accounts.findByUserId(userId).stream()
                .map(this::inspect)
                .flatMap(Optional::stream)
                .map(this::candidate)
                .sorted(
                        Comparator.comparing(
                                LiabilityConversionCandidate::name, String.CASE_INSENSITIVE_ORDER))
                .toList();
    }

    private record Source(Account account, List<Transaction> movements, Settlement settlement) {}

    private Source source(Long userId, Long accountId) {
        Account account =
                accounts.findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        return inspect(account)
                .orElseThrow(
                        () ->
                                invalid(
                                        "source",
                                        "Choose an imported debt account that has not been converted"));
    }

    private Optional<Source> inspect(Account account) {
        boolean settled = account.getBalance().signum() == 0;
        // Skrooge's loan type maps to OTHER. A closed zero balance alone is not evidence of debt.
        if (!account.isPresentAt(ReportingClock.today())
                || account.getBalance().signum() > 0
                || (settled
                        && (account.getType() != AccountType.OTHER
                                || Boolean.TRUE.equals(account.getIsActive())))
                || account.getOpeningDate().isAfter(ReportingClock.today())
                || accounts.isLiabilityBalanceSource(account.getId(), account.getUserId())
                || !assets.findByAccountId(account.getId()).isEmpty()) return Optional.empty();
        List<Transaction> movements =
                transactions.findAllForAccount(account.getId(), account.getUserId()).stream()
                        .filter(tx -> !Boolean.TRUE.equals(tx.getIsDeleted()))
                        .sorted(
                                Comparator.comparing(Transaction::getDate)
                                        .thenComparing(Transaction::getId))
                        .toList();
        if (!"SKROOGE_JSON".equals(account.getImportSource())
                && movements.stream()
                        .noneMatch(
                                tx ->
                                        tx.getExternalReference() != null
                                                && tx.getExternalReference()
                                                        .startsWith("skrooge:")))
            return Optional.empty();
        if (!settled) return Optional.of(new Source(account, movements, null));
        return settledLoans
                .review(account, movements)
                .map(history -> new Source(account, movements, history));
    }

    private LiabilityConversionCandidate candidate(Source source) {
        Account account = source.account();
        return new LiabilityConversionCandidate(
                account.getId(),
                account.getName(),
                account.getCurrency(),
                account.getBalance().negate(),
                account.getOpeningDate(),
                source.movements().size(),
                revision(source),
                source.settlement());
    }

    @Override
    @CacheEvict(
            value = {
                "dashboardSummary",
                "accountSummaries",
                "netWorthSummary",
                "networthAllocation",
                "assetAllocation",
                "portfolioPerformance",
                "borrowingCapacity"
            },
            allEntries = true)
    @ReversibleOperation(
            entity = EntityType.LIABILITY,
            operation = OperationType.CREATE,
            userArgument = 0)
    public LiabilityResponse convert(Long userId, LiabilityConversionRequest request) {
        String hash = fingerprint(request);
        LiabilityConversionReceipt previous =
                receipts.findByUserIdAndOperationId(userId, request.operationId().toString())
                        .orElse(null);
        if (previous != null) return replay(userId, previous, hash);
        Source source = source(userId, request.accountId());
        Account account = source.account();
        if (!revision(source).equals(request.sourceRevision()))
            throw invalid(
                    "changed",
                    "The account changed. Select it again to review its current balance");
        if (source.movements().stream()
                .anyMatch(tx -> tx.getDate().isAfter(ReportingClock.today())))
            throw invalid("future", "Resolve future transactions before converting this account");
        validateTerms(source, request);
        List<LiabilityConversionPayments.ReviewedPayment> reviewedPayments =
                paymentAssociations.review(
                        account,
                        request.payments(),
                        request.fundedPrincipal().add(account.getBalance()));
        LiabilityRequest terms = mapper.convertValue(request.liability(), LiabilityRequest.class);
        // Ownership and contract validation still go through the normal liability creation path.
        terms.setInstitutionId(
                account.getInstitution() == null ? null : account.getInstitution().getId());
        Liability liability =
                liabilityService.createFromAccount(account, terms, request.fundedPrincipal());
        paymentAssociations.associate(liability, reviewedPayments);
        archiveSource(account, userId);
        saveReceipt(userId, request, hash, liability.getId());
        return liabilityService.getLiabilityById(liability.getId(), userId);
    }

    private void archiveSource(Account account, Long userId) {
        if (Boolean.TRUE.equals(account.getIsActive()))
            accountService.closeAccount(account.getId(), userId);
        // Accounting cutover, not a cash movement. The old ledger reconstructs earlier balances.
        account.setLiabilityTransferredBalance(account.getBalance());
        account.setBalance(BigDecimal.ZERO);
        account.setIsInterestEnabled(false);
        account.setLiabilityConvertedAt(ReportingClock.today());
        accounts.save(account);
    }

    private void validateTerms(Source source, LiabilityConversionRequest request) {
        Account account = source.account();
        LiabilityRequest terms = request.liability();
        BigDecimal debt = account.getBalance().negate();
        if (source.settlement() != null
                && (request.fundedPrincipal().compareTo(source.settlement().fundedPrincipal()) != 0
                        || !terms.getStartDate().equals(account.getOpeningDate())
                        || (request.payments() != null && !request.payments().isEmpty())))
            throw invalid(
                    "settled",
                    "Keep the original borrowing and the payments already recorded in the closed account");
        if (terms.getRepresentedByAccountId() != null
                || !account.getCurrency().equals(terms.getCurrency())
                || terms.getCurrentBalance().compareTo(debt) != 0
                || request.fundedPrincipal().compareTo(debt) < 0
                || request.fundedPrincipal().compareTo(terms.getPrincipal()) > 0
                || terms.getStartDate().isAfter(ReportingClock.today()))
            throw invalid(
                    "terms",
                    "Keep the source currency and outstanding balance; total borrowed must cover the outstanding debt and cannot exceed the agreed principal");
    }

    private void saveReceipt(
            Long userId, LiabilityConversionRequest request, String hash, Long id) {
        LiabilityConversionReceipt receipt = new LiabilityConversionReceipt();
        receipt.setUserId(userId);
        receipt.setOperationId(request.operationId().toString());
        receipt.setRequestHash(hash);
        receipt.setAccountId(request.accountId());
        receipt.setLiabilityId(id);
        receipts.save(receipt);
    }

    private LiabilityResponse replay(Long userId, LiabilityConversionReceipt receipt, String hash) {
        if (!receipt.getRequestHash().equals(hash))
            throw invalid(
                    "retry", "This conversion identifier was already used for different details");
        if (!liabilities.existsByIdAndUserId(receipt.getLiabilityId(), userId))
            throw invalid("undone", "This conversion was undone. Start a new conversion");
        return liabilityService.getLiabilityById(receipt.getLiabilityId(), userId);
    }

    private String revision(Source source) {
        Account account = source.account();
        return fingerprint(
                Arrays.asList(
                        ReportingClock.today(),
                        account.getId(),
                        account.getVersion(),
                        account.getBalance(),
                        account.getOpeningBalance(),
                        account.getOpeningDate(),
                        account.getCurrency(),
                        account.getIsActive(),
                        source.settlement(),
                        source.movements().stream()
                                .map(
                                        tx ->
                                                Arrays.asList(
                                                        tx.getId(),
                                                        tx.getDate(),
                                                        tx.getType(),
                                                        tx.getAmount(),
                                                        tx.getOriginalAmount(),
                                                        tx.getOriginalCurrency(),
                                                        tx.getUpdatedAt()))
                                .toList()));
    }

    private String fingerprint(Object value) {
        try {
            return HexFormat.of()
                    .formatHex(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(mapper.writeValueAsBytes(value)));
        } catch (JsonProcessingException | NoSuchAlgorithmException ex) {
            throw new IllegalStateException("Cannot identify liability conversion", ex);
        }
    }

    private InvalidTransactionException invalid(String key, String fallback) {
        return InvalidTransactionException.liabilityConversion(key, fallback);
    }
}

package org.openfinance.service;

import static org.openfinance.util.MoneyPrecision.CALCULATION_CONTEXT;
import static org.openfinance.util.MoneyPrecision.calculated;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;
import org.openfinance.dto.TransactionResponse.InvestmentReceipt;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.repository.TransactionRepository;

/** Reprice imported cash purchases using the original execution, never a current market quote. */
final class InvestmentTransfer {
    private InvestmentTransfer() {}

    static InvestmentReceipt terms(Transaction source, Transaction receipt) {
        if (source.getType() != TransactionType.EXPENSE
                || source.getInvestmentQuantity() != null
                || receipt.getType() != TransactionType.INCOME
                || receipt.getAssetId() == null
                || !positive(receipt.getInvestmentQuantity())
                || receipt.isInvestmentCash()
                || receipt.getAccountAmount() == null
                || receipt.getAccountAmount().signum() != 0
                || !positive(source.getAmount())
                || !positive(receipt.getAmount())) return null;
        BigDecimal quantity = receipt.getInvestmentQuantity();
        BigDecimal price = receipt.getInvestmentPrice();
        BigDecimal paid = costInReceiptCurrency(source, receipt);
        BigDecimal value = Objects.requireNonNullElse(receipt.getInvestmentValue(), paid);
        // Move only the incremental value at the execution price. A fixed difference between
        // the gross cost and the price of the units (e.g. a fee) stays fixed.
        BigDecimal unitsPerAmount =
                positive(price)
                        ? value.divide(paid.multiply(price), CALCULATION_CONTEXT)
                        : quantity.divide(paid, CALCULATION_CONTEXT);
        return new InvestmentReceipt(
                receipt.getAssetId(), exchangeRate(source, receipt), quantity, unitsPerAmount);
    }

    // A Skrooge receipt can contain a portfolio quote from another day. In a single
    // currency the cash statement and units alone establish what the buyer paid.
    static BigDecimal costInReceiptCurrency(Transaction source, Transaction receipt) {
        return source.getCurrency().equalsIgnoreCase(receipt.getCurrency())
                ? source.getAmount()
                : receipt.getAmount();
    }

    /** Read the cash cost without writing to other imported transactions during a rebuild. */
    static List<Transaction> withCosts(
            Asset holding, List<Transaction> entries, TransactionRepository transactions) {
        List<Transaction> receipts =
                entries.stream().filter(row -> needsCost(holding, row)).toList();
        if (receipts.isEmpty()) return entries;
        return withCosts(
                entries,
                receipts,
                TransactionService.transferLegs(receipts, holding.getUserId(), transactions));
    }

    /**
     * Historical reports already have the complete ledger. Resolve each purchase once per report.
     */
    static List<Transaction> withCosts(List<Asset> holdings, List<Transaction> entries) {
        Map<Long, Asset> byId = new HashMap<>();
        holdings.forEach(asset -> byId.put(asset.getId(), asset));
        List<Transaction> receipts =
                entries.stream().filter(row -> needsCost(byId.get(row.getAssetId()), row)).toList();
        if (receipts.isEmpty()) return entries;
        Map<String, List<Transaction>> pairs =
                entries.stream()
                        .filter(
                                row ->
                                        row.getTransferId() != null
                                                && !Boolean.TRUE.equals(row.getIsDeleted()))
                        .collect(Collectors.groupingBy(Transaction::getTransferId));
        return withCosts(entries, receipts, pairs);
    }

    private static boolean needsCost(Asset holding, Transaction row) {
        return holding != null
                && holding.getType() != AssetType.REAL_ESTATE
                && !holding.isPhysical()
                && row.getTransferId() != null
                && row.getInvestmentValue() == null
                && row.getType() == TransactionType.INCOME
                && !Boolean.TRUE.equals(row.getIsDeleted())
                && Objects.equals(holding.getId(), row.getAssetId())
                && holding.getCurrency().equalsIgnoreCase(row.getCurrency())
                && positive(row.getInvestmentQuantity())
                && !row.isInvestmentCash();
    }

    private static List<Transaction> withCosts(
            List<Transaction> entries,
            List<Transaction> receipts,
            Map<String, List<Transaction>> pairs) {
        Map<Long, Transaction> corrected = new HashMap<>();
        for (Transaction receipt : receipts) {
            List<Transaction> pair = pairs.getOrDefault(receipt.getTransferId(), List.of());
            if (pair.size() != 2) continue;
            for (Transaction source : pair) {
                if (source.getType() == TransactionType.EXPENSE
                        && source.getInvestmentQuantity() == null
                        && positive(source.getAmount())
                        && source.getAmount().compareTo(receipt.getAmount()) != 0
                        && Objects.equals(source.getUserId(), receipt.getUserId())
                        && source.getCurrency().equalsIgnoreCase(receipt.getCurrency())
                        && Objects.equals(source.getToAccountId(), receipt.getAccountId())
                        && Objects.equals(source.getAccountId(), receipt.getToAccountId())) {
                    Transaction movement = InvestmentMovementService.snapshot(receipt);
                    movement.setInvestmentValue(source.getAmount());
                    corrected.put(receipt.getId(), movement);
                }
            }
        }
        if (corrected.isEmpty()) return entries;
        return entries.stream().map(row -> corrected.getOrDefault(row.getId(), row)).toList();
    }

    private static BigDecimal exchangeRate(Transaction source, Transaction receipt) {
        if (source.getCurrency().equalsIgnoreCase(receipt.getCurrency())) return BigDecimal.ONE;
        BigDecimal paid = source.getAmount();
        BigDecimal received = receipt.getAmount();
        if (positive(receipt.getConversionRate())
                && source.getCurrency().equalsIgnoreCase(receipt.getOriginalCurrency())
                && receipt.getOriginalAmount() != null
                && paid.compareTo(receipt.getOriginalAmount()) == 0
                && matches(paid, receipt.getConversionRate(), received))
            return receipt.getConversionRate();
        if (!source.getCurrency().equalsIgnoreCase(receipt.getCurrency())
                && receipt.getConversionRate() == null
                && source.getDate() != null) {
            CurrencyPegRegistry registry = CurrencyPegRegistry.standard();
            CurrencyPegRegistry.Anchor from =
                    registry.resolve(source.getCurrency(), source.getDate());
            CurrencyPegRegistry.Anchor to =
                    registry.resolve(receipt.getCurrency(), source.getDate());
            if (from.currency().equals(to.currency())) {
                // The registry stores the inverse at DECIMAL128 precision.
                BigDecimal fixed = from.rate().divide(to.rate(), MathContext.DECIMAL128);
                // Recover a dated fixed parity only when it reproduces the imported receipt
                // at its recorded precision. Otherwise keep the actual executed rate/spread.
                if (matches(paid, fixed, received)) return fixed.stripTrailingZeros();
            }
        }
        return received.divide(paid, CALCULATION_CONTEXT);
    }

    private static boolean matches(BigDecimal paid, BigDecimal rate, BigDecimal received) {
        return paid.multiply(rate)
                        .setScale(Math.max(0, received.scale()), RoundingMode.HALF_UP)
                        .compareTo(received)
                == 0;
    }

    static void reprice(
            Transaction source,
            Transaction receipt,
            Asset holding,
            TransferUpdateRequest request,
            InvestmentReceipt terms) {
        if (!Objects.equals(holding.getAccountId(), receipt.getAccountId())
                || holding.isPhysical()
                || holding.getSoldDate() != null
                || (holding.getType() == AssetType.REAL_ESTATE && holding.getImportSource() == null)
                || positive(receipt.getSaleFees())
                || receipt.getMovementType() != null
                || receipt.getLiabilityId() != null
                || receipt.getRealEstateId() != null) {
            throw InvalidTransactionException.investment(
                    "holding", "Select an active financial holding");
        }
        BigDecimal received =
                receipt.getCurrency().equalsIgnoreCase(request.getOriginalCurrency())
                        ? request.getOriginalAmount()
                        : calculated(request.getAmount().multiply(terms.exchangeRate()));
        BigDecimal previous = costInReceiptCurrency(source, receipt);
        BigDecimal oldValue = acquisitionValue(receipt, holding, previous);
        if (!positive(oldValue) || !validAmount(received))
            throw InvalidTransactionException.investment(
                    "valuation", "A historical investment value is required");
        BigDecimal units =
                request.getExecution() != null
                        ? request.getReceivedQuantity()
                        : units(terms, previous, received);
        BigDecimal value =
                calculated(oldValue.multiply(received).divide(previous, CALCULATION_CONTEXT));
        if (!validAmount(units) || !validAmount(value))
            throw InvalidTransactionException.investment(
                    "quantity", "The calculated quantity is outside the supported range");
        if (request.getExecution() != null || !positive(receipt.getInvestmentPrice())) {
            BigDecimal paid =
                    Objects.requireNonNullElse(request.getOriginalAmount(), request.getAmount());
            BigDecimal price =
                    request.getExecution() == null
                            ? calculated(oldValue.divide(terms.quantity(), CALCULATION_CONTEXT))
                            : calculated(
                                    request.getExecution()
                                            .rate()
                                            .multiply(value)
                                            .divide(paid, CALCULATION_CONTEXT));
            if (!validAmount(price))
                throw InvalidTransactionException.investment(
                        "valuation", "The execution price is outside the supported range");
            receipt.setInvestmentPrice(price);
            receipt.setInvestmentPriceDate(request.getDate());
            receipt.setInvestmentPriceSource("RECORDED");
        }
        retainIdentity(source);
        retainIdentity(receipt);
        receipt.setAmount(received);
        receipt.setInvestmentQuantity(units);
        receipt.setInvestmentValue(value);
        receipt.setInvestmentEdited(true);
    }

    private static BigDecimal units(
            InvestmentReceipt terms, BigDecimal previous, BigDecimal received) {
        // Do not turn a rounding remainder from a prior 18-place booking into a permanent fee.
        BigDecimal booked = previous.multiply(terms.unitsPerAmount());
        BigDecimal adjustment =
                calculated(booked).compareTo(terms.quantity()) == 0
                        ? BigDecimal.ZERO
                        : terms.quantity().subtract(booked);
        return calculated(received.multiply(terms.unitsPerAmount()).add(adjustment));
    }

    private static BigDecimal acquisitionValue(
            Transaction receipt, Asset holding, BigDecimal paid) {
        if (receipt.getInvestmentValue() != null) return receipt.getInvestmentValue();
        if (holding.getCurrency().equalsIgnoreCase(receipt.getCurrency())) return paid;
        if (holding.getCurrency().equalsIgnoreCase(receipt.getOriginalCurrency()))
            return receipt.getOriginalAmount();
        return null;
    }

    private static void retainIdentity(Transaction transaction) {
        if (transaction.getInvestmentImportIdentity() != null) return;
        transaction.setInvestmentImportIdentity(
                ImportDuplicateMatcher.investmentIdentity(transaction));
        transaction.setInvestmentImportAccountId(transaction.getAccountId());
    }

    private static boolean positive(BigDecimal amount) {
        return amount != null && amount.signum() > 0;
    }

    private static boolean validAmount(BigDecimal amount) {
        return positive(amount) && amount.precision() - amount.scale() <= 26;
    }
}

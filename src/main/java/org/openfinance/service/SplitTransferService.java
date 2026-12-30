package org.openfinance.service;

import java.math.BigDecimal;
import java.math.MathContext;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.TransactionSplitRequest;
import org.openfinance.entity.Account;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.AccountNotFoundException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Posts only the other side of a transfer allocation, within the statement's transaction. */
@Service
@RequiredArgsConstructor
@Transactional(propagation = Propagation.MANDATORY)
public class SplitTransferService {

    private final AccountRepository accounts;
    private final TransactionRepository transactions;
    private final CurrencyRepository currencies;
    private final TransactionSplitRepository lines;
    private final TransactionSplitService splits;
    private final AccountCurrencyService accountCurrency;

    /** Preserve statement references, notes and reconciliation on existing counterpart postings. */
    public List<Transaction> replace(
            Transaction parent, List<TransactionSplitRequest> requested, LocalDate previousDate) {
        Map<Long, TransactionSplit> remaining = existing(parent);
        Map<Integer, Transaction> links = new HashMap<>();
        List<Transaction> changed = new ArrayList<>();
        if (requested != null) {
            for (int i = 0; i < requested.size(); ++i) {
                TransactionSplitRequest line = requested.get(i);
                if (line.getToAccountId() == null) continue;
                Long id = line.getTransferTransactionId();
                TransactionSplit other = id == null ? null : remaining.remove(id);
                if (id != null && other == null) {
                    throw new InvalidTransactionException(
                            "Transfer line does not belong to this payment");
                }
                Transaction booked = post(parent, line, other, previousDate);
                links.put(i, booked);
                changed.add(booked);
            }
        }
        for (TransactionSplit oldLine : remaining.values()) {
            Transaction old = oldLine.getTransferTransaction();
            remove(old);
            changed.add(old);
        }
        splits.saveSplits(parent.getId(), requested, parent, links);
        return changed;
    }

    /** Retain the deleted payment's lines for history. */
    public List<Transaction> delete(Transaction parent) {
        List<Transaction> old =
                existing(parent).values().stream()
                        .map(TransactionSplit::getTransferTransaction)
                        .toList();
        old.forEach(this::remove);
        return old;
    }

    private Map<Long, TransactionSplit> existing(Transaction parent) {
        Map<Long, TransactionSplit> result = new HashMap<>();
        for (TransactionSplit line : lines.findByTransactionIdOrderById(parent.getId())) {
            if (!line.isTransfer()) continue;
            Transaction other = line.getTransferTransaction();
            if (other == null
                    || !parent.getUserId().equals(other.getUserId())
                    || other.getTransferId() == null
                    || Boolean.TRUE.equals(other.getIsDeleted())
                    || other.getId().equals(parent.getId())) {
                throw new InvalidTransactionException("Invalid split transfer posting");
            }
            result.put(other.getId(), line);
        }
        return result;
    }

    private Transaction post(
            Transaction parent,
            TransactionSplitRequest line,
            TransactionSplit priorLine,
            LocalDate previousDate) {
        Long owner = parent.getUserId();
        if (parent.getAccountId().equals(line.getToAccountId())) {
            throw InvalidTransactionException.sameTransferAccounts(parent.getAccountId());
        }
        Account account = account(line.getToAccountId(), owner);
        String currency = account.getCurrency();
        boolean fx = !currency.equalsIgnoreCase(parent.getCurrency());
        BigDecimal amount = line.getTransferAmount();
        if (!fx && amount == null) amount = line.getAmount();
        if (amount == null
                || amount.signum() <= 0
                || (!fx && amount.compareTo(line.getAmount()) != 0)) {
            throw InvalidTransactionException.splitExchangeAmount();
        }
        TransactionType direction =
                line.getDirection() == null ? parent.getType() : line.getDirection();
        TransactionType otherType =
                direction == TransactionType.EXPENSE
                        ? TransactionType.INCOME
                        : TransactionType.EXPENSE;
        Transaction other;
        LocalDate settlement = parent.getDate();
        if (priorLine != null) {
            other = priorLine.getTransferTransaction();
            if (!other.getDate().equals(previousDate)) settlement = other.getDate();
            // The linked statement may have independent FX metadata (or none) after an import.
            // Compare the original allocation itself before deciding to touch that statement.
            if (other.getAccountId().equals(account.getId())
                    && parent.getAccountId().equals(other.getToAccountId())
                    && other.getDate().equals(settlement)
                    && other.getType() == otherType
                    && other.getAmount().compareTo(amount) == 0
                    && other.getCurrency().equalsIgnoreCase(currency)
                    && priorLine.getAmount().compareTo(line.getAmount()) == 0) {
                return other;
            }
            reverse(other);
        } else {
            other = newPosting(parent, line);
        }
        other.setDate(settlement);
        other.setAccountId(account.getId());
        other.setAccount(account);
        other.setToAccountId(parent.getAccountId());
        other.setType(otherType);
        other.setCurrency(currency);
        other.setCurrencyId(currencies.findByCode(currency).map(c -> c.getId()).orElse(null));
        other.setAmount(amount);
        other.setOriginalAmount(fx ? line.getAmount() : null);
        other.setOriginalCurrency(fx ? parent.getCurrency() : null);
        other.setConversionRate(
                fx ? amount.divide(line.getAmount(), MathContext.DECIMAL128) : null);
        accountCurrency.book(other, owner);
        adjust(account, other, false);
        return transactions.save(other);
    }

    private Transaction newPosting(Transaction parent, TransactionSplitRequest line) {
        String title = line.getDescription();
        return Transaction.builder()
                .userId(parent.getUserId())
                .transferId(UUID.randomUUID().toString())
                .description(title == null || title.isBlank() ? parent.getDescription() : title)
                .payee(parent.getPayee())
                .payeeId(parent.getPayeeId())
                .tags(line.getTags())
                .paymentMethod(parent.getPaymentMethod())
                .build();
    }

    private Account account(Long id, Long owner) {
        return accounts.findByIdAndUserId(id, owner)
                .orElseThrow(() -> AccountNotFoundException.byIdAndUser(id, owner));
    }

    private void remove(Transaction old) {
        reverse(old);
        old.setIsDeleted(true);
        transactions.save(old);
    }

    private void reverse(Transaction old) {
        adjust(account(old.getAccountId(), old.getUserId()), old, true);
    }

    private void adjust(Account account, Transaction posting, boolean reverse) {
        // Comparing an unchanged split is safe even when its old account became a liability.
        account.requireEditableLedger();
        if (!reverse
                && (account.getOpeningDate() == null
                        || posting.getDate().isBefore(account.getOpeningDate()))) {
            account.setOpeningDate(posting.getDate());
        }
        BigDecimal delta = posting.getBalanceAmount();
        boolean subtract = (posting.getType() == TransactionType.EXPENSE) != reverse;
        account.setBalance(account.getBalance().add(subtract ? delta.negate() : delta));
        accounts.save(account);
    }
}

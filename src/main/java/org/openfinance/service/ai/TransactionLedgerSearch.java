package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransactionSearchCriteria;
import org.openfinance.dto.TransactionSplitResponse;
import org.openfinance.entity.TransactionType;
import org.openfinance.service.TransactionService;
import org.openfinance.util.ReportingClock;
import org.springframework.context.MessageSource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
class TransactionLedgerSearch {
    private final TransactionService transactions;
    private final ObjectMapper mapper;
    private final MessageSource messages;

    ConversationLedger search(Long userId, Locale locale, LedgerQuery query) {
        int page = Integer.parseInt(query.filters().getOrDefault("page", "0"));
        int size = Integer.parseInt(query.filters().getOrDefault("size", "10"));
        Page<TransactionResponse> found =
                transactions.searchTransactions(
                        userId, criteria(query), PageRequest.of(page, size));
        ConversationLedger.PageInfo info =
                new ConversationLedger.PageInfo(
                        page,
                        size,
                        found.getTotalElements(),
                        found.getTotalPages(),
                        found.hasNext() ? page + 1 : null);
        List<JsonNode> rows = new ArrayList<>();
        List<FinancialFact> facts = new ArrayList<>();
        StringBuilder text =
                new StringBuilder("Transaction postings: ")
                        .append(found.getTotalElements())
                        .append(" matches. Page ")
                        .append(page)
                        .append(" (zero-based), ")
                        .append(found.getNumberOfElements())
                        .append(" rows.");
        if (found.hasNext()) text.append(" Next page: ").append(page + 1).append('.');
        for (TransactionResponse transaction : found) {
            boolean transfer =
                    transaction.getTransferId() != null
                            || transaction.getType() == TransactionType.TRANSFER;
            String type =
                    transfer ? "transfer" : transaction.getType().name().toLowerCase(Locale.ROOT);
            ObjectNode row = transactionRow(transaction, type, transfer);
            rows.add(row);
            FinancialFact fact = amountFact(transaction, type, locale);
            facts.add(fact);
            text.append('\n').append(row);
            if (fact.baseAmount() != null && !transaction.getCurrency().equals(fact.baseCurrency()))
                text.append(" (")
                        .append(fact.amount())
                        .append(' ')
                        .append(fact.currency())
                        .append(" = ")
                        .append(fact.baseAmount())
                        .append(' ')
                        .append(fact.baseCurrency())
                        .append(')');
        }
        return new ConversationLedger(text.toString(), List.copyOf(facts), List.copyOf(rows), info);
    }

    private TransactionSearchCriteria criteria(LedgerQuery query) {
        Map<String, String> filters = new LinkedHashMap<>(query.filters());
        filters.remove("page");
        filters.remove("size");
        boolean allDates =
                filters.remove("allDates") != null
                        || (filters.containsKey("recordId") && query.start() == null);
        filters.computeIfPresent("type", (key, type) -> type.toUpperCase(Locale.ROOT));
        TransactionSearchCriteria criteria =
                mapper.convertValue(filters, TransactionSearchCriteria.class);
        criteria.setKeyword(query.subject());
        if (!allDates) {
            LocalDate today = ReportingClock.today();
            criteria.setDateFrom(query.start() == null ? today.withDayOfMonth(1) : query.start());
            criteria.setDateTo(
                    query.end() == null || query.end().isAfter(today) ? today : query.end());
        }
        if (criteria.getType() != null && criteria.getType() != TransactionType.TRANSFER)
            criteria.setExcludeTransfers(true);
        return criteria;
    }

    private ObjectNode transactionRow(
            TransactionResponse transaction, String type, boolean transfer) {
        ObjectNode row =
                LedgerRows.row(
                        "transaction",
                        "id",
                        transaction.getId(),
                        "date",
                        transaction.getDate(),
                        "type",
                        type,
                        "amount",
                        transaction.getAmount(),
                        "currency",
                        transaction.getCurrency(),
                        "accountId",
                        transaction.getAccountId(),
                        "account",
                        transaction.getAccountName(),
                        "categoryId",
                        transaction.getCategoryId(),
                        "category",
                        transaction.getCategoryName(),
                        "description",
                        transaction.getDescription(),
                        "payee",
                        transaction.getPayee(),
                        "notes",
                        transaction.getNotes(),
                        "tags",
                        transaction.getTags(),
                        "reconciled",
                        transaction.getIsReconciled(),
                        "paymentMethod",
                        transaction.getPaymentMethod(),
                        "movementType",
                        transaction.getMovementType(),
                        "assetId",
                        transaction.getAssetId(),
                        "liabilityId",
                        transaction.getLiabilityId(),
                        "realEstateId",
                        transaction.getRealEstateId(),
                        "originalAmount",
                        transaction.getOriginalAmount(),
                        "originalCurrency",
                        transaction.getOriginalCurrency(),
                        "baseAmount",
                        transaction.getAmountInBaseCurrency(),
                        "baseCurrency",
                        transaction.getBaseCurrency());
        if (transfer) appendTransfer(row, transaction);
        if (transaction.getSplits() != null)
            for (TransactionSplitResponse split : transaction.getSplits())
                row.withArray("splits").add(splitRow(split));
        return row;
    }

    private void appendTransfer(ObjectNode row, TransactionResponse transaction) {
        boolean incoming = transaction.getType() == TransactionType.INCOME;
        row.put("transferId", transaction.getTransferId())
                .put("direction", incoming ? "incoming" : "outgoing")
                .put(
                        "fromAccount",
                        incoming ? transaction.getToAccountName() : transaction.getAccountName())
                .put(
                        "toAccount",
                        incoming ? transaction.getAccountName() : transaction.getToAccountName());
        if (transaction.getTransferAmount() != null)
            row.put("counterpartAmount", transaction.getTransferAmount().toPlainString())
                    .put("counterpartCurrency", transaction.getTransferCurrency());
    }

    private ObjectNode splitRow(TransactionSplitResponse split) {
        ObjectNode line =
                LedgerRows.row(
                        "split",
                        "categoryId",
                        split.getCategoryId(),
                        "category",
                        split.getCategoryName(),
                        "amount",
                        split.getAmount(),
                        "description",
                        split.getDescription(),
                        "loanComponent",
                        split.getLoanComponent());
        if (split.getDirection() != null) line.put("direction", split.getDirection().name());
        if (split.getToAccountId() != null) {
            line.put("toAccountId", split.getToAccountId());
            line.put("transferAmount", split.getTransferAmount());
            line.put("transferCurrency", split.getTransferCurrency());
        }
        if (split.getTags() != null) split.getTags().forEach(line.putArray("tags")::add);
        return line;
    }

    private FinancialFact amountFact(TransactionResponse transaction, String type, Locale locale) {
        String label = messages.getMessage("ai.fact." + type, null, locale);
        return new FinancialFact(
                "transaction." + transaction.getId(),
                label,
                FinancialFact.decimalAmount(transaction.getAmount(), transaction.getCurrency()),
                transaction.getCurrency(),
                transaction.getDate().toString(),
                transaction.getDescription() == null ? "" : transaction.getDescription(),
                type.toUpperCase(Locale.ROOT),
                transaction.getAmountInBaseCurrency() == null
                        ? null
                        : FinancialFact.decimalAmount(
                                transaction.getAmountInBaseCurrency(),
                                transaction.getBaseCurrency()),
                transaction.getBaseCurrency(),
                null);
    }
}

package org.openfinance.service;

import java.time.LocalDate;
import java.util.Objects;
import java.util.stream.Stream;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Transaction;
import org.openfinance.exception.InvalidTransactionException;

/** Preserve each bank's statement details when correcting a pair. Capture dates before mutation. */
record TransferEdit(
        Transaction source,
        Transaction receipt,
        TransferUpdateRequest request,
        LocalDate sent,
        LocalDate received,
        LocalDate settlement,
        boolean correctedDraw) {

    static TransferEdit of(
            Transaction debit,
            Transaction credit,
            TransferUpdateRequest request,
            TransactionCorrectionService corrections) {
        LocalDate sent = debit.getDate(), received = credit.getDate();
        LocalDate settlement = request.getReceiptDate();
        if (settlement == null)
            settlement = Objects.equals(sent, received) ? request.getDate() : received;
        TransferEdit edit =
                new TransferEdit(debit, credit, request, sent, received, settlement, false);
        if (request.getCorrection() == null) return edit;
        corrections.correctDraw(edit);
        return new TransferEdit(debit, credit, request, sent, received, settlement, true);
    }

    TransferEdit withRequest(TransferUpdateRequest updated) {
        return new TransferEdit(
                source, receipt, updated, sent, received, settlement, correctedDraw);
    }

    boolean datesChanged() {
        return !Objects.equals(sent, request.getDate()) || !Objects.equals(received, settlement);
    }

    LocalDate earliest() {
        return Stream.of(sent, received, request.getDate(), settlement)
                .filter(Objects::nonNull)
                .min(LocalDate::compareTo)
                .orElse(null);
    }

    boolean sameRoute() {
        return Objects.equals(source.getAccountId(), request.getFromAccountId())
                && Objects.equals(receipt.getAccountId(), request.getToAccountId())
                && source.getCurrency().equalsIgnoreCase(request.getCurrency());
    }

    boolean sameTerms() {
        return sameRoute()
                && request.getAmount() != null
                && source.getAmount().compareTo(request.getAmount()) == 0
                && (request.getOriginalAmount() == null
                        || (source.getOriginalAmount() != null
                                && source.getOriginalAmount().compareTo(request.getOriginalAmount())
                                        == 0
                                && request.getOriginalCurrency()
                                        .equalsIgnoreCase(source.getOriginalCurrency())
                                && source.getConversionRate() != null
                                && source.getConversionRate().compareTo(request.getConversionRate())
                                        == 0));
    }

    /** Fields originally shared stay shared. Independently recorded fields belong to their leg. */
    void applyDetails() {
        if (request.getDescription() != null
                && !matches(request.getDescription(), source.getDescription())) {
            String value = nonBlank(request.getDescription());
            if (matches(source.getDescription(), receipt.getDescription()))
                receipt.setDescription(value);
            source.setDescription(value);
        }
        if (request.getNotes() != null && !matches(request.getNotes(), source.getNotes())) {
            String value = nonBlank(request.getNotes());
            if (matches(source.getNotes(), receipt.getNotes())) receipt.setNotes(value);
            source.setNotes(value);
        }
        if (request.getTags() != null && !matches(request.getTags(), source.getTags())) {
            if (matches(source.getTags(), receipt.getTags())) receipt.setTags(request.getTags());
            source.setTags(request.getTags());
        }
        if (request.isPaymentMethodPresent()) {
            if (source.getPaymentMethod() == receipt.getPaymentMethod())
                receipt.setPaymentMethod(request.getPaymentMethod());
            source.setPaymentMethod(request.getPaymentMethod());
        }
        if (request.getIsReconciled() != null) {
            source.setIsReconciled(request.getIsReconciled());
            receipt.setIsReconciled(request.getIsReconciled());
        }
    }

    boolean payeeChanged() {
        return request.isPayeePresent() && !matches(request.getPayee(), source.getPayee());
    }

    boolean sharedPayee() {
        return matches(source.getPayee(), receipt.getPayee());
    }

    private static boolean matches(String a, String b) {
        return Objects.equals(nonBlank(a), nonBlank(b));
    }

    private static String nonBlank(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    static InvalidTransactionException protectedReceipt() {
        return InvalidTransactionException.investment(
                "destination",
                "This transfer also receives investment units. Its destination movement must remain unchanged.");
    }
}

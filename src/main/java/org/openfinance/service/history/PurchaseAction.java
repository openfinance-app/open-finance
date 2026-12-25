package org.openfinance.service.history;

import java.util.List;
import java.util.Objects;
import org.openfinance.dto.PurchaseUndo;
import org.openfinance.dto.PurchaseUndo.Financing;
import org.openfinance.dto.PurchaseUndo.Payment;
import org.openfinance.entity.EntityType;
import org.openfinance.service.history.HistoryChangeSet.Change;

/** Identify an acquisition and its own cash and debt changes in the same journal entry. */
public record PurchaseAction(boolean restoresPlan, Payment payment, Financing financing) {

    public static PurchaseAction identify(EntityType type, Long id, HistoryChangeSet state) {
        String table = HistoryDomainRegistry.ENTITIES.get(type);
        String reference = type == EntityType.REAL_ESTATE ? "real_estate_id" : "asset_id";
        List<Change> changes = state.changes();
        Change item =
                changes.stream()
                        .filter(row -> row.table().equals(table) && row.id().equals(id.toString()))
                        .findFirst()
                        .orElse(null);
        if (item == null
                || item.after() == null
                || !"PURCHASE".equals(item.after().get("acquisition_type"))
                || (item.before() != null
                        && !"PLANNED".equals(item.before().get("acquisition_type")))) {
            return null;
        }
        Payment payment =
                changes.stream()
                        .filter(row -> row.table().equals("transactions") && row.after() != null)
                        .filter(
                                row ->
                                        id.toString().equals(row.after().get(reference))
                                                && "EXPENSE"
                                                        .equals(
                                                                row.after()
                                                                        .get("transaction_type")))
                        .map(row -> row.before() == null ? Payment.CREATED : Payment.LINKED)
                        .findFirst()
                        .orElse(Payment.NONE);
        Financing financing = financing(changes);
        if (payment == Payment.NONE
                && changes.stream()
                        .noneMatch(
                                row ->
                                        row.table().equals("liability_tranches")
                                                && row.after() != null
                                                && Objects.equals(
                                                        id.toString(),
                                                        row.after().get(reference)))) {
            return null;
        }
        return new PurchaseAction(item.before() != null, payment, financing);
    }

    private static Financing financing(List<Change> changes) {
        if (changes.stream()
                .anyMatch(row -> row.table().equals("liabilities") && row.before() == null))
            return Financing.NEW_LOAN;
        if (changes.stream()
                .anyMatch(row -> row.table().equals("liability_tranches") && row.after() != null))
            return Financing.EXISTING_LOAN_DRAW;
        if (changes.stream()
                .anyMatch(
                        row -> row.table().equals("liability_asset_links") && row.after() != null))
            return Financing.LINKED;
        return Financing.NONE;
    }

    public PurchaseUndo review(Long id, String unavailable) {
        return new PurchaseUndo(
                id, unavailable == null, unavailable, restoresPlan, payment, financing);
    }
}

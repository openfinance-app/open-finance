package org.openfinance.repository;

import java.util.List;
import java.util.Optional;
import org.openfinance.entity.PendingTransactionEdit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface PendingTransactionEditRepository
        extends JpaRepository<PendingTransactionEdit, Long> {
    Optional<PendingTransactionEdit> findByUserIdAndTransactionId(Long userId, Long transactionId);

    Optional<PendingTransactionEdit> findByIdAndUserId(Long id, Long userId);

    @Query(
            """
            SELECT e FROM PendingTransactionEdit e JOIN FETCH e.transaction t
            LEFT JOIN FETCH t.category LEFT JOIN FETCH e.category
            WHERE e.userId = :owner AND t.userId = :owner AND t.isDeleted = false
            ORDER BY e.id
            """)
    List<PendingTransactionEdit> pending(@Param("owner") Long owner);
}

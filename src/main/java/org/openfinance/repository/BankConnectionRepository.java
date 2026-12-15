package org.openfinance.repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import org.openfinance.entity.BankConnection;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface BankConnectionRepository extends JpaRepository<BankConnection, Long> {
    List<BankConnection> findByUserIdOrderById(Long userId);

    Optional<BankConnection> findByIdAndUserId(Long id, Long userId);

    // Exclude unusable connections before selecting a row. Do not fetch unrelated
    // encrypted payloads or let a newer expired connection hide a working one.
    @Query(
            """
        select c from BankConnection c where c.id = (
            select max(b.id) from BankConnection b
            where b.userId = :userId and b.provider = :provider and b.paused = false
            and (b.problem is null or b.problem not in (
                'AUTHORIZATION','EXPIRED','CONSENT_DENIED','CONSENT_UNAVAILABLE','CONSENT_FAILED'))
        )
        """)
    Optional<BankConnection> findForDiscovery(Long userId, BankConnection.Provider provider);

    interface Due {
        Long getId();

        Long getUserId();
    }

    // Never hydrate another user's encrypted fields on a scheduler thread.
    @Query(
            """
        select c.id as id, c.userId as userId from BankConnection c
        where c.daily = true and c.paused = false
        and exists (select l.id from BankAccountLink l where l.connectionId = c.id)
        and (c.problem is null or c.problem not in (
            'AUTHORIZATION','EXPIRED','CONSENT_DENIED','CONSENT_UNAVAILABLE','CONSENT_FAILED'))
        and (c.lastAttempt is null or c.lastAttempt <= :cutoff)
        """)
    List<Due> findDue(LocalDateTime cutoff);
}

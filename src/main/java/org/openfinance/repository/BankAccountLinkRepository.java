package org.openfinance.repository;

import java.util.List;
import org.openfinance.entity.BankAccountLink;
import org.springframework.data.jpa.repository.JpaRepository;

public interface BankAccountLinkRepository extends JpaRepository<BankAccountLink, Long> {
    List<BankAccountLink> findByConnectionIdOrderById(Long connectionId);

    boolean existsByAccountId(Long accountId);
}

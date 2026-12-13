package org.openfinance.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.LocalDate;
import lombok.Getter;
import lombok.Setter;

@Entity
@Table(name = "bank_account_links")
@Getter
@Setter
public class BankAccountLink {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "connection_id", nullable = false)
    private Long connectionId;

    @Column(name = "account_id", nullable = false, unique = true)
    private Long accountId;

    @Column(name = "remote_key", nullable = false, length = 64)
    private String remoteKey;

    @Column(name = "start_date", nullable = false)
    private LocalDate startDate;

    @Column(name = "earliest_date")
    private LocalDate earliestDate;

    @Column(name = "synced_through")
    private LocalDate syncedThrough;

    /** True until the first complete read of a new account. Null for pre-review links. */
    @Column(name = "opening_pending")
    private Boolean openingPending;
}

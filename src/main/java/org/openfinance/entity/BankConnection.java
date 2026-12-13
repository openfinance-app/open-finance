package org.openfinance.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.LocalDateTime;
import lombok.Getter;
import lombok.Setter;
import org.openfinance.converter.EncryptedStringConverter;

@Entity
@Table(name = "bank_connections")
@Getter
@Setter
public class BankConnection {
    public enum Provider {
        ENABLE_BANKING,
        SOPHTRON,
        SIMPLEFIN
    }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Version private long version;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Provider provider;

    // Encrypted with the user's key (including key rotation) or sealed by BankVault
    // before assignment when application-wide field encryption is disabled.
    @Column(name = "payload", nullable = false, columnDefinition = "TEXT")
    @Convert(converter = EncryptedStringConverter.class)
    private String payload;

    private boolean paused;
    private boolean daily;

    @Column(name = "auto_add", nullable = false)
    private boolean autoAdd;

    @Column(name = "last_attempt")
    private LocalDateTime lastAttempt;

    @Column(name = "last_sync")
    private LocalDateTime lastSync;

    @Column(name = "last_count")
    private int lastCount;

    @Column(length = 40)
    private String problem;
}

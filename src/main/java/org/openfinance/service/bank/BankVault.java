package org.openfinance.service.bank;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HexFormat;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.openfinance.config.EncryptionProperties;
import org.openfinance.entity.BankConnection;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionService;
import org.springframework.aot.hint.annotation.RegisterReflectionForBinding;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Fail closed even in installations where normal ledger encryption is switched off. */
@Component
@RegisterReflectionForBinding({BankState.class, BankState.Remote.class})
class BankVault {
    private final ObjectMapper json;
    private final EncryptionService encryption;
    private final boolean perUser;
    private final SecretKey serverKey;

    BankVault(
            ObjectMapper json,
            EncryptionService encryption,
            EncryptionProperties properties,
            @Value("${BANK_SYNC_KEY:}") String key) {
        this.json = json;
        this.encryption = encryption;
        perUser = properties.isEnabled();
        serverKey =
                !perUser && key.matches("[0-9a-fA-F]{64}")
                        ? new SecretKeySpec(HexFormat.of().parseHex(key), "AES")
                        : null;
    }

    boolean configured() {
        return perUser || serverKey != null;
    }

    void requireKey() {
        if (!configured()) throw new BankSyncException(Code.CONFIGURATION);
        if (perUser && EncryptionContext.getKey() == null) throw new BankSyncException(Code.LOCKED);
    }

    void seal(BankConnection connection, BankState state) {
        requireKey();
        try {
            state.owner = connection.getUserId();
            state.provider = connection.getProvider();
            String value = json.writeValueAsString(state);
            connection.setPayload(perUser ? value : encryption.encrypt(value, serverKey));
        } catch (JsonProcessingException e) {
            throw new BankSyncException(Code.INVALID_DATA);
        }
    }

    BankState open(BankConnection connection) {
        requireKey();
        try {
            String value = connection.getPayload();
            BankState state =
                    json.readValue(
                            perUser ? value : encryption.decrypt(value, serverKey),
                            BankState.class);
            if (!connection.getUserId().equals(state.owner)
                    || state.provider != connection.getProvider())
                throw new BankSyncException(Code.LOCKED);
            return state;
        } catch (JsonProcessingException | RuntimeException e) {
            throw new BankSyncException(Code.LOCKED);
        }
    }
}

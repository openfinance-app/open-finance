package org.openfinance.service.bank;

import java.util.List;
import org.openfinance.dto.BankApi.Institution;
import org.openfinance.dto.BankApi.Mapping;
import org.openfinance.dto.BankApi.Overview;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.dto.BankApi.Result;
import org.openfinance.dto.BankApi.Schedule;
import org.openfinance.dto.BankApi.Setup;

public interface BankSyncService {
    Overview list(Long owner);

    List<Institution> institutions(Setup setup);

    Result connect(Long owner, Long existingId, Setup setup);

    void advance(Long owner, Long id, Reply reply);

    void select(Long owner, Long id, Mapping mapping);

    Long reviewOpening(Long owner, Long id, String key);

    void schedule(Long owner, Long id, Schedule schedule);

    void unlink(Long owner, Long id, String key);

    void sync(Long owner, Long id, boolean scheduled);

    void syncAccount(Long owner, Long id, String key);

    void disconnect(Long owner, Long id);
}

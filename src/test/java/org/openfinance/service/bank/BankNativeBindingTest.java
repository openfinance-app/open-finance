package org.openfinance.service.bank;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.aot.hint.MemberCategory.DECLARED_FIELDS;
import static org.springframework.aot.hint.MemberCategory.INVOKE_DECLARED_CONSTRUCTORS;
import static org.springframework.aot.hint.predicate.RuntimeHintsPredicates.reflection;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openfinance.service.BankImportReview;
import org.springframework.aot.hint.RuntimeHints;
import org.springframework.aot.hint.annotation.ReflectiveRuntimeHintsRegistrar;

class BankNativeBindingTest {

    @Test
    @DisplayName("Native images can bind saved bank connections, accounts and opening balances")
    void registersStoredBankPayloads() {
        RuntimeHints hints = new RuntimeHints();
        new ReflectiveRuntimeHintsRegistrar()
                .registerRuntimeHints(hints, BankVault.class, BankInbox.class);

        for (Class<?> type :
                List.of(BankState.class, BankState.Remote.class, BankImportReview.Opening.class)) {
            assertThat(hints)
                    .as("JSON binding for %s", type.getName())
                    .matches(
                            reflection()
                                    .onType(type)
                                    .withMemberCategories(
                                            DECLARED_FIELDS, INVOKE_DECLARED_CONSTRUCTORS));
        }
    }
}

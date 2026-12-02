package org.openfinance.service.ai;

import lombok.RequiredArgsConstructor;
import lombok.experimental.Delegate;

/** Gives Spring AOT a concrete proxy target while the provider remains selectable at startup. */
@RequiredArgsConstructor
public class ConfiguredAIProvider implements AIProvider {
    @Delegate private final AIProvider provider;
}

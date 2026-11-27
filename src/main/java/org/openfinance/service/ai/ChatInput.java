package org.openfinance.service.ai;

import java.util.ArrayList;
import java.util.List;

/** A financial conversation ready for the configured provider, with roles kept separate. */
public record ChatInput(String instructions, List<Turn> turns) {
    public record Turn(String role, String content) {}

    public List<Turn> messages() {
        List<Turn> messages = new ArrayList<>(turns.size() + 1);
        messages.add(new Turn("system", instructions));
        messages.addAll(turns);
        return messages;
    }
}

package org.openfinance.dto;

import java.util.List;
import org.openfinance.entity.RecurringTransaction;

/** Counts cover the entire matching set, independently of the visible page. */
public record RecurringTransactionCounts(int active, int paused, int ended, int due) {
    public static RecurringTransactionCounts from(List<RecurringTransaction> schedules) {
        int active = 0;
        int paused = 0;
        int ended = 0;
        int due = 0;
        for (RecurringTransaction schedule : schedules) {
            if (schedule.isEnded()) {
                ended++;
            } else if (Boolean.TRUE.equals(schedule.getIsActive())) {
                active++;
                if (schedule.getNextOccurrence() != null && schedule.isDue()) {
                    due++;
                }
            } else {
                paused++;
            }
        }
        return new RecurringTransactionCounts(active, paused, ended, due);
    }
}

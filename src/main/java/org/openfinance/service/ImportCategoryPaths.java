package org.openfinance.service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.openfinance.entity.Category;

/** Canonical paths for category IDs from a single user's catalog. */
final class ImportCategoryPaths {
    private ImportCategoryPaths() {}

    static Map<Long, String> byId(List<Category> categories) {
        Map<Long, Category> owned = new HashMap<>();
        for (Category category : categories) {
            if (category.getId() != null) owned.put(category.getId(), category);
        }
        Map<Long, String> paths = new HashMap<>();
        for (Long id : owned.keySet()) {
            String path = path(id, owned);
            if (path != null) paths.put(id, path);
        }
        return paths;
    }

    private static String path(Long id, Map<Long, Category> owned) {
        List<String> names = new ArrayList<>();
        Set<Long> seen = new HashSet<>();
        while (id != null) {
            Category category = owned.get(id);
            // A missing parent or a cycle must never redirect a suggestion to another branch.
            if (category == null || !seen.add(id)) return null;
            names.add(0, category.getName());
            id = category.getParentId();
        }
        return String.join(":", names);
    }
}

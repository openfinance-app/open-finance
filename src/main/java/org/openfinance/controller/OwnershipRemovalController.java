package org.openfinance.controller;

import lombok.RequiredArgsConstructor;
import org.openfinance.service.OwnershipRemovalPolicy;
import org.openfinance.service.OwnershipRemovalPolicy.Review;
import org.openfinance.util.ControllerUtil;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class OwnershipRemovalController {
    private final OwnershipRemovalPolicy policy;

    @GetMapping("/real-estate/{id}/removal")
    public Review property(@PathVariable Long id, Authentication authentication) {
        return policy.reviewProperty(id, ControllerUtil.extractUserId(authentication));
    }

    @GetMapping("/assets/{id}/removal")
    public Review asset(@PathVariable Long id, Authentication authentication) {
        return policy.reviewAsset(id, ControllerUtil.extractUserId(authentication));
    }
}

package org.openfinance.controller;

import lombok.RequiredArgsConstructor;
import org.openfinance.config.EncryptionProperties;
import org.openfinance.config.ImportProperties;
import org.openfinance.dto.ImportConfigResponse;
import org.openfinance.dto.SecurityConfigResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Exposes public runtime configuration required by the unauthenticated UI. */
@RestController
@RequestMapping("/api/v1/config")
@RequiredArgsConstructor
public class ConfigController {

    private final EncryptionProperties encryptionProperties;
    private final ImportProperties importProperties;

    @org.springframework.beans.factory.annotation.Value("${application.registration.enabled:true}")
    private boolean registrationEnabled = true;

    @org.springframework.beans.factory.annotation.Value("${application.live-demo.enabled:false}")
    private boolean liveDemoEnabled;

    @GetMapping("/security")
    public SecurityConfigResponse getSecurityConfig() {
        return SecurityConfigResponse.builder()
                .registrationEnabled(registrationEnabled)
                .liveDemoEnabled(liveDemoEnabled)
                .encryptionEnabled(encryptionProperties.isEnabled())
                .build();
    }

    @GetMapping("/import")
    public ImportConfigResponse getImportConfig() {
        return ImportConfigResponse.builder()
                .skroogeJsonEnabled(importProperties.isSkroogeJsonEnabled())
                .build();
    }
}

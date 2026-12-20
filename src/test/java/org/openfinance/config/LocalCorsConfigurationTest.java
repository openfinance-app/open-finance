package org.openfinance.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.FileSystemResource;

class LocalCorsConfigurationTest {

    @Test
    @DisplayName("Local Compose defaults to HTTP with the Vite origin allowed and the proxy off")
    void localComposeDefaultsToHttp() throws IOException {
        assertThat(Files.readString(Path.of(".env.example")))
                .contains("LOCALHOST_HTTPS_ENABLED=false")
                .contains("APPLICATION_CORS_ALLOWED_ORIGINS=")
                .contains("http://localhost:3000");

        PropertySource<?> compose = loadYaml("docker-compose.yml");
        assertThat(compose.getProperty("services.app.extends.service"))
                .isEqualTo("app-https-${LOCALHOST_HTTPS_ENABLED:-false}");
        assertThat(compose.getProperty("services.local-https.extends.service"))
                .isEqualTo("proxy-https-${LOCALHOST_HTTPS_ENABLED:-false}");

        PropertySource<?> modes = loadYaml("docker/https/modes.yml");
        assertThat(modes.getProperty("services.app-https-false.ports[0]")).isEqualTo("8080:8080");
        assertThat(modes.getProperty("services.proxy-https-false.scale")).isEqualTo(0);
        assertThat(
                        modes.getProperty(
                                "services.app-https-false.environment.APPLICATION_CORS_ALLOWED_ORIGINS"))
                .asString()
                .contains("http://localhost:3000");
    }

    @Test
    @DisplayName("Local HTTPS publishes only the loopback proxy and allows its origin")
    void localHttpsUsesLoopbackProxy() throws IOException {
        PropertySource<?> modes = loadYaml("docker/https/modes.yml");
        assertThat(modes.getProperty("services.app-https-true.ports[0]")).isNull();
        assertThat(modes.getProperty("services.proxy-https-true.ports[0]"))
                .isEqualTo("127.0.0.1:8080:8443");
        assertThat(
                        modes.getProperty(
                                "services.app-https-true.environment.APPLICATION_CORS_ALLOWED_ORIGINS"))
                .asString()
                .startsWith("https://localhost:8080");
    }

    private PropertySource<?> loadYaml(String file) throws IOException {
        return new YamlPropertySourceLoader().load(file, new FileSystemResource(file)).getFirst();
    }
}

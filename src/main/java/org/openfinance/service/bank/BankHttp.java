package org.openfinance.service.bank;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;
import javax.net.ssl.HttpsURLConnection;
import lombok.RequiredArgsConstructor;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.springframework.stereotype.Component;

/**
 * Short-lived, bounded TLS calls. Never follow redirects, log upstream bodies or echo error URLs.
 */
@Component
@RequiredArgsConstructor
class BankHttp {
    private static final int LIMIT = 16 * 1024 * 1024;
    private final ObjectMapper json;

    String claim(URI uri) {
        return new String(send(uri, "POST", null, new byte[0], 8192, false), StandardCharsets.UTF_8)
                .trim();
    }

    String directory(URI uri) {
        return new String(send(uri, "GET", null, null, LIMIT, true), StandardCharsets.UTF_8);
    }

    JsonNode json(String method, URI uri, String auth, Object body) {
        try {
            byte[] result =
                    send(
                            uri,
                            method,
                            auth,
                            body == null ? null : json.writeValueAsBytes(body),
                            LIMIT,
                            false);
            if (result.length == 0) return json.nullNode();
            return json.reader()
                    .with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                    .readTree(result);
        } catch (IOException e) {
            throw new BankSyncException(Code.INVALID_DATA);
        }
    }

    private byte[] send(
            URI uri, String method, String auth, byte[] body, int limit, boolean directory) {
        if (!"https".equals(uri.getScheme()) || uri.getRawUserInfo() != null)
            throw new BankSyncException(Code.INVALID_SETUP);
        HttpsURLConnection http = null;
        try {
            http = (HttpsURLConnection) uri.toURL().openConnection();
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setConnectTimeout(directory ? 3000 : 10000);
            http.setReadTimeout(directory ? 7000 : 30000);
            http.setRequestMethod(method);
            if (directory) {
                http.setRequestProperty(
                        "Accept",
                        "application/json, text/html, text/javascript, application/javascript");
                http.setRequestProperty("Accept-Encoding", "gzip");
            } else
                http.setRequestProperty("Accept", auth == null ? "text/plain" : "application/json");
            http.setRequestProperty("User-Agent", "OpenFinance/1.0");
            if (auth != null) http.setRequestProperty("Authorization", auth);
            if (body != null) {
                http.setDoOutput(true);
                http.setFixedLengthStreamingMode(body.length);
                if (body.length > 0) http.setRequestProperty("Content-Type", "application/json");
                try (OutputStream stream = http.getOutputStream()) {
                    stream.write(body);
                }
            }
            int status = http.getResponseCode();
            if (status == 401 || status == 403) throw new BankSyncException(Code.AUTHORIZATION);
            if (status == 429) throw new BankSyncException(Code.RATE_LIMIT);
            if (status == 400 || status == 422) throw new BankSyncException(Code.INVALID_SETUP);
            if (status < 200 || status >= 300) throw new BankSyncException(Code.PROVIDER);
            if (directory && status != 200) throw new BankSyncException(Code.INCOMPLETE);
            try (InputStream raw = http.getInputStream();
                    InputStream input =
                            directory && "gzip".equalsIgnoreCase(http.getContentEncoding())
                                    ? new GZIPInputStream(raw)
                                    : raw) {
                byte[] result = input.readNBytes(limit + 1);
                if (result.length > limit) throw new BankSyncException(Code.INCOMPLETE);
                return result;
            }
        } catch (IOException | IllegalArgumentException e) {
            throw new BankSyncException(Code.PROVIDER);
        } finally {
            if (http != null) http.disconnect();
        }
    }
}

package org.openfinance.service.bank;

import static org.openfinance.service.bank.BankData.array;
import static org.openfinance.service.bank.BankData.currency;
import static org.openfinance.service.bank.BankData.date;
import static org.openfinance.service.bank.BankData.field;
import static org.openfinance.service.bank.BankData.hash;
import static org.openfinance.service.bank.BankData.money;
import static org.openfinance.service.bank.BankData.required;
import static org.openfinance.service.bank.BankData.text;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Challenge;
import org.openfinance.dto.BankApi.ChallengeKind;
import org.openfinance.dto.BankApi.Institution;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.dto.BankApi.Setup;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.service.bank.BankState.Remote;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
class SophtronConnector implements BankConnector {
    private static final String API = "https://api.sophtron.com/api/";
    private final BankHttp http;
    private final ObjectMapper json;

    @Override
    public Provider provider() {
        return Provider.SOPHTRON;
    }

    @Override
    public List<Institution> institutions(Setup request) {
        BankState state = new BankState();
        credentials(state, request);
        return search(state, required(request.search()));
    }

    List<Institution> search(BankState state, String query) {
        JsonNode response =
                post(state, "Institution/GetInstitutionByName", Map.of("InstitutionName", query));
        List<Institution> result = new ArrayList<>();
        for (JsonNode node : array(response, "Institutions", "institutions")) {
            result.add(
                    new Institution(
                            field(node, "InstitutionID", "InstitutionId"),
                            field(node, "InstitutionName", "Name")));
        }
        return result;
    }

    private void credentials(BankState state, Setup request) {
        if (request.clientId() != null || state.clientId == null) {
            state.clientId = required(request.clientId());
            state.secret = required(request.secret());
        }
        if (!state.clientId.matches("[a-zA-Z0-9_-]+"))
            throw new BankSyncException(Code.INVALID_SETUP);
    }

    @Override
    public String begin(BankState state, Setup request) {
        credentials(state, request);
        if (request.institutionId() != null) {
            Institution institution =
                    search(state, required(request.search())).stream()
                            .filter(row -> row.id().equals(request.institutionId()))
                            .findFirst()
                            .orElseThrow(() -> new BankSyncException(Code.INVALID_SETUP));
            state.name = institution.name();
            state.institutionId = institution.id();
        }
        if (request.username() == null
                || request.password() == null
                || request.password().isBlank()) throw new BankSyncException(Code.INVALID_SETUP);
        JsonNode tracker =
                post(
                        state,
                        "UserInstitution/CreateUserInstitution",
                        Map.of(
                                "UserID",
                                state.clientId,
                                "InstitutionID",
                                required(state.institutionId),
                                "UserName",
                                required(request.username()),
                                "Password",
                                request.password(),
                                "PIN",
                                Objects.toString(request.pin(), "")));
        state.session = field(tracker, "UserInstitutionID", "UserInstitutionId");
        start(state, tracker);
        return null;
    }

    private void start(BankState state, JsonNode tracker) {
        state.job = field(tracker, "JobID", "JobId");
        state.started = Instant.now();
        state.challenge = null;
    }

    @Override
    public void refresh(BankState state, List<String> keys) {
        state.refreshQueue = new ArrayList<>(keys);
        startNext(state);
    }

    private void startNext(BankState state) {
        if (state.refreshQueue.isEmpty()) return;
        Remote account = state.account(state.refreshQueue.removeFirst());
        start(
                state,
                post(
                        state,
                        "UserInstitutionAccount/RefreshUserInstitutionAccount",
                        Map.of("AccountID", account.id())));
    }

    @Override
    public void complete(BankState state, Reply reply) {
        if (state.job == null
                || state.started == null
                || state.started.plusSeconds(900).isBefore(Instant.now()))
            throw new BankSyncException(Code.EXPIRED);
        if (state.challenge != null) {
            answer(state, reply.answers());
            state.challenge = null;
            return;
        }
        JsonNode job = post(state, "Job/GetJobInformationByID", Map.of("JobID", state.job));
        if (!job.isObject() || job.isEmpty()) throw new BankSyncException(Code.INVALID_DATA);
        String status = Objects.toString(text(job, "LastStatus"), "");
        if (job.path("SuccessFlag").asBoolean()
                || "Completed".equals(status) && !job.path("SuccessFlag").isBoolean()) {
            state.job = null;
            startNext(state);
            return;
        }
        // SuccessFlag is nullable while a job is still running. An explicit failure is terminal.
        if (job.path("SuccessFlag").isBoolean()) throw new BankSyncException(Code.AUTHORIZATION);
        state.challenge = challenge(job);
        if (state.challenge == null
                && status.toLowerCase(Locale.ROOT)
                        .matches(".*(completed|timeout|failed|failure|error).*"))
            throw new BankSyncException(Code.AUTHORIZATION);
    }

    private Challenge challenge(JsonNode job) {
        if (text(job, "SecurityAnswer") == null && !prompts(job, "SecurityQuestion").isEmpty())
            return new Challenge(ChallengeKind.QUESTIONS, prompts(job, "SecurityQuestion"));
        if (text(job, "TokenChoice") == null
                && !job.path("TokenSentFlag").asBoolean()
                && !prompts(job, "TokenMethod").isEmpty())
            return new Challenge(ChallengeKind.METHOD, prompts(job, "TokenMethod"));
        if (text(job, "TokenInput") == null
                && (job.path("TokenSentFlag").asBoolean()
                        || text(job, "TokenInputName") != null
                        || "TokenInput".equals(text(job, "LastStep"))))
            return new Challenge(ChallengeKind.CODE, List.of());
        if (text(job, "TokenRead") != null && !job.path("VerifyPhoneFlag").asBoolean())
            return new Challenge(ChallengeKind.PHONE, List.of(field(job, "TokenRead")));
        if (text(job, "CaptchaImage") != null && text(job, "CaptchaInput") == null)
            return new Challenge(ChallengeKind.CAPTCHA, List.of(field(job, "CaptchaImage")));
        return null;
    }

    private List<String> prompts(JsonNode job, String field) {
        JsonNode node = job.path(field);
        if (node.isTextual() && node.asText().stripLeading().startsWith("[")) {
            try {
                node = json.readTree(node.asText());
            } catch (JsonProcessingException ex) {
                throw new BankSyncException(Code.INVALID_DATA);
            }
        }
        if (node.isArray()) {
            List<String> prompts = new ArrayList<>();
            node.forEach(value -> prompts.add(value.asText()));
            return prompts;
        }
        return text(job, field) == null ? List.of() : List.of(text(job, field));
    }

    private void answer(BankState state, List<String> answers) {
        Challenge challenge = state.challenge;
        int expected = challenge.kind() == ChallengeKind.QUESTIONS ? challenge.prompts().size() : 1;
        if (answers == null
                || answers.size() != expected
                || answers.stream().anyMatch(String::isBlank))
            throw new BankSyncException(Code.CHALLENGE);
        String input = answers.getFirst();
        switch (challenge.kind()) {
            case QUESTIONS -> post(
                    state,
                    "Job/UpdateJobSecurityAnswer",
                    Map.of(
                            "JobID",
                            state.job,
                            "SecurityAnswer",
                            json.valueToTree(answers).toString()));
            case CAPTCHA -> post(
                    state,
                    "Job/UpdateJobCaptcha",
                    Map.of("JobID", state.job, "CaptchaInput", input));
            case METHOD -> {
                if (!challenge.prompts().contains(input))
                    throw new BankSyncException(Code.CHALLENGE);
                post(
                        state,
                        "Job/UpdateJobTokenInput",
                        Map.of("JobID", state.job, "TokenChoice", input));
            }
            case CODE -> post(
                    state,
                    "Job/UpdateJobTokenInput",
                    Map.of("JobID", state.job, "TokenInput", input));
            case PHONE -> {
                if (!"true".equals(input)) throw new BankSyncException(Code.CHALLENGE);
                post(
                        state,
                        "Job/UpdateJobTokenInput",
                        Map.of("JobID", state.job, "VerifyPhoneFlag", true));
            }
        }
    }

    @Override
    public Snapshot read(BankState state, Map<String, LocalDate> starts, LocalDate today) {
        String accountId = state.syncAccountId();
        JsonNode response =
                post(
                        state,
                        "UserInstitution/GetUserInstitutionAccounts",
                        Map.of("UserInstitutionID", state.session));
        List<Remote> accounts = new ArrayList<>();
        Map<String, List<Entry>> entries = new HashMap<>();
        for (JsonNode node : array(response, "Accounts", "accounts")) {
            if (accountId != null && !accountId.equals(text(node, "AccountID", "AccountId")))
                continue;
            Remote remote = remote(node, state.name);
            if (remote == null) continue;
            accounts.add(remote);
            LocalDate since = starts.get(remote.key());
            if (since != null) entries.put(remote.key(), transactions(state, remote, since, today));
        }
        state.replaceAccounts(accounts);
        return new Snapshot(entries);
    }

    private Remote remote(JsonNode node, String institutionName) {
        String id = field(node, "AccountID", "AccountId");
        String kind =
                Objects.toString(text(node, "AccountType"), "")
                        + " "
                        + Objects.toString(text(node, "AccountSubType", "SubType"), "");
        if (BankData.excluded(text(node, "AccountType"))
                || BankData.excluded(kind)
                || kind.isBlank() && BankData.excluded(text(node, "AccountName", "Name")))
            return null;
        String unit = currency(Objects.toString(text(node, "BalanceCurrency", "Currency"), "USD"));
        String name = field(node, "AccountName", "Name");
        String number = text(node, "AccountNumber");
        if (number != null && number.length() > 4)
            name += " ••" + number.substring(number.length() - 4);
        return new Remote(
                        hash(id),
                        id,
                        name,
                        unit,
                        kind.toLowerCase(Locale.ROOT).contains("saving")
                                ? AccountType.SAVINGS
                                : AccountType.CHECKING,
                        institutionName)
                .withBalance(
                        money(text(node, "AccountBalance", "Balance")),
                        text(
                                node,
                                "BalanceDate",
                                "LastUpdated",
                                "LastUpdatedDate",
                                "LastUpdateDate"),
                        false);
    }

    private List<Entry> transactions(
            BankState state, Remote account, LocalDate since, LocalDate today) {
        JsonNode response =
                post(
                        state,
                        "Transaction/GetTransactionsByTransactionDate",
                        Map.of(
                                "AccountID",
                                account.id(),
                                "StartDate",
                                since.toString(),
                                "EndDate",
                                today.plusDays(1).toString()));
        List<Entry> entries = new ArrayList<>();
        for (JsonNode tx : array(response, "Transactions", "transactions")) {
            String status =
                    Objects.toString(text(tx, "Status", "TransactionStatus"), "")
                            .toLowerCase(Locale.ROOT);
            if (tx.path("Pending").asBoolean()
                    || tx.path("IsPending").asBoolean()
                    || tx.path("PendingFlag").asBoolean()
                    || status.matches(".*(pend|void|cancel|process|authoriz|declin).*")) continue;
            BigDecimal amount = money(field(tx, "Amount", "TransactionAmount"));
            String type = Objects.toString(text(tx, "Type", "TransactionType"), "");
            if (type.equalsIgnoreCase("Debit")) amount = amount.abs().negate();
            if (type.equalsIgnoreCase("Credit")) amount = amount.abs();
            String unit =
                    currency(
                            Objects.toString(
                                    text(tx, "Currency", "TransactionCurrency"),
                                    account.currency()));
            entries.add(
                    new Entry(
                            text(tx, "TransactionID", "TransactionId", "ID"),
                            date(field(tx, "PostDate", "PostedDate", "TransactionDate", "Date")),
                            amount,
                            unit,
                            text(tx, "Merchant", "Payee"),
                            text(tx, "Description"),
                            text(tx, "Memo")));
        }
        return entries;
    }

    private JsonNode post(BankState state, String method, Map<String, ?> body) {
        String path = method.substring(method.lastIndexOf('/')).toLowerCase(Locale.ROOT);
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(Base64.getDecoder().decode(state.secret), "HmacSHA256"));
            byte[] signature = mac.doFinal(("POST\n" + path).getBytes(StandardCharsets.UTF_8));
            String auth =
                    "FIApiAUTH:"
                            + state.clientId
                            + ":"
                            + Base64.getEncoder().encodeToString(signature)
                            + ":"
                            + path;
            return http.json("POST", URI.create(API + method), auth, body);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw new BankSyncException(Code.INVALID_SETUP);
        }
    }
}

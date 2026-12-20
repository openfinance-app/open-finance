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
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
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
    // https://github.com/sophtron/ucw-app/blob/18a06e8a23375fdf5b3f3518413fdb4d425f1e9e/packages/sophtron-adapter/src/testInstitutions.ts
    private static final Set<String> TEST_BANKS =
            Set.of(
                    "926623ca-5952-4921-8f77-2023f1cdde8e", // NoMFA
                    "8d0d9991-5e35-4b82-afa4-e93695e5ca7d", // All challenges
                    "8ad00f00-72b7-4642-a0de-b3f31e08510a", // Captcha
                    "8809dee7-9e23-4039-a723-02bc01fce0f2", // SecurityQuestion
                    "8f32ccc1-acaf-4e6b-93b8-1f2cd398647d", // Multiple questions
                    "337fe0c2-476e-46f5-a360-bf33f9fe1937", // Token
                    "0fe7236b-079a-4fe6-aed9-cf194790a553"); // TokenRead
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
        // Refresh each linked ID. An institution refresh can finish without populating
        // transaction history for the accounts returned by the original login.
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
    public boolean complete(BankState state, Reply reply) {
        if (state.job == null
                || state.started == null
                || state.started.plusSeconds(900).isBefore(Instant.now()))
            throw new BankSyncException(Code.EXPIRED);
        if (state.challenge != null) {
            answer(state, reply.answers());
            state.challenge = null;
            return true;
        }
        JsonNode job = post(state, "Job/GetJobInformationByID", Map.of("JobID", state.job));
        if (!job.isObject() || job.isEmpty()) throw new BankSyncException(Code.INVALID_DATA);
        String status = Objects.toString(text(job, "LastStatus"), "");
        // LastStatus describes one step. "LogInPanel" can be completed while the job
        // is still waiting for MFA or downloading the account history.
        if (job.path("SuccessFlag").asBoolean()) {
            state.job = null;
            startNext(state);
            return true;
        }
        // SuccessFlag is nullable while a job is still running. An explicit failure is terminal.
        if (job.path("SuccessFlag").isBoolean()) throw new BankSyncException(Code.AUTHORIZATION);
        state.challenge = challenge(job);
        if (state.challenge == null
                && status.toLowerCase(Locale.ROOT).matches(".*(timeout|failed|failure|error).*"))
            throw new BankSyncException(Code.AUTHORIZATION);
        return state.challenge != null;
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
        Map<String, Code> issues = new HashMap<>();
        for (JsonNode node : array(response, "Accounts", "accounts")) {
            if (accountId != null
                    && !accountId.equals(text(node, "AccountID", "AccountId", "accountID")))
                continue;
            Remote remote = remote(node, state, issues);
            if (remote == null) continue;
            accounts.add(remote);
            LocalDate since = starts.get(remote.key());
            if (since == null || issues.containsKey(remote.key())) continue;
            Code issue = state.currencyIssue(remote);
            if (issue != null) issues.put(remote.key(), issue);
            else
                entries.put(
                        remote.key(), transactions(state, state.resolved(remote), since, today));
        }
        if (state.institutionId != null
                && TEST_BANKS.contains(state.institutionId.toLowerCase(Locale.ROOT))) {
            // These simulators append a fresh copy of the same sample accounts on
            // every refresh. Keep existing links even if a copy appears first.
            Set<String> shown = new HashSet<>();
            for (Remote account : accounts) {
                if (starts.containsKey(account.key())) shown.add(account.name());
            }
            accounts.removeIf(a -> !starts.containsKey(a.key()) && !shown.add(a.name()));
        }
        state.replaceAccounts(accounts);
        return new Snapshot(entries, false, issues);
    }

    private Remote remote(JsonNode node, BankState state, Map<String, Code> issues) {
        String id = field(node, "AccountID", "AccountId", "accountID");
        String key = hash(id);
        String accountType = text(node, "AccountType", "accountType");
        String kind =
                Objects.toString(accountType, "")
                        + " "
                        + Objects.toString(
                                text(node, "AccountSubType", "SubType", "accountSubType"), "");
        if (BankData.excluded(accountType)
                || BankData.excluded(kind)
                || kind.isBlank()
                        && BankData.excluded(text(node, "AccountName", "Name", "accountName")))
            return null;
        String unit = accountCurrency(node, key, issues);
        if (Remote.UNKNOWN_CURRENCY.equals(unit) && !issues.containsKey(key))
            unit = detailCurrency(state, id, key, issues);
        String name = field(node, "AccountName", "Name", "accountName");
        String number = text(node, "AccountNumber", "accountNumber");
        if (number != null && number.length() > 4)
            name += " ••" + number.substring(number.length() - 4);
        return new Remote(
                        key,
                        id,
                        name,
                        unit,
                        kind.toLowerCase(Locale.ROOT).contains("saving")
                                ? AccountType.SAVINGS
                                : AccountType.CHECKING,
                        state.name)
                .withBalance(
                        money(text(node, "AccountBalance", "Balance", "balance")),
                        text(
                                node,
                                "BalanceDate",
                                "LastUpdated",
                                "lastUpdated",
                                "LastUpdatedDate",
                                "LastUpdateDate"),
                        false);
    }

    private String accountCurrency(JsonNode node, String key, Map<String, Code> issues) {
        String balance = currency(text(node, "BalanceCurrency", "balanceCurrency"));
        String account = currency(text(node, "Currency", "currency"));
        if (Remote.UNKNOWN_CURRENCY.equals(balance)) return account;
        if (Remote.UNKNOWN_CURRENCY.equals(account) || balance.equals(account)) return balance;
        issues.put(key, Code.MULTIPLE_CURRENCIES);
        return Remote.UNKNOWN_CURRENCY;
    }

    private String detailCurrency(
            BankState state, String id, String key, Map<String, Code> issues) {
        // BalanceCurrency can be just a symbol. Only accept codes for this exact account.
        if (issues.containsValue(Code.RATE_LIMIT)) return Remote.UNKNOWN_CURRENCY;
        try {
            JsonNode details =
                    post(
                            state,
                            "UserInstitutionAccount/GetUserInstitutionAccountByID",
                            Map.of("AccountID", id));
            String accountId = text(details, "AccountID", "AccountId", "accountID");
            if (accountId != null && !id.equals(accountId)) return Remote.UNKNOWN_CURRENCY;
            return accountCurrency(details, key, issues);
        } catch (BankSyncException ex) {
            if (ex.getCode() == Code.AUTHORIZATION) throw ex;
            if (ex.getCode() == Code.RATE_LIMIT) issues.put(key, ex.getCode());
            return Remote.UNKNOWN_CURRENCY;
        }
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
            String unit = currency(text(tx, "Currency", "currency"));
            if (Remote.UNKNOWN_CURRENCY.equals(unit))
                unit = currency(text(tx, "TransactionCurrency", "transactionCurrency"));
            if (Remote.UNKNOWN_CURRENCY.equals(unit)) unit = account.currency();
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

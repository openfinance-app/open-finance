# CI checks

CI runs backend `spotless:check verify`, frontend tests/build/lint/Prettier,
Dependency-Check, npm audit, and packaged Chromium/mobile tests. The tag
publishing workflow depends on the reusable SQLite, PostgreSQL, frontend and
browser workflows. A failed required job prevents publishing.

## Dependency applicability reviews

On 2026-12-20 we checked the 25 findings in a fresh Dependency-Check report
against the linked advisories, the application source and the packaged JAR.
Dependency-Check grouped 23 Maven artifacts under five entries. We also checked
the modules listed under `relatedDependencies` in the JSON report. Each rule in
[the review file](dependency-check-suppressions.xml) specifies the module names,
an exact version, the CVE identifiers and why the issue does not apply. The rules
expire on 2027-03-20.

- Tomcat serves Spring MVC. WebFlux and Reactor Netty handle outbound calls.
  The SPA uses a fixed forward to `index.html`. The chat compatibility endpoint
  returns a buffered string, without SSE view fragments or `ServerResponse.sse`.
- `SecurityConfig` uses stateless JWT authentication. The app does not configure
  WebAuthn. The JAR contains no embedded LDAP server or OAuth2 DPoP decoder.
- The native queries in `ExchangeRateRepository` and `ImportSessionRepository`
  take scalar parameters. None accepts `Sort` or `Pageable`.
- The LangChain advisory concerns a Python package. This application uses
  Java LangChain4j.

These decisions do not patch the dependencies. Recheck the relevant advisories
when enabling a feature, changing the server or updating a dependency. Before
renewing any rule, compare the current advisory with the source, the packaged
libraries and a fresh report with that rule inactive. Plan a platform upgrade
for fixes available only in the newer open source major or commercial releases
of Spring Framework and Spring Security.

`mvn dependency-check:check` downloads official NVD bulk feeds and uses the Java and
JavaScript analyzers, including RetireJS. The .NET analyzer is disabled because this
build contains no .NET assemblies. OSS Index is disabled because it requires a
separate authenticated service; NVD/RetireJS remain required. The gate fails for an
unreviewed CVSS score of 7 or higher, or scanner/update errors. Offline execution
against stale data is not equivalent to a fresh release scan.

## Packaged browser checks

After `npm ci` and `npx playwright install --with-deps chromium` in `openfinance-ui`,
run `python3 scripts/run-browser-tests.py` from the repository root. It builds the
UI and JAR, serves them with encryption enabled, creates only synthetic accounts in
an owned temporary database, runs Playwright without retries, and stops the process.
Reports and failed-test traces are under `target/browser-tests/`.

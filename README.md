# IFS WIS Playwright + Python + AI Quality Engineering

Version 2.0.0 — Windows-friendly automation project with Playwright/TypeScript, Python report checks, GitHub Actions CI, and optional LLM evaluation.

## What is preserved from the supplied project

The existing IFS WIS workflow has been retained: API authentication, exact-filename duplicate cleanup, WIS form creation, PDF upload, SFTP status check, form-file update, file-record resolution, dynamic paragraph polling, paragraph-hash collection, activity retrieval, activity-level expected-value validation, and JSON/Markdown reporting. Existing expected test data and the supplied sample PDF are retained.

The activity validator continues to evaluate each expected activity against one selected activity record; it does not combine values from unrelated locations. The default threshold remains four matching expected values per activity, with field-level mismatches still reported.

## Project structure

```text
ifs-wis-playwright-validation/
├── .github/workflows/
│   ├── ci.yml                    # PR/push: typecheck + unit + Python tests
│   ├── ifs-integration.yml       # Manual IFS run on private-network Windows runner
│   └── ai-evaluation.yml         # Manual DeepEval + Promptfoo evaluation
├── ai-evaluation/
│   └── promptfooconfig.yaml      # Example prompt evaluation suite
├── docs/
│   └── CI-CD-SETUP.md
├── pages/                       # Reserved for page objects
├── fixtures/                    # Reserved for shared Playwright fixtures
├── tests/
│   ├── api/                     # IFS API integration and auth tests
│   ├── ui/                      # Optional browser UI tests
│   └── unit/                    # Local validator tests (no IFS credentials)
├── python/
│   ├── validators/              # Python report validation
│   ├── tests/                   # Python unit tests
│   ├── ai_evaluation/            # Optional DeepEval example
│   └── runner.py                # Report quality-gate CLI
├── test-data/                   # Expected WIS data + source PDF
├── utils/                       # HTTP, config, polling, validation, reports
├── reports/                     # Generated reports (not committed)
├── .env.example
├── package.json
├── requirements.txt
├── requirements-ai.txt
└── playwright.config.ts
```

`pages/` and `fixtures/` are extension points for future UI automation; the existing API-first WIS workflow does not need artificial page objects.

## Prerequisites

- Node.js 20+ (CI uses Node 22)
- Python 3.10+ (CI uses Python 3.12)
- Git
- Access to the authorized IFS test environment for integration runs
- A valid, unexpired IFS test API token

## Local setup on Windows PowerShell

```powershell
# 1. Open the project folder
cd .\ifs-wis-playwright-validation

# 2. Install Node dependencies
npm ci

# 3. Install Playwright Chromium (needed for optional UI tests)
npx playwright install chromium

# 4. Create your local environment file
Copy-Item .env.example .env
# Edit .env and set BASE_URL, API_TOKEN, AUTH_SCHEME and USER_ID

# 5. Install Python test dependency
py -m pip install -r requirements.txt
```

Do not commit `.env`. The supplied archive included a populated API token; that file has deliberately not been copied into this updated package. Rotate/revoke that token in the IFS environment before using the updated project, because it was included in an uploaded archive.

## Run commands

```powershell
# Static TypeScript check
npm run typecheck

# Local Playwright validator tests; no IFS token or network required
npm run test:unit

# Python report-validator unit tests
py -m pytest python/tests -q

# Full WIS integration workflow (requires .env, valid token and IFS network access)
npm run test:wis

# API tests, including authentication check and WIS workflow
npm run test:api

# Optional UI test (configure the real login flow/selectors first)
$env:RUN_UI_TEST = "true"
npm run test:ui

# Open the HTML report
npm run report
```

`npm test` runs the safe local unit suite only. It does not accidentally call the IFS environment. Use `npm run test:wis` explicitly for the live integration workflow because it can delete an existing IFS file whose filename exactly matches the configured source PDF.

## GitHub Actions setup

### 1. Create repository secrets and variables

In GitHub: **Settings → Secrets and variables → Actions**.

Repository secrets:

| Name | Value |
|---|---|
| `BASE_URL` | IFS test environment base URL, e.g. `https://192.168.1.125:8000` |
| `API_TOKEN` | Newly rotated IFS test API token |
| `OPENAI_API_KEY` | Optional; needed only for the manual AI evaluation workflow |
| `LANGSMITH_API_KEY` | Optional; reserved for LangSmith tracing/integration |

Repository variables:

| Name | Default | Purpose |
|---|---|---|
| `AUTH_SCHEME` | `Token` | Use `Bearer` only if the IFS API expects it |
| `USER_ID` | `271` | IFS test user ID |

Never put tokens in workflow YAML, test data, logs, or committed `.env` files.

### 2. Standard CI workflow

`ci.yml` runs automatically on pushes and pull requests to `main` and `develop`. It performs:

1. TypeScript type checking
2. Playwright unit/validator tests
3. Python report-validator unit tests
4. Uploads test artifacts when available

This workflow does not need IFS credentials and does not access the private IFS host.

### 3. IFS integration workflow — Windows self-hosted runner

The IFS host in the supplied configuration uses a private network address. A normal GitHub-hosted runner cannot reach a private LAN address unless a separately secured network route is provided. The recommended setup is a dedicated Windows self-hosted GitHub Actions runner inside the authorized network.

In GitHub: **Settings → Actions → Runners → New self-hosted runner → Windows → x64**. Follow the exact commands displayed by GitHub to download, configure, and install the runner service. Ensure the runner machine has Node.js 22, Python 3.12, Git, and access to the IFS test host.

Then run **Actions → IFS WIS Integration Tests → Run workflow**. The workflow:

- Validates `BASE_URL` and `API_TOKEN` are configured
- Installs Node/Python dependencies and Chromium
- Runs `npm run test:wis`
- Validates the generated JSON report
- Uploads Playwright traces, HTML/JUnit reports, and WIS reports

The optional UI test input is disabled by default. Enable it only after configuring the application's actual browser login flow and selectors in `tests/ui/wis-ui.spec.ts`.

Treat self-hosted runners as privileged infrastructure: use a dedicated machine, restrict repository access, do not run untrusted pull-request code on it, and keep its OS and dependencies patched.

### 4. Optional AI evaluation workflow

Set the `OPENAI_API_KEY` repository secret, then run **Actions → Optional AI Quality Evaluation → Run workflow**. It runs:

- DeepEval sample answer-relevancy evaluation
- Promptfoo sample context-grounding / abstention checks

The examples are starter tests, not application-specific acceptance criteria. Replace the example context, prompts, expected answers, metrics and thresholds with approved IFS product evaluation data before treating results as release gates. Do not upload sensitive or classified content to external model providers.

Ragas is included in `requirements-ai.txt` as an optional dependency. Before enabling a Ragas CI gate, prepare a representative and approved RAG evaluation dataset containing questions, reference answers, retrieved contexts and generated responses; choose metrics and thresholds appropriate to the product. LangSmith credentials are reserved for a future tracing integration; tracing is off by default.

## Environment variables

See `.env.example` for the complete list of API route overrides, timeouts, polling intervals, TLS behavior, and validation thresholds. The existing defaults from the supplied project are retained. Change route paths only when the target IFS deployment requires it.

For production-like environments, set `IGNORE_HTTPS_ERRORS=false` and install/trust the correct internal CA certificate rather than bypassing TLS validation.

## Reports and artifacts

- `reports/wis-validation-report.json`: complete diagnostics and field/activity outcomes
- `reports/wis-validation-report.md`: readable activity and field-level summary
- `reports/junit.xml`: JUnit test result output
- `playwright-report/`: Playwright HTML report
- `test-results/`: traces, screenshots and videos retained according to Playwright configuration

Generated report files are ignored by Git and uploaded as workflow artifacts.

## Important operational behavior

- The WIS test deletes only existing records with the exact source PDF filename, then verifies deletion. Run it only against an authorized test account and test environment.
- The sample `expected-wis.json` and sample PDF are paired; update them together when changing the test document.
- The test-data and API response content may be sensitive. Review retention and access policies before publishing workflow artifacts.
- A passing threshold is not a guarantee that every field is correct. Review field-level mismatches in the report.
- The provided UI test is intentionally opt-in and requires environment-specific selectors/authentication.

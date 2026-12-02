# OrangeHRM Playwright Automation

A TypeScript and Playwright Test starter framework for the OrangeHRM demo application. It uses Page Objects, composable fixtures, separated test data, three-browser projects, and failure diagnostics.

## Project structure

```text
.
├── config/
│   └── environment.ts       # Validated environment settings and defaults
├── fixtures/
│   └── auth.fixture.ts      # Page Object and authenticated-page fixtures
├── pages/
│   ├── BasePage.ts          # Shared navigation behavior
│   ├── DashboardPage.ts     # Dashboard-specific locators and readiness
│   ├── LeavePage.ts         # Leave module readiness
│   ├── LoginPage.ts         # Login-specific locators and actions
│   ├── MainNavigationPage.ts # Primary navigation and logout
│   └── PimPage.ts           # PIM list and Add Employee entry point
├── test-data/
│   └── users.ts             # Named, reusable demo-user data
├── tests/
│   ├── login.spec.ts        # Login scenarios and user-facing assertions
│   ├── employee-management.spec.ts # Employee lifecycle and validation
│   ├── recruitment.spec.ts  # Vacancy lifecycle and search
│   ├── recruitment-candidates.spec.ts # Candidate lifecycle and validation
│   ├── recruitment-hiring.spec.ts # Two-candidate hiring workflow
│   ├── leave-management.spec.ts # Leave lifecycle, negative and edge scenarios
│   ├── performance-review.spec.ts # HR, employee and supervisor review workflow
│   └── smoke.spec.ts        # Post-deployment smoke checks
├── utils/
│   ├── authState.ts         # Shared path for generated admin storage state
│   ├── regex.ts             # Escapes dynamic strings used in URL assertions
│   ├── recruitment.ts       # Shared recruitment test helpers
│   └── routes.ts            # Central application route constants
├── .env.example             # Local configuration template (safe to commit)
├── .gitignore
├── package-lock.json        # Reproducible dependency resolution
├── package.json
├── playwright.config.ts
└── tsconfig.json
```

## Requirements and setup

- Node.js 20 or newer
- npm

```bash
npm install
npx playwright install chromium firefox webkit
Copy-Item .env.example .env
```

On macOS/Linux, use `cp .env.example .env` in place of `Copy-Item`.

The demo credentials are public sample credentials, not secrets. `BASE_URL`, `ORANGEHRM_USERNAME`, and `ORANGEHRM_PASSWORD` in `.env` can be changed for another environment. `BASE_URL` is checked as an absolute HTTP(S) URL when the configuration is loaded.

## Running tests

```bash
npm test
npm run test:smoke
npm run test:headed
npm run test:ui
npm run report
npm run typecheck
```

The default run executes the suite in Chromium, Firefox, and WebKit. Tests within each browser project share one page and browser context so the headed run can be recorded as a continuous session; they run serially, and the browser closes when that project's tests finish. CI retries failures twice. HTML reports are written to `playwright-report/`; `test-results/` stores failure artifacts.

For a single continuous recording in Chromium, run `npm run test:headed -- --project=chromium`.

Run the recruitment workflow with `npx playwright test tests/recruitment.spec.ts --project=chromium`.
It creates and deletes a uniquely named vacancy, and requires the seeded Software Engineer
job title and `manda akhil user` hiring manager. Skills are stored in the vacancy description
because the vacancy form has no separate skills field. The test disables public posting and
attempts cleanup even if a later step fails.

Run employee management with `npx playwright test employee-management.spec.ts --project=chromium`.
HR and supervisor scenarios search for nonexistent employee IDs and names and verify that
the free-text searches return no records. The supervisor scenario creates temporary users
and employees and removes them after the test; use a disposable test instance.

Run the candidate scenarios with `npx playwright test tests/recruitment-candidates.spec.ts --project=chromium`.
They create uniquely identified candidates, upload and download a text resume, search and
delete records, and check required fields, email, name characters, file types and the 1 MB
resume limit. Cleanup searches by a unique keyword, including when a name is corrupted.
The emoji-name preservation test currently fails against the demo: it stores the emoji as `?`.

Run the end-to-end hiring workflow with
`npx playwright test tests/recruitment-hiring.spec.ts --project=chromium`.
It creates its own vacancy, creates and verifies one candidate via the API, and adds another
through the UI. It rejects the API-created candidate and shortlists, interviews, offers and
hires the other. It verifies the new PIM employee and cleans up the employee,
candidates, vacancy and temporary hiring manager via the API, verifying identities before
deletion. It requires the seeded Software Engineer job title and uses the temporary manager
as interviewer. The UI workflow expects the application language to remain English.

Run leave management with `npx playwright test leave-management.spec.ts --project=chromium`.
This mutating suite is intended for a disposable test instance, not production. It creates
unique employee and supervisor accounts and a unique Annual Leave type, assigns 20 days,
applies for and approves three working days, and verifies the 17-day balance. Separate
negative tests exercise entitlement validation (including non-numeric values through the form
and API), invalid dates, nonexistent employees in entitlement assignment and supervisor
leave search, an empty supervisor search,
unauthorized approval, pending status and balance restoration after cancellation. Edge tests
cover fractional entitlements, single-day and half-day requests, repeat approval, mixed
statuses for the same leave type, and half-day balance calculations. Run just the edge
tests with `npx playwright test leave-management.spec.ts --project=chromium --grep=edge`.
The suite uses the configured administrator and creates temporary ESS accounts because no dedicated
employee or manager credentials are configured by this framework. Unlike PIM's free-text search,
the Leave employee fields require a valid autocomplete selection.

The suite requires an English UI, an administrator with user, employee and leave permissions,
a Direct reporting method, and three consecutive full workdays without holidays remaining
in the current leave period. It deletes the temporary users and employees and deletes the
leave type through OrangeHRM's API, which marks types as deleted rather than purging them.
Cleanup failures are reported; interrupted runs may require manual cleanup. The demo displays
approved future leave as **Scheduled**. Audit-trail verification is explicitly marked
`fixme`: no audit-trail screen or API was identified on the inspected demo.

Run performance reviews with `npx playwright test performance-review.spec.ts --project=chromium`.
This mutating suite is intended for a disposable test instance, not production. It creates a
unique job title, KPIs, employee, supervisor, unrelated employee, and ESS accounts. HR saves
and activates a review, the employee saves and completes a self-evaluation, and the supervisor
saves feedback and completes the review. It checks draft privacy, unauthorized access,
required fields, rating boundaries, persistence, and completed-review visibility. Separate
scenarios check nonexistent employee names in HR's review form and the supervisor's employee
review search, negative and non-numeric ratings, and preservation of special characters and
emoji in employee and supervisor comments. The emoji preservation scenarios currently fail
on the public demo: saved emoji are replaced with question marks.
Tests also require reviews for 2088-2099 to be rejected when saved or activated. Both
currently fail on the public demo, which creates the reviews instead.

OrangeHRM Starter uses individual employee reviews with job-title KPIs, rather than a
separate review-cycle object or bulk assignment; supervisor finalization is called **Complete**.
The suite requires an English UI, an administrator with employee, user, job-title and
performance permissions, and a Direct reporting method. It removes its uniquely identified
reviews, accounts, employees, KPIs and job title through the API. Cleanup failures are
reported; interrupted runs may require manual cleanup.

## Smoke-test strategy

A smoke test is a fast, deterministic, high-signal check of critical application paths after deployment. It should prove that users can authenticate, reach key modules, load the core screens, and end a session. It should avoid exhaustive field validation, large data permutations, complex business rules, and destructive workflows; those belong in broader functional and regression suites. Smoke checks should assert user-observable readiness rather than implementation details, use stable seeded data only when needed, and avoid creating or editing records.

The smoke command runs only this small suite in Chromium to keep deployment feedback quick. The standard test command still exercises all configured browser engines. Authentication is performed once in global setup and its storage state initializes the shared worker context; login checks explicitly log out before starting, and the logout check verifies the session returns to the login page.

| Scenario | Priority | Objective | Preconditions | Steps | Expected results |
|---|---|---|---|---|---|
| Successful login | Critical | Confirm a valid administrator can authenticate. | Deployment is reachable; configured administrator credentials are valid. | Start without stored state; open login; submit valid credentials. | Dashboard heading appears and the URL is the dashboard route. |
| Main navigation availability | Critical | Confirm primary navigation renders after authentication. | Valid authenticated storage state. | Open the dashboard; inspect PIM and Leave links. | Both links are visible and available. |
| PIM accessibility | High | Confirm the PIM module can be opened. | Valid authenticated storage state. | Select PIM in main navigation. | PIM route and module heading appear. |
| Employee list loading | High | Confirm the employee list view is rendered. | Valid authenticated storage state. | Select PIM. | Employee Information, Search, and the table with a row/header render; data volume is not assumed. |
| Add Employee page loading | High | Confirm the create-employee form is available without mutating data. | Valid authenticated storage state. | Select PIM; select Add. | Add Employee heading and First Name/Last Name fields appear. |
| Leave accessibility | High | Confirm the Leave module can be opened. | Valid authenticated storage state. | Select Leave in main navigation. | Leave List heading and route appear. |
| Successful logout | High | Confirm a user can end an authenticated session. | Valid authenticated storage state. | Open the account menu; select Logout. | Login page appears at the login route. |

### Scope boundaries

Do not put employee creation/editing/deletion, leave application/approval, search permutations, role/permission matrices, data integrity checks, or exhaustive form validation in smoke. These require mutable test data, broader setup/cleanup, more assertions, and/or many combinations, increasing execution time and flakiness while reducing the signal that a deployment is fundamentally healthy. Keep them in focused functional, integration, and regression suites.

### Framework additions and design decisions

- **Page objects:** `MainNavigationPage` owns primary module links and logout; `PimPage` owns PIM readiness and the Add entry point; `LeavePage` owns Leave-list readiness. `DashboardPage` gains a route entry point. `LoginPage` already owns the login interaction and remains the unauthenticated boundary.
- **Existing page objects:** `BasePage` continues to centralize navigation behavior. `DashboardPage` gains `goto()`; the other existing objects remain focused on their own page state.
- **Reusable methods:** `PimPage.waitForEmployeeList()` asserts the stable list shell (heading, Search, table, row), not a particular employee; `PimPage.openAddEmployee()` and `LeavePage.waitUntilLoaded()` centralize repeatable page actions/readiness.
- **Fixtures:** the typed fixture adds navigation, PIM, and Leave page objects. `authenticatedPage` opens the dashboard using generated storage state, avoiding a login for every authenticated scenario. `appUser` remains the source of configured credentials.
- **Utilities and setup:** `authStatePath` shares the storage-state location between global setup and config; existing route constants and regex escaping are reused for URL checks. Global setup now runs from the Playwright config and waits on DOM/application readiness instead of `networkidle`, which can be unreliable for applications with background traffic.
- **Assertions and scope:** checks use roles/headings and route patterns where possible. Only the user-menu trigger uses the OrangeHRM-specific class because it is not consistently exposed as an accessible button. The Add Employee check is read-only; logout changes only the isolated test context. Authentication state remains ignored by Git.
- **CI strategy:** `npm run test:smoke` uses Chromium for quick deployment feedback; the full suite retains Chromium, Firefox, and WebKit coverage. A release gate can run the smoke command after deployment, then run broader regression separately.

## Design choices

- **Layered architecture** keeps environment configuration, page objects, fixtures, and tests separate. The config layer validates runtime inputs once, the page layer owns interaction logic, and specs remain focused on user outcomes.
- **Typed page fixtures** construct page objects per test and expose reusable authentication state. The `authenticatedPage` fixture demonstrates the pattern without forcing all tests through a logged-in flow.
- **Resilient selectors** prefer user-visible labels and roles over brittle CSS selectors. This reduces breakage when the UI markup changes without altering the user-facing experience.
- **Centralized test data and route constants** keep scenarios readable and avoid duplicating raw strings across the suite. Route matching remains explicit and safe via the regex helper.
- **Global auth bootstrap** creates a reusable storage state for the demo admin session and makes authenticated tests cheaper to scale. This avoids repeated browser login steps across the suite.
- **Independent browser projects and parallel workers** exercise engine-specific behavior and keep execution efficient in CI. Tests avoid shared state and remain parallel-safe.
- **HTML reporting and failure-only diagnostics** keep successful runs lightweight while retaining screenshots, traces, and video when a test fails. Open a report with `npm run report`.
- **Strict TypeScript** catches mistakes in page objects, fixtures, and config before code reaches the browser runner.

## Extending the framework

Add page objects under `pages/`, scenarios under `tests/`, and reusable fixture setup in `fixtures/`. Put stable inputs in `test-data/`; use environment variables for machine-specific or sensitive values. Prefer role/label-based locators and assert user-observable behavior in the spec. Avoid adding generic helpers until a real use case is shared by multiple tests.

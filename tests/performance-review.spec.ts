import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { environment } from "../config/environment";
import { authStatePath } from "../utils/authState";

const api = "/web/index.php/api/v2";
const performance = "/web/index.php/performance";

type Employee = { empNumber: number; firstName: string; lastName: string };
type User = { id: number; userName: string };
type Named = { id: number; title: string };
type Review = { id: number; employee: { empNumber: number } };

async function data<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.url()}: ${response.status()} ${await response.text()}`).toBeTruthy();
  return ((await response.json()) as { data: T }).data;
}

async function login(browser: Browser, username: string, password: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: environment.baseURL, ignoreHTTPSErrors: true });
  try {
    const page = await context.newPage();
    await page.goto("/web/index.php/auth/login");
    await page.locator('input[name="username"]').fill(username);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page).toHaveURL(/\/dashboard\/index/);
    return page;
  } catch (error) {
    await context.close();
    throw error;
  }
}

function field(page: Page, label: string): Locator {
  return page.locator(".oxd-input-group").filter({ has: page.getByText(label, { exact: false }) });
}

async function fillDate(input: Locator, isoDate: string): Promise<void> {
  const placeholder = (await input.getAttribute("placeholder"))?.toLowerCase();
  const [year, month, day] = isoDate.split("-");
  if (placeholder === "yyyy-dd-mm") await input.fill(`${year}-${day}-${month}`);
  else if (placeholder === "yyyy-mm-dd") await input.fill(isoDate);
  else throw new Error(`Unsupported date format: ${placeholder}`);
  await input.press("Tab");
}

async function cleanup(
  context: BrowserContext,
  users: User[],
  employees: Employee[],
  kpis: Named[],
  job: Named | undefined,
  pages: Page[],
): Promise<void> {
  const errors: unknown[] = [];
  const attempt = async (action: () => Promise<void>) => {
    try { await action(); } catch (error) { errors.push(error); }
  };
  for (const page of pages) await attempt(() => page.context().close());
  for (const employee of employees) {
    await attempt(async () => {
      const current = await data<Employee>(await context.request.get(`${api}/pim/employees/${employee.empNumber}`));
      expect(current).toMatchObject(employee);
      const reviews = await data<Review[]>(await context.request.get(
        `${api}/performance/manage/reviews?empNumber=${employee.empNumber}&fromDate=1900-01-01&toDate=2100-12-31&limit=0`,
      ));
      for (const review of reviews) {
        expect(review.employee.empNumber).toBe(employee.empNumber);
        await data(await context.request.delete(`${api}/performance/manage/reviews`, { data: { ids: [review.id] } }));
      }
    });
  }
  for (const user of users) {
    await attempt(async () => {
      const current = await data<User>(await context.request.get(`${api}/admin/users/${user.id}`));
      expect(current.userName).toBe(user.userName);
      await data(await context.request.delete(`${api}/admin/users`, { data: { ids: [user.id] } }));
    });
  }
  for (const employee of employees) {
    await attempt(async () => {
      const current = await data<Employee>(await context.request.get(`${api}/pim/employees/${employee.empNumber}`));
      expect(current).toMatchObject(employee);
      await data(await context.request.delete(`${api}/pim/employees`, { data: { ids: [employee.empNumber] } }));
    });
  }
  for (const kpi of kpis) {
    await attempt(async () => {
      const current = await data<Named>(await context.request.get(`${api}/performance/kpis/${kpi.id}`));
      expect(current.title).toBe(kpi.title);
      await data(await context.request.delete(`${api}/performance/kpis`, { data: { ids: [kpi.id] } }));
    });
  }
  if (job) {
    await attempt(async () => {
      const current = await data<Named>(await context.request.get(`${api}/admin/job-titles/${job.id}`));
      expect(current.title).toBe(job.title);
      await data(await context.request.delete(`${api}/admin/job-titles`, { data: { ids: [job.id] } }));
    });
  }
  await attempt(() => context.close());
  if (errors.length) throw new AggregateError(errors, "Performance review cleanup failed");
}

test("HR activates a review, employee self-assesses, and supervisor completes it", async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({
    baseURL: environment.baseURL, storageState: authStatePath, ignoreHTTPSErrors: true,
  });
  const request = context.request;
  const admin = await context.newPage();
  const token = randomUUID().replaceAll("-", "").slice(0, 10);
  const password = `A${token}z9!`;
  const employeeName = { firstName: `QA${token.slice(0, 5)}`, lastName: `Review${token.slice(5)}` };
  const managerName = { firstName: `Mgr${token.slice(0, 5)}`, lastName: `Review${token.slice(5)}` };
  const outsiderName = { firstName: `Other${token.slice(0, 5)}`, lastName: `Review${token.slice(5)}` };
  const fullName = (person: typeof employeeName) => `${person.firstName} ${person.lastName}`;
  const employees: Employee[] = [];
  const users: User[] = [];
  const kpis: Named[] = [];
  const pages: Page[] = [];
  let job: Named | undefined;
  try {
    const employee = await data<Employee>(await request.post(`${api}/pim/employees`, {
      data: { ...employeeName, employeeId: token },
    }));
    employees.push(employee);
    const manager = await data<Employee>(await request.post(`${api}/pim/employees`, {
      data: { ...managerName, employeeId: `M${token.slice(0, 9)}` },
    }));
    employees.push(manager);
    const outsider = await data<Employee>(await request.post(`${api}/pim/employees`, {
      data: { ...outsiderName, employeeId: `O${token.slice(0, 9)}` },
    }));
    employees.push(outsider);
    job = await data<Named>(await request.post(`${api}/admin/job-titles`, {
      data: { title: `Review QA ${token}` },
    }));
    await data(await request.put(`${api}/pim/employees/${employee.empNumber}/job-details`, {
      data: { jobTitleId: job.id },
    }));
    for (const title of [`Quality ${token}`, `Delivery ${token}`]) {
      kpis.push(await data<Named>(await request.post(`${api}/performance/kpis`, {
        data: { title, jobTitleId: job.id, minRating: 1, maxRating: 5, isDefault: false },
      })));
    }
    kpis.sort((left, right) => left.title.localeCompare(right.title));
    const methods = await data<{ id: number; name: string }[]>(await request.get(`${api}/pim/reporting-methods`));
    const direct = methods.find((method) => method.name === "Direct");
    if (!direct) throw new Error("A Direct reporting method is required.");
    await data(await request.post(`${api}/pim/employees/${employee.empNumber}/supervisors`, {
      data: { empNumber: manager.empNumber, reportingMethodId: direct.id },
    }));
    for (const [person, username] of [
      [employee, `employee${token}`],
      [manager, `manager${token}`],
      [outsider, `outsider${token}`],
    ] as const) {
      users.push(await data<User>(await request.post(`${api}/admin/users`, {
        data: { username, password, status: true, userRoleId: 2, empNumber: person.empNumber },
      })));
    }
    const year = new Date().getFullYear();
    const start = `${year}-01-01`;
    const end = `${year}-12-30`;
    const due = `${year}-12-31`;

    await test.step("HR saves the assigned review as a draft and activates it", async () => {
      await admin.goto(`${performance}/saveReview`);
      await field(admin, "Employee Name").locator("input").fill(employeeName.firstName);
      await admin.getByRole("option", { name: fullName(employeeName), exact: true }).click();
      await field(admin, "Supervisor Reviewer").locator("input").fill(managerName.firstName);
      await admin.getByRole("option", { name: fullName(managerName), exact: true }).click();
      await fillDate(field(admin, "Review Period Start Date").locator("input"), start);
      await fillDate(field(admin, "Review Period End Date").locator("input"), end);
      await fillDate(field(admin, "Due Date").locator("input"), due);
      await admin.getByRole("button", { name: "Save", exact: true }).click();
      await expect(admin).toHaveURL(/\/performance\/searchPerformanceReview/, { timeout: 30_000 });
      const row = admin.getByRole("row").filter({ hasText: fullName(employeeName) });
      await expect(row).toContainText("Inactive");
      await row.getByRole("button").last().click();
      await expect(admin).toHaveURL(/\/performance\/saveReview\/\d+/);
      await admin.getByRole("button", { name: "Activate", exact: true }).click();
      await expect(admin).toHaveURL(/\/performance\/searchPerformanceReview/, { timeout: 30_000 });
      await expect(row).toContainText("Activated");
    });

    const employeePage = await login(browser, `employee${token}`, password);
    pages.push(employeePage);
    const managerPage = await login(browser, `manager${token}`, password);
    pages.push(managerPage);
    let reviewId = 0;
    await test.step("Employee opens the review, saves and completes a self-evaluation", async () => {
      await employeePage.goto(`${performance}/myPerformanceReview`);
      const row = employeePage.getByRole("row").filter({ hasText: "Activated" });
      await expect(row).toHaveCount(1, { timeout: 20_000 });
      await row.getByRole("button").last().click();
      const match = employeePage.url().match(/\/reviewEvaluate\/id\/(\d+)/);
      if (!match) throw new Error(`Unexpected employee review URL: ${employeePage.url()}`);
      reviewId = Number(match[1]);
      const evaluation = employeePage.locator(".orangehrm-evaluation").filter({ hasText: "Self Evaluation" });
      await expect(evaluation.getByRole("button", { name: "Save", exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(evaluation.locator(".orangehrm-evaluation-grid-kpi-label")).toHaveText(kpis.map((kpi) => kpi.title));
      await evaluation.locator("input").first().fill("0");
      await evaluation.locator("input").first().press("Tab");
      await expect(evaluation.locator(".oxd-input-field-error-message")).toBeVisible();
      await evaluation.locator("input").first().fill("6");
      await evaluation.locator("input").first().press("Tab");
      await expect(evaluation.locator(".oxd-input-field-error-message")).toBeVisible();
      await evaluation.locator("input").nth(0).fill("1");
      await evaluation.locator("input").nth(1).fill("5");
      await evaluation.locator("textarea").nth(0).fill(`Self delivery ${token}`);
      await evaluation.locator("textarea").nth(1).fill(`Self quality ${token}`);
      await evaluation.locator("textarea").nth(2).fill(`Self overall ${token}`);
      await Promise.all([
        employeePage.waitForEvent("load"),
        evaluation.getByRole("button", { name: "Save", exact: true }).click(),
      ]);
      await expect(evaluation).toContainText("Evaluation In Progress", { timeout: 20_000 });
      await expect(evaluation.locator("input").nth(0)).toHaveValue(/^1(?:\.0+)?$/);
      await expect(evaluation.locator("textarea").nth(1)).toHaveValue(`Self quality ${token}`);
      const draft = await managerPage.request.get(`${api}/performance/reviews/${reviewId}/evaluation/employee`);
      expect(draft.ok(), await draft.text()).toBeTruthy();
      expect(await draft.json()).toMatchObject({ data: [], meta: { generalComment: null } });
      await evaluation.getByRole("button", { name: "Complete", exact: true }).click();
      await employeePage.getByRole("button", { name: "Ok", exact: true }).click();
      await expect(evaluation).toContainText("Completed");
      await expect(evaluation.locator("input").first()).toBeDisabled();
    });

    await test.step("Only authorized participants can access or finalize the review", async () => {
      const outsiderPage = await login(browser, `outsider${token}`, password);
      pages.push(outsiderPage);
      const otherReview = await outsiderPage.request.get(`${api}/performance/reviews/${reviewId}/evaluation/employee`);
      expect([403, 404, 422]).toContain(otherReview.status());
      const finalization = await employeePage.request.put(`${api}/performance/reviews/${reviewId}/evaluation/final`, {
        data: { complete: true, finalRating: 5, finalComment: "Unauthorized", completedDate: end },
      });
      expect([403, 404, 422]).toContain(finalization.status());
    });

    await test.step("Supervisor rates the employee and completes the review", async () => {
      await managerPage.goto(`${performance}/searchEvaluatePerformanceReview`);
      const row = managerPage.getByRole("row").filter({ hasText: fullName(employeeName) });
      await expect(row).toContainText("In Progress");
      await row.getByRole("button").last().click();
      const self = managerPage.locator(".orangehrm-evaluation").filter({ hasText: "Self Evaluation" });
      await expect(self).toContainText("Evaluation Completed");
      await self.locator(".bi-chevron-down").click();
      await expect(self.locator("textarea").first()).toHaveValue(`Self delivery ${token}`);
      const evaluation = managerPage.locator(".orangehrm-evaluation").filter({ hasText: "Supervisor Evaluation" });
      await expect(evaluation.getByRole("button", { name: "Save", exact: true })).toBeVisible({ timeout: 20_000 });
      await evaluation.locator("input").nth(0).fill("4");
      await evaluation.locator("input").nth(1).fill("5");
      await evaluation.locator("textarea").nth(0).fill(`Manager delivery ${token}`);
      await evaluation.locator("textarea").nth(1).fill(`Manager quality ${token}`);
      await evaluation.locator("textarea").nth(2).fill(`Manager overall ${token}`);
      await Promise.all([
        managerPage.waitForEvent("load"),
        managerPage.waitForResponse((response) =>
          response.url().includes("/evaluation/final") && response.request().method() === "GET" && response.ok(),
        ),
        evaluation.getByRole("button", { name: "Save", exact: true }).click(),
      ]);
      await expect(evaluation).toContainText("Evaluation In Progress", { timeout: 20_000 });
      await expect(evaluation.locator("input").nth(0)).toHaveValue(/^4(?:\.0+)?$/);
      await expect(evaluation.locator("textarea").nth(1)).toHaveValue(`Manager quality ${token}`);
      const final = evaluation.locator(".orangehrm-performance-review-grid");
      await evaluation.getByRole("button", { name: "Complete", exact: true }).click();
      await expect(final.getByText("Required", { exact: true })).toHaveCount(3);
      await fillDate(final.locator("input").first(), new Date().toISOString().slice(0, 10));
      await final.locator("input").nth(1).fill("101");
      await final.locator("input").nth(1).press("Tab");
      await expect(final.getByText("Rating should be less than or equal to 100", { exact: true })).toBeVisible();
      await final.locator("input").nth(1).fill("4");
      await final.locator("textarea").fill(`Final feedback ${token}`);
      await evaluation.getByRole("button", { name: "Complete", exact: true }).click();
      await managerPage.getByRole("button", { name: "Ok", exact: true }).click();
      await expect(evaluation).toContainText("Completed");
      await expect(evaluation.locator("input").first()).toBeDisabled();
    });

    await test.step("Employee and HR can see the completed review", async () => {
      await employeePage.reload();
      await expect(employeePage.getByText(`Final feedback ${token}`)).toBeVisible();
      const evaluation = employeePage.locator(".orangehrm-evaluation").filter({ hasText: "Supervisor Evaluation" });
      await expect(evaluation.locator("textarea").first()).toHaveValue(`Manager delivery ${token}`);
      await admin.goto(`${performance}/searchPerformanceReview`);
      await expect(admin.getByRole("row").filter({ hasText: fullName(employeeName) })).toContainText("Completed");
    });
  } finally {
    await cleanup(context, users, employees, kpis, job, pages);
  }
});

test("HR cannot create a review without required fields", async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: environment.baseURL, storageState: authStatePath, ignoreHTTPSErrors: true,
  });
  try {
    const page = await context.newPage();
    await page.goto(`${performance}/saveReview`);
    await page.getByRole("button", { name: "Activate", exact: true }).click();
    for (const label of ["Employee Name", "Supervisor Reviewer", "Review Period Start Date", "Review Period End Date", "Due Date"]) {
      await expect(field(page, label).getByText("Required", { exact: true })).toBeVisible();
    }
  } finally {
    await context.close();
  }
});

type ReviewScenario = {
  reviewId: number;
  admin: Page;
  employee: Employee;
  manager: Employee;
  employeeUsername: string;
  managerUsername: string;
  password: string;
  pages: Page[];
};

const reviewTest = test.extend<{ scenario: ReviewScenario }>({
  scenario: async ({ browser }, use) => {
    const context = await browser.newContext({
      baseURL: environment.baseURL, storageState: authStatePath, ignoreHTTPSErrors: true,
    });
    const request = context.request;
    const token = randomUUID().replaceAll("-", "").slice(0, 10);
    const password = `A${token}z9!`;
    const employeeUsername = `employee${token}`;
    const managerUsername = `manager${token}`;
    const employees: Employee[] = [];
    const users: User[] = [];
    const kpis: Named[] = [];
    const pages: Page[] = [];
    let job: Named | undefined;
    try {
      const employee = await data<Employee>(await request.post(`${api}/pim/employees`, {
        data: { firstName: `QA${token.slice(0, 5)}`, lastName: `Review${token.slice(5)}`, employeeId: token },
      }));
      employees.push(employee);
      const manager = await data<Employee>(await request.post(`${api}/pim/employees`, {
        data: { firstName: `Mgr${token.slice(0, 5)}`, lastName: `Review${token.slice(5)}`, employeeId: `M${token.slice(0, 9)}` },
      }));
      employees.push(manager);
      job = await data<Named>(await request.post(`${api}/admin/job-titles`, {
        data: { title: `Review QA ${token}` },
      }));
      await data(await request.put(`${api}/pim/employees/${employee.empNumber}/job-details`, {
        data: { jobTitleId: job.id },
      }));
      kpis.push(await data<Named>(await request.post(`${api}/performance/kpis`, {
        data: { title: `Quality ${token}`, jobTitleId: job.id, minRating: 1, maxRating: 5, isDefault: false },
      })));
      const methods = await data<{ id: number; name: string }[]>(await request.get(`${api}/pim/reporting-methods`));
      const direct = methods.find((method) => method.name === "Direct");
      if (!direct) throw new Error("A Direct reporting method is required.");
      await data(await request.post(`${api}/pim/employees/${employee.empNumber}/supervisors`, {
        data: { empNumber: manager.empNumber, reportingMethodId: direct.id },
      }));
      for (const [person, username] of [[employee, employeeUsername], [manager, managerUsername]] as const) {
        users.push(await data<User>(await request.post(`${api}/admin/users`, {
          data: { username, password, status: true, userRoleId: 2, empNumber: person.empNumber },
        })));
      }
      const year = new Date().getFullYear();
      const review = await data<{ id: number }>(await request.post(`${api}/performance/manage/reviews`, {
        data: {
          empNumber: employee.empNumber,
          reviewerEmpNumber: manager.empNumber,
          startDate: `${year}-01-01`,
          endDate: `${year}-12-30`,
          dueDate: `${year}-12-31`,
          activate: true,
        },
      }));
      const admin = await context.newPage();
      await use({ reviewId: review.id, admin, employee, manager, employeeUsername, managerUsername, password, pages });
    } finally {
      await cleanup(context, users, employees, kpis, job, pages);
    }
  },
});

async function openEvaluation(
  browser: Browser,
  scenario: ReviewScenario,
  role: "employee" | "manager",
): Promise<{ page: Page; evaluation: Locator }> {
  const username = role === "employee" ? scenario.employeeUsername : scenario.managerUsername;
  const page = await login(browser, username, scenario.password);
  scenario.pages.push(page);
  const path = role === "employee"
    ? `reviewEvaluate/id/${scenario.reviewId}`
    : `reviewEvaluateByAdmin/${scenario.reviewId}`;
  const lastEndpoint = role === "employee" ? "/evaluation/supervisor" : "/evaluation/final";
  await Promise.all([
    page.waitForResponse((response) =>
      response.url().includes(lastEndpoint) && response.request().method() === "GET" && response.ok(),
    ),
    page.goto(`${performance}/${path}`),
  ]);
  const evaluation = page.locator(".orangehrm-evaluation").filter({
    hasText: role === "employee" ? "Self Evaluation" : "Supervisor Evaluation",
  });
  await expect(evaluation.getByRole("button", { name: "Save", exact: true })).toBeVisible({ timeout: 20_000 });
  return { page, evaluation };
}

reviewTest.describe("nonexistent employee", () => {
  reviewTest.setTimeout(180_000);

  for (const action of ["Save", "Activate"] as const) {
    reviewTest(`HR cannot ${action.toLowerCase()} a review for a nonexistent employee`, async ({ scenario }) => {
      const { admin, employee, manager } = scenario;
      const reviewsUrl = `${api}/performance/manage/reviews?empNumber=${employee.empNumber}&fromDate=1900-01-01&toDate=2100-12-31&limit=0`;
      const before = await data<Review[]>(await admin.request.get(reviewsUrl));
      await admin.goto(`${performance}/saveReview`);
      const employeeField = field(admin, "Employee Name");
      await employeeField.locator("input").fill(employee.firstName);
      await admin.getByRole("option", { name: `${employee.firstName} ${employee.lastName}`, exact: true }).click();
      await field(admin, "Supervisor Reviewer").locator("input").fill(manager.firstName);
      await admin.getByRole("option", { name: `${manager.firstName} ${manager.lastName}`, exact: true }).click();
      const year = new Date().getFullYear();
      await fillDate(field(admin, "Review Period Start Date").locator("input"), `${year}-01-01`);
      await fillDate(field(admin, "Review Period End Date").locator("input"), `${year}-12-30`);
      await fillDate(field(admin, "Due Date").locator("input"), `${year}-12-31`);

      await employeeField.locator("input").fill(`Missing${randomUUID().replaceAll("-", "")}`);
      await expect(admin.getByText("No Records Found", { exact: true })).toBeVisible();
      const creates: string[] = [];
      admin.on("request", (request) => {
        if (request.method() === "POST" && request.url().endsWith("/api/v2/performance/manage/reviews")) {
          creates.push(request.url());
        }
      });
      await admin.getByRole("button", { name: action, exact: true }).click();
      await expect(employeeField.locator(".oxd-input-field-error-message")).toContainText(/invalid/i);
      expect(creates).toHaveLength(0);
      expect(await data<Review[]>(await admin.request.get(reviewsUrl))).toEqual(before);
    });
  }

  reviewTest("manager cannot search employee reviews using a nonexistent employee", async ({ browser, scenario }) => {
    const page = await login(browser, scenario.managerUsername, scenario.password);
    scenario.pages.push(page);
    await page.goto(`${performance}/searchEvaluatePerformanceReview`);
    const row = page.getByRole("row").filter({
      hasText: `${scenario.employee.firstName} ${scenario.employee.lastName}`,
    });
    await expect(row).toBeVisible({ timeout: 20_000 });
    const employeeField = field(page, "Employee Name");
    await employeeField.locator("input").fill(`Missing${randomUUID().replaceAll("-", "")}`);
    await expect(page.getByText("No Records Found", { exact: true })).toBeVisible();
    const searches: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "GET" && request.url().includes("/api/v2/performance/employees/reviews")) {
        searches.push(request.url());
      }
    });
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(employeeField.locator(".oxd-input-field-error-message")).toContainText(/invalid/i);
    expect(searches).toHaveLength(0);
    await expect(row).toBeVisible();
  });
});

reviewTest.describe("review period validation", () => {
  reviewTest.setTimeout(180_000);

  for (const action of ["Save", "Activate"] as const) {
    reviewTest(`HR cannot ${action.toLowerCase()} a review for 2088 through 2099`, async ({ scenario }) => {
      const { admin, employee, manager } = scenario;
      await admin.goto(`${performance}/saveReview`);
      await field(admin, "Employee Name").locator("input").fill(employee.firstName);
      await admin.getByRole("option", { name: `${employee.firstName} ${employee.lastName}`, exact: true }).click();
      await field(admin, "Supervisor Reviewer").locator("input").fill(manager.firstName);
      await admin.getByRole("option", { name: `${manager.firstName} ${manager.lastName}`, exact: true }).click();
      await fillDate(field(admin, "Review Period Start Date").locator("input"), "2088-01-01");
      await fillDate(field(admin, "Review Period End Date").locator("input"), "2099-12-30");
      await fillDate(field(admin, "Due Date").locator("input"), "2099-12-31");
      await admin.getByRole("button", { name: action, exact: true }).click();

      const dateErrors = admin.locator(".oxd-input-group").filter({
        has: admin.getByText(/Review Period (Start|End) Date/),
      }).locator(".oxd-input-field-error-message");
      const warning = admin.locator(".oxd-text--toast-message");
      await expect.poll(async () => {
        if (admin.url().includes("/searchPerformanceReview")) return "created";
        if (await dateErrors.count() > 0 || await warning.isVisible()) return "rejected";
        return "pending";
      }, { timeout: 30_000 }).not.toBe("pending");
      const futureReviews = await data<Review[]>(await admin.request.get(
        `${api}/performance/manage/reviews?empNumber=${employee.empNumber}&fromDate=2088-01-01&toDate=2099-12-31&limit=0`,
      ));
      expect(futureReviews, "A review for 2088 through 2099 must not be created").toHaveLength(0);
      await expect(dateErrors.or(warning).first()).toBeVisible();
    });
  }
});

reviewTest.describe("negative ratings and comment characters", () => {
  reviewTest.setTimeout(180_000);

  reviewTest("employee cannot save negative or non-numeric KPI ratings", async ({ browser, scenario }) => {
    const { page, evaluation } = await openEvaluation(browser, scenario, "employee");
    const endpoint = `${api}/performance/reviews/${scenario.reviewId}/evaluation/employee`;
    const before = await data<unknown[]>(await page.request.get(endpoint));
    for (const value of ["-1", "😀", "@#$"]) {
      await evaluation.locator("input").first().fill("3");
      await evaluation.locator("input").first().press("Tab");
      await expect(evaluation.locator(".oxd-input-field-error-message")).toHaveCount(0);
      await evaluation.locator("input").first().fill(value);
      await evaluation.locator("input").first().press("Tab");
      await expect(evaluation.locator(".oxd-input-field-error-message")).toBeVisible();
      await evaluation.getByRole("button", { name: "Save", exact: true }).click();
      await expect(evaluation.locator(".oxd-input-field-error-message")).toBeVisible();
      await expect(evaluation.locator("input").first()).toHaveValue(value);
      expect(await data<unknown[]>(await page.request.get(endpoint))).toEqual(before);
    }
  });

  reviewTest("supervisor cannot save invalid KPI ratings or finalize with a negative rating", async ({ browser, scenario }) => {
    const { page, evaluation } = await openEvaluation(browser, scenario, "manager");
    const endpoint = `${api}/performance/reviews/${scenario.reviewId}/evaluation/supervisor`;
    const before = await data<unknown[]>(await page.request.get(endpoint));
    for (const value of ["-1", "😀", "@#$"]) {
      await evaluation.locator("input").first().fill("3");
      await evaluation.locator("input").first().press("Tab");
      await expect(evaluation.locator(".oxd-input-field-error-message")).toHaveCount(0);
      await evaluation.locator("input").first().fill(value);
      await evaluation.locator("input").first().press("Tab");
      await expect(evaluation.locator(".oxd-input-field-error-message")).toBeVisible();
      await evaluation.getByRole("button", { name: "Save", exact: true }).click();
      await expect(evaluation.locator(".oxd-input-field-error-message")).toBeVisible();
      await expect(evaluation.locator("input").first()).toHaveValue(value);
      expect(await data<unknown[]>(await page.request.get(endpoint))).toEqual(before);
    }
    await evaluation.locator("input").first().fill("4");
    await evaluation.getByRole("button", { name: "Complete", exact: true }).click();
    const final = evaluation.locator(".orangehrm-performance-review-grid");
    await expect(final.getByText("Required", { exact: true })).toHaveCount(3);
    await fillDate(final.locator("input").first(), new Date().toISOString().slice(0, 10));
    await final.locator("input").nth(1).fill("-1");
    await final.locator("textarea").fill("Feedback");
    const finalEndpoint = `${api}/performance/reviews/${scenario.reviewId}/evaluation/final`;
    const finalBefore = await data<unknown>(await page.request.get(finalEndpoint));
    await evaluation.getByRole("button", { name: "Complete", exact: true }).click();
    await expect(final.locator(".oxd-input-field-error-message")).toContainText(/greater than or equal to 0/i);
    expect(await data<unknown>(await page.request.get(finalEndpoint))).toEqual(finalBefore);
  });

  for (const role of ["employee", "manager"] as const) {
    for (const [kind, text] of [
      ["special characters", `Café & <review> "quoted" 'single' \\`],
      ["emoji", "Review 😀 🚀"],
    ] as const) {
      reviewTest(`${role} comments preserve ${kind} after saving`, async ({ browser, scenario }) => {
        const { page, evaluation } = await openEvaluation(browser, scenario, role);
        const comment = `${text} ${scenario.reviewId}`;
        await evaluation.locator("input").first().fill("4");
        await evaluation.locator("textarea").nth(0).fill(comment);
        await evaluation.locator("textarea").nth(1).fill(comment);
        await Promise.all([
          page.waitForEvent("load"),
          evaluation.getByRole("button", { name: "Save", exact: true }).click(),
        ]);
        await expect(evaluation).toContainText("Evaluation In Progress", { timeout: 20_000 });
        await expect(evaluation.locator("textarea").nth(0)).toHaveValue(comment);
        await expect(evaluation.locator("textarea").nth(1)).toHaveValue(comment);
      });
    }
  }
});

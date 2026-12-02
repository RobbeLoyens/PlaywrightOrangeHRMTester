import { randomUUID } from "node:crypto";
import type { APIResponse, BrowserContext, Locator, Page } from "@playwright/test";
import { environment } from "../config/environment";
import { expect, test } from "../fixtures/auth.fixture";
import type { DashboardPage } from "../pages/DashboardPage";
import type { LoginCredentials, LoginPage } from "../pages/LoginPage";
import type { MainNavigationPage } from "../pages/MainNavigationPage";
import type { PimPage } from "../pages/PimPage";
import { authStatePath } from "../utils/authState";
import { appRoutes } from "../utils/routes";

type Employee = {
  firstName: string;
  lastName: string;
  employeeId: string;
};

type EmployeeManagementFixtures = {
  appUser: LoginCredentials;
  dashboardPage: DashboardPage;
  loginPage: LoginPage;
  mainNavigationPage: MainNavigationPage;
  pimPage: PimPage;
};

function createUniqueEmployee(): Employee {
  const uniqueToken = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();

  return {
    firstName: `Auto${uniqueToken.slice(0, 5)}`,
    lastName: `Test${uniqueToken.slice(5)}`,
    employeeId: uniqueToken,
  };
}

function employeeIdInput(page: Page): Locator {
  return page
    .getByText("Employee Id", { exact: true })
    .locator("..")
    .locator("..")
    .locator("input");
}

function employeeRow(page: Page, employeeId: string): Locator {
  return page.getByRole("row").filter({ hasText: employeeId });
}

function noEmployeeResults(page: Page): Locator {
  return page
    .locator(".orangehrm-horizontal-padding.orangehrm-vertical-padding")
    .getByText("No Records Found", { exact: true });
}

async function logInAndOpenPim(pageObjects: EmployeeManagementFixtures): Promise<void> {
  await pageObjects.mainNavigationPage.logoutIfAuthenticated();
  await pageObjects.loginPage.goto();
  await pageObjects.loginPage.login(pageObjects.appUser);
  await pageObjects.dashboardPage.waitUntilLoaded();
  await pageObjects.mainNavigationPage.pimLink.click();
  await pageObjects.pimPage.waitForEmployeeList();
}

async function openAddEmployeeForm(page: Page, pimPage: PimPage): Promise<void> {
  await pimPage.openAddEmployee();
  await expect(page.getByRole("heading", { name: "Add Employee", exact: true })).toBeVisible();
}

async function fillEmployeeForm(page: Page, employee: Employee): Promise<void> {
  await page.getByRole("textbox", { name: "First Name" }).fill(employee.firstName);
  await page.getByRole("textbox", { name: "Last Name" }).fill(employee.lastName);
  await employeeIdInput(page).fill(employee.employeeId);
}

async function savePersonalDetails(page: Page): Promise<void> {
  const personalDetailsForm = page
    .locator("form.oxd-form")
    .filter({ has: page.getByRole("textbox", { name: "First Name" }) });
  await personalDetailsForm.getByRole("button", { name: "Save", exact: true }).click();
}

async function expectSuccessNotification(page: Page, message: RegExp): Promise<void> {
  await expect(
    page.locator(".oxd-toast-content-text").filter({ hasText: message }),
  ).toBeVisible();
}

async function searchForEmployee(
  page: Page,
  pimPage: PimPage,
  employeeId: string,
): Promise<Locator> {
  await page.goto(appRoutes.pimEmployeeList, { waitUntil: "domcontentloaded" });
  await pimPage.waitForEmployeeList();
  const idInput = employeeIdInput(page);
  if (!(await idInput.isVisible())) {
    await page.locator(".oxd-table-filter-header-options .oxd-icon-button").click();
  }
  await expect(idInput).toBeVisible();
  await idInput.fill(employeeId);
  await pimPage.searchButton.click();

  const row = employeeRow(page, employeeId);
  await expect(row.or(noEmployeeResults(page))).toBeVisible();
  return row;
}

async function deleteEmployee(page: Page, row: Locator): Promise<void> {
  await row.getByRole("button").nth(1).click();
  await expect(page.getByText("Are you Sure?", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /yes,\s*delete/i }).click();
}

async function removeEmployeeIfPresent(
  page: Page,
  pimPage: PimPage,
  employeeId: string,
): Promise<void> {
  const row = await searchForEmployee(page, pimPage, employeeId);
  if (await row.count()) {
    await deleteEmployee(page, row);
    await expect(row).toHaveCount(0);
  }
}

async function responseData<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.url()}: ${response.status()} ${await response.text()}`).toBeTruthy();
  return ((await response.json()) as { data: T }).data;
}

async function checkNonexistentEmployeeSearch(page: Page): Promise<void> {
  const token = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const missingId = `Z${token.slice(0, 9)}`;
  await page.goto(appRoutes.pimEmployeeList);
  await expect(page.getByRole("heading", { name: "Employee Information" })).toBeVisible();
  await employeeIdInput(page).fill(missingId);
  const [response] = await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === "GET" &&
      response.url().includes("/api/v2/pim/employees?") &&
      new URL(response.url()).searchParams.get("employeeId") === missingId,
    ),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
  expect(response.ok(), `${response.url()}: ${response.status()}`).toBeTruthy();
  await expect(noEmployeeResults(page)).toBeVisible();
  await expect(employeeRow(page, missingId)).toHaveCount(0);

  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(noEmployeeResults(page)).not.toBeVisible();
  const employee = page.locator(".oxd-input-group").filter({
    has: page.getByText("Employee Name", { exact: true }),
  });
  const missingName = `Missing${token}`;
  await employee.locator("input").fill(missingName);
  await expect(page.locator(".oxd-autocomplete-dropdown").getByText("No Records Found", { exact: true })).toBeVisible();
  const [nameResponse] = await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === "GET" &&
      response.url().includes("/api/v2/pim/employees?") &&
      new URL(response.url()).searchParams.get("nameOrId") === missingName &&
      new URL(response.url()).searchParams.get("model") === "detailed",
    ),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
  expect(nameResponse.ok(), `${nameResponse.url()}: ${nameResponse.status()}`).toBeTruthy();
  expect((await nameResponse.json()).data).toEqual([]);
  await expect(noEmployeeResults(page)).toBeVisible();
}

test.describe("Nonexistent employees", () => {
  test("HR searches for a nonexistent employee by ID and name", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: environment.baseURL, storageState: authStatePath, ignoreHTTPSErrors: true,
    });
    try {
      await checkNonexistentEmployeeSearch(await context.newPage());
    } finally {
      await context.close();
    }
  });

  test("supervisor searches for a nonexistent employee by ID and name", async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({
      baseURL: environment.baseURL, storageState: authStatePath, ignoreHTTPSErrors: true,
    });
    const token = randomUUID().replaceAll("-", "").slice(0, 10);
    const password = `A${token}z9!`;
    const people: { empNumber: number; firstName: string; lastName: string }[] = [];
    let user: { id: number; userName: string } | undefined;
    let managerContext: BrowserContext | undefined;
    try {
      for (const [prefix, id] of [["Mgr", `M${token.slice(0, 9)}`], ["QA", token]] as const) {
        people.push(await responseData(await context.request.post("/web/index.php/api/v2/pim/employees", {
          data: { firstName: `${prefix}${token.slice(0, 5)}`, lastName: `Pim${token.slice(5)}`, employeeId: id },
        })));
      }
      const methods = await responseData<{ id: number; name: string }[]>(
        await context.request.get("/web/index.php/api/v2/pim/reporting-methods"),
      );
      const direct = methods.find((method) => method.name === "Direct");
      if (!direct) throw new Error("A Direct reporting method is required.");
      await responseData(await context.request.post(`/web/index.php/api/v2/pim/employees/${people[1].empNumber}/supervisors`, {
        data: { empNumber: people[0].empNumber, reportingMethodId: direct.id },
      }));
      const createdUser = await responseData<{ id: number; userName: string }>(await context.request.post("/web/index.php/api/v2/admin/users", {
        data: { username: `manager${token}`, password, status: true, userRoleId: 2, empNumber: people[0].empNumber },
      }));
      user = createdUser;
      managerContext = await browser.newContext({ baseURL: environment.baseURL, ignoreHTTPSErrors: true });
      const managerPage = await managerContext.newPage();
      await managerPage.goto(appRoutes.login);
      await managerPage.locator('input[name="username"]').fill(createdUser.userName);
      await managerPage.locator('input[name="password"]').fill(password);
      await managerPage.getByRole("button", { name: "Login" }).click();
      await expect(managerPage).toHaveURL(/\/dashboard\/index/);
      await checkNonexistentEmployeeSearch(managerPage);
    } finally {
      const errors: unknown[] = [];
      const attempt = async (action: () => Promise<void>) => {
        try { await action(); } catch (error) { errors.push(error); }
      };
      if (managerContext) {
        const createdContext = managerContext;
        await attempt(() => createdContext.close());
      }
      if (user) {
        const createdUser = user;
        await attempt(async () => {
          const current = await responseData<{ userName: string }>(await context.request.get(`/web/index.php/api/v2/admin/users/${createdUser.id}`));
          expect(current.userName).toBe(createdUser.userName);
          await responseData(await context.request.delete("/web/index.php/api/v2/admin/users", { data: { ids: [createdUser.id] } }));
        });
      }
      for (const person of people) {
        await attempt(async () => {
          const current = await responseData<typeof person>(await context.request.get(`/web/index.php/api/v2/pim/employees/${person.empNumber}`));
          expect(current).toMatchObject(person);
          await responseData(await context.request.delete("/web/index.php/api/v2/pim/employees", { data: { ids: [person.empNumber] } }));
        });
      }
      await attempt(() => context.close());
      if (errors.length) throw new AggregateError(errors, "PIM test cleanup failed");
    }
  });
});

test.describe("Employee management workflow", () => {
  // Exercise the complete create, verify, edit, verify, and delete journey with run-unique data.
  test("creates, updates, searches, and deletes an employee", async ({
    page,
    appUser,
    loginPage,
    dashboardPage,
    mainNavigationPage,
    pimPage,
  }) => {
    test.setTimeout(60_000);
    const employee = createUniqueEmployee();
    const updatedLastName = `${employee.lastName}Updated`;
    let employeeMayExist = false;

    try {
      await test.step("Log in and open PIM", async () => {
        await logInAndOpenPim({
          appUser,
          dashboardPage,
          loginPage,
          mainNavigationPage,
          pimPage,
        });
      });

      await test.step("Create a uniquely identified employee", async () => {
        await openAddEmployeeForm(page, pimPage);
        await fillEmployeeForm(page, employee);
        employeeMayExist = true;
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expectSuccessNotification(page, /successfully saved/i);
      });

      await test.step("Find the new employee and verify the saved details", async () => {
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(employee.firstName);
        await expect(row).toContainText(employee.lastName);
      });

      await test.step("Update the employee's last name", async () => {
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await row.getByRole("button").first().click();
        const lastNameInput = page.getByRole("textbox", { name: "Last Name" });
        await expect(lastNameInput).toHaveValue(employee.lastName);
        await lastNameInput.fill(updatedLastName);
        await savePersonalDetails(page);
        await expectSuccessNotification(page, /successfully updated/i);
        await expect(lastNameInput).toHaveValue(updatedLastName);
      });

      await test.step("Verify the updated employee details in search results", async () => {
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(updatedLastName);
      });

      await test.step("Delete the employee and verify it is no longer listed", async () => {
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await deleteEmployee(page, row);
        await expectSuccessNotification(page, /successfully deleted/i);
        await expect(row).toHaveCount(0);
        await expect(noEmployeeResults(page)).toBeVisible();
      });
    } finally {
      if (employeeMayExist) {
        await removeEmployeeIfPresent(page, pimPage, employee.employeeId);
      }
    }
  });

  // Required name fields must prevent an incomplete employee record from being submitted.
  test("rejects creating an employee without required names", async ({
    page,
    appUser,
    loginPage,
    dashboardPage,
    mainNavigationPage,
    pimPage,
  }) => {
    const employee = createUniqueEmployee();

    await test.step("Log in and open the Add Employee form", async () => {
      await logInAndOpenPim({
        appUser,
        dashboardPage,
        loginPage,
        mainNavigationPage,
        pimPage,
      });
      await openAddEmployeeForm(page, pimPage);
      await employeeIdInput(page).fill(employee.employeeId);
    });

    await test.step("Submit the empty form and verify required-field errors", async () => {
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Required", { exact: true })).toHaveCount(2);
      await expect(page.getByRole("heading", { name: "Add Employee", exact: true })).toBeVisible();
    });

    await test.step("Verify the invalid form did not create an employee", async () => {
      const row = await searchForEmployee(page, pimPage, employee.employeeId);
      await expect(row).toHaveCount(0);
      await expect(noEmployeeResults(page)).toBeVisible();
    });
  });

  // An invalid edit must be rejected without changing the existing employee.
  test("rejects clearing a required employee name during an edit", async ({
    page,
    appUser,
    loginPage,
    dashboardPage,
    mainNavigationPage,
    pimPage,
  }) => {
    const employee = createUniqueEmployee();
    let employeeMayExist = false;

    try {
      await test.step("Log in, create a baseline employee, and verify it exists", async () => {
        await logInAndOpenPim({
          appUser,
          dashboardPage,
          loginPage,
          mainNavigationPage,
          pimPage,
        });
        await openAddEmployeeForm(page, pimPage);
        await fillEmployeeForm(page, employee);
        employeeMayExist = true;
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expectSuccessNotification(page, /successfully saved/i);
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await expect(row).toHaveCount(1);
      });

      await test.step("Attempt to save an employee with a blank first name", async () => {
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await row.getByRole("button").first().click();
        const firstNameInput = page.getByRole("textbox", { name: "First Name" });
        await expect(firstNameInput).toHaveValue(employee.firstName);
        await firstNameInput.fill("");
        await savePersonalDetails(page);
        await expect(page.getByText("Required", { exact: true })).toBeVisible();
      });

      await test.step("Verify the original employee data remains unchanged", async () => {
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(employee.firstName);
        await expect(row).toContainText(employee.lastName);
      });
    } finally {
      if (employeeMayExist) {
        await removeEmployeeIfPresent(page, pimPage, employee.employeeId);
      }
    }
  });

  // Canceling the delete confirmation must keep the employee record intact.
  test("keeps an employee when deletion is canceled", async ({
    page,
    appUser,
    loginPage,
    dashboardPage,
    mainNavigationPage,
    pimPage,
  }) => {
    const employee = createUniqueEmployee();
    let employeeMayExist = false;

    try {
      await test.step("Log in and create an employee to use in the cancellation check", async () => {
        await logInAndOpenPim({
          appUser,
          dashboardPage,
          loginPage,
          mainNavigationPage,
          pimPage,
        });
        await openAddEmployeeForm(page, pimPage);
        await fillEmployeeForm(page, employee);
        employeeMayExist = true;
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expectSuccessNotification(page, /successfully saved/i);
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await expect(row).toHaveCount(1);
      });

      await test.step("Cancel the delete confirmation and verify the record remains", async () => {
        const row = await searchForEmployee(page, pimPage, employee.employeeId);
        await row.getByRole("button").nth(1).click();
        await expect(page.getByText("Are you Sure?", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: /no,\s*cancel/i }).click();
        await expect(page.getByText("Are you Sure?", { exact: true })).not.toBeVisible();
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(employee.firstName);
      });
    } finally {
      if (employeeMayExist) {
        await removeEmployeeIfPresent(page, pimPage, employee.employeeId);
      }
    }
  });
});

import { test, expect } from "@playwright/test";

test.describe("Admin Panel Security Suite", () => {
  test("prevents unauthenticated visitors from accessing administrative routes", async ({ page }) => {
    await page.goto("/admin");

    // Zero-Trust guard (`assertAdmin`) calls `notFound()` to hide `/admin` behind a 404,
    // or redirects away; wait for the Suspense boundary to settle before asserting.
    await expect(
      page.getByRole("heading", { name: /página no encontrada|404|denegado|iniciar sesión|no autorizado/i })
    ).toBeVisible();
    await expect(page.getByText("Administración", { exact: true })).toHaveCount(0);
  });
});

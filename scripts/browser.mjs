import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

export async function browserSmoke(base) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error));
    await page.addInitScript(() => {
      localStorage.setItem("geoguard_config", "{");
    });
    await page.context().addCookies([{ name: "geoguard_countries", value: "%XX", url: base }]);
    await page.goto(base, { waitUntil: "domcontentloaded" });
    const generate = page.getByRole("button", { name: /Generate Policy/ });
    assert.ok(await generate.isDisabled());
    await page.locator('path[aria-label="US"]').dispatchEvent("click");
    await generate.click();
    const script = await page.locator("pre").innerText();
    assert.match(script, /192\.0\.2\.0\/24/);
    assert.equal(
      script.trim(),
      (
        await (
          await page.request.post(`${base}/v1/generate`, { data: { countries: ["US"] } })
        ).text()
      ).trim(),
    );
    await page.getByTitle("Copy to Clipboard").click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), script);
    const download = page.waitForEvent("download");
    await page.getByTitle("Download .sh File").click();
    assert.equal(await readFile(await (await download).path(), "utf8"), script);
    await page.getByText("Inspect Data", { exact: true }).click();
    await page.getByText("192.0.2.0/24", { exact: true }).waitFor();
    assert.ok(await generate.evaluate((button) => getComputedStyle(button).borderRadius !== "0px"));
    await page.getByRole("button", { name: "ALLOW ONLY" }).click();
    await page.getByRole("button", { name: "Hong Kong" }).waitFor();
    await page.locator('path[aria-label="US"]').dispatchEvent("click");
    await page.getByRole("button", { name: /RFC 1918/ }).click();
    await generate.click();
    await page
      .getByRole("alert")
      .getByText(/No IPv6 ranges are selected/)
      .waitFor();
    const input = page.getByPlaceholder(/Enter IP/);
    await page.route("https://ipapi.co/**", (route) =>
      route.fulfill({
        json: { city: "Test City", country_name: "Test Country", org: "Test ISP" },
      }),
    );
    await input.fill(" 2001:db8::1 ");
    await input.press("Enter");
    await page.getByText("Test ISP").waitFor();
    await page.route("https://ipapi.co/**", (route) => route.fulfill({ status: 429 }));
    for (const [address, expected] of [
      ["999.1.1.1", /valid IP/],
      ["8.8.8.8", /rate limit/],
    ]) {
      await input.fill(address);
      const dialog = page.waitForEvent("dialog");
      const submitted = input.press("Enter");
      const alert = await dialog;
      assert.match(alert.message(), expected);
      await alert.dismiss();
      await submitted;
    }
    assert.deepEqual(errors, []);
    console.log("Browser checks passed.");
  } finally {
    await browser.close();
  }
}

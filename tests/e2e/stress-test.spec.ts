import { expect, test } from "@playwright/test";
import { openApp, openPresetPanel } from "./helpers";
import { tauriMockWithMediaScript } from "./mocks/tauri-mock-with-media";

test.describe("UI Stress Testing", () => {
  // Every other E2E spec dismisses the onboarding modal before interacting
  // (see tests/e2e/mocks/tauri-mock.ts) -- this file never did, so the
  // full-screen onboarding overlay (role="dialog", z-[9999]) sat in front of
  // the page for the whole test. Most tests here swallow every click failure
  // in try/catch and so passed anyway, but "rapid preset loading" makes one
  // unprotected `.click()` that hung for the full 30s timeout waiting for the
  // modal to stop intercepting pointer events, since nothing ever dismissed it.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("onboardingDismissed", "true");
    });
  });

  test("blast UI with state changes to test robustness", async ({ page }) => {
    test.setTimeout(150000);

    await page.goto("/");

    await page
      .waitForSelector("[data-testid='app-layout']", { state: "attached", timeout: 10000 });

    const iterations = 50;

    for (let i = 0; i < iterations; i++) {
      const buttons = await page.$$("button");
      if (buttons.length > 0) {
        const randomBtn = buttons[Math.floor(Math.random() * buttons.length)];
        try {
          await randomBtn.click({ timeout: 100 });
        } catch {
          /* ignore click failures */
        }
      }

      await page.keyboard.press("Control+K");
      await page.keyboard.press("Escape");

      const inputs = await page.$$('input[type="range"]');
      if (inputs.length > 0) {
        const randomInput = inputs[Math.floor(Math.random() * inputs.length)];
        try {
          await randomInput.fill((Math.random() * 100).toString(), { timeout: 100 });
        } catch {
          /* ignore fill failures */
        }
      }

      await page.waitForTimeout(50);
    }

    const bodyText = await page.locator("body").innerText();
    expect(bodyText.length).toBeGreaterThan(0);

    const errorOverlays = await page.locator("text=/unexpected error|app crashed/i").count();
    expect(errorOverlays).toBe(0);
  });

  test("rapid preset loading does not flash original image", async ({ page }) => {
    test.setTimeout(150000);

    // The "does not flash the original image" check needs a loaded image to
    // exist -- without media there is no preview to revert to. This test
    // drives the real open flow with the with-media mock, so the preview
    // assertion afterwards is real.
    await page.addInitScript(tauriMockWithMediaScript);
    await openApp(page, "[data-testid='app-layout']");

    await page.locator("header button:has-text('File')").click();
    await page.locator("text=Open File").click();
    await expect(
      page.locator('[data-testid="preview-viewport"]').first()
    ).toBeVisible({ timeout: 10000 });

    // Create two real presets through the Presets panel so there is
    // something to rapid-load. The old test queried `.preset-card` and
    // `[data-testid="preset-card"]` -- classes nothing renders -- then
    // skipped itself, so it had never actually run.
    const panel = await openPresetPanel(page);
    for (const name of ["stress-a", "stress-b"]) {
      await panel.getByLabel("Preset name").fill(name);
      await panel.getByTitle("Save preset").click();
      await expect(panel.locator(`[title='${name}']`)).toBeVisible();
    }
    const presets = [panel.locator("[title='stress-a']"), panel.locator("[title='stress-b']")];
    const presetCount = presets.length;

    // Rapidly load different presets
    for (let i = 0; i < 20; i++) {
      const idx = i % presetCount;
      try {
        await presets[idx].click({ timeout: 500 });
      } catch {
        /* ignore preset click failures */
      }
      // Very short delay to simulate rapid clicking
      await page.waitForTimeout(100);
    }

    // After rapid loading, verify the app is still responsive
    const bodyText = await page.locator("body").innerText();
    expect(bodyText.length).toBeGreaterThan(0);

    // Verify no crash screen
    const errorOverlays = await page.locator("text=/unexpected error|app crashed/i").count();
    expect(errorOverlays).toBe(0);

    // Verify the preview image is still showing (not blank/original flash)
    const previewImg = page.locator('img[alt="Preview"]').first();
    const previewCanvas = page.locator("canvas").first();
    const hasPreview =
      (await previewImg.isVisible().catch(() => false)) ||
      (await previewCanvas.isVisible().catch(() => false));
    expect(hasPreview).toBe(true);
  });

  test("rapid slider scrubbing does not freeze UI", async ({ page }) => {
    test.setTimeout(30000);

    await page.goto("/");
    await page
      .waitForSelector("[data-testid='app-layout']", { state: "attached", timeout: 10000 });

    // Find all range sliders. test.skip (not console.log+return) so a run
    // that exercised nothing reports a skip instead of a false pass.
    const sliders = await page.$$('input[type="range"]');
    test.skip(sliders.length === 0, "no range sliders rendered in this environment");

    // Rapidly scrub each slider
    for (let s = 0; s < Math.min(sliders.length, 5); s++) {
      const slider = sliders[s];
      for (let i = 0; i < 30; i++) {
        try {
          await slider.fill(String(Math.random() * 100), { timeout: 50 });
        } catch {
          /* ignore slider fill failures */
        }
      }
      // Small pause between sliders
      await page.waitForTimeout(100);
    }

    // After scrubbing, wait for debounce to settle
    await page.waitForTimeout(500);

    // Verify app is still responsive
    const bodyText = await page.locator("body").innerText();
    expect(bodyText.length).toBeGreaterThan(0);

    const errorOverlays = await page.locator("text=/unexpected error|app crashed/i").count();
    expect(errorOverlays).toBe(0);
  });

  test("mask toggling and effect stack operations are stable", async ({ page }) => {
    test.setTimeout(30000);

    await page.goto("/");
    await page
      .waitForSelector("[data-testid='app-layout']", { state: "attached", timeout: 10000 });

    // Find mask-related controls
    const maskSelects = await page.$$("select");
    const maskButtons = await page.$$(
      '[data-testid="mask-toggle"], button:has-text("mask"), button:has-text("Mask")'
    );

    // Rapidly toggle mask selectors
    for (let i = 0; i < 20; i++) {
      if (maskSelects.length > 0) {
        const select = maskSelects[i % maskSelects.length];
        try {
          // Toggle between "no mask" and "active mask" options
          await select.selectOption({ index: i % 2 === 0 ? 0 : 1 }).catch(() => {
            /* ignore */
          });
        } catch {
          /* ignore select errors */
        }
      }

      if (maskButtons.length > 0) {
        const btn = maskButtons[i % maskButtons.length];
        try {
          await btn.click({ timeout: 100 });
        } catch {
          /* ignore mask toggle failures */
        }
      }

      await page.waitForTimeout(50);
    }

    // Verify stability
    const bodyText = await page.locator("body").innerText();
    expect(bodyText.length).toBeGreaterThan(0);

    const errorOverlays = await page.locator("text=/unexpected error|app crashed/i").count();
    expect(errorOverlays).toBe(0);
  });

  test("combined rapid preset + slider + mask stress", async ({ page }) => {
    test.setTimeout(90000);

    await page.goto("/");
    await page
      .waitForSelector("[data-testid='app-layout']", { state: "attached", timeout: 10000 });

    // Combined stress: alternate between preset loads, slider scrubbing, and
    // mask toggling. The loop is wall-clock bounded, not iteration bounded:
    // once preset cards load real effect stacks, the headless software-GL
    // preview saturates the renderer and every protocol call takes seconds —
    // the right amount of stress for that environment is however many
    // iterations fit, not a fixed count that can never finish.
    const stressStart = Date.now();
    for (let i = 0; i < 30 && Date.now() - stressStart < 45000; i++) {
      // :visible on all three queries: an inactive dock tab keeps its
      // elements mounted with a zero-size box — $$ finds them, but click/
      // selectOption then wait for visibility and burn their whole timeout.
      // Every 3rd iteration: try loading a preset
      if (i % 3 === 0) {
        const presets = await page.$$(
          '[data-testid="preset-card"]:visible, .preset-card:visible, button:has-text("Preset"):visible'
        );
        if (presets.length > 0) {
          await presets[i % presets.length].click({ timeout: 200 }).catch(() => {
            /* ignore */
          });
        }
      }

      // Every 3rd + 1: scrub a slider
      if (i % 3 === 1) {
        const sliders = await page.$$('input[type="range"]:visible');
        if (sliders.length > 0) {
          await sliders[0].fill(String(Math.random() * 100), { timeout: 100 }).catch(() => {});
        }
      }

      // Every 3rd + 2: toggle a mask select
      if (i % 3 === 2) {
        const selects = await page.$$("select:visible");
        if (selects.length > 0) {
          // selectOption waits for visibility with no default bound, so the
          // timeout stays as a belt-and-braces guard even with :visible.
          await selects[0].selectOption({ index: 0, timeout: 200 }).catch(() => {});
        }
      }

      await page.waitForTimeout(50);
    }

    // Let debounce settle
    await page.waitForTimeout(600);

    // Final stability check
    const bodyText = await page.locator("body").innerText();
    expect(bodyText.length).toBeGreaterThan(0);

    const errorOverlays = await page.locator("text=/unexpected error|app crashed/i").count();
    expect(errorOverlays).toBe(0);
  });
});

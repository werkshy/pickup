const { test, expect } = require("@playwright/test");

/**
 * Layout and interaction tests for the mobile (< 768px) media query. These
 * run at a typical iPhone viewport and touch capability.
 */
test.describe("mobile layout", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("header keeps controls on one row and fades overflowing tabs", async ({
    page,
  }) => {
    await page.goto("/");

    const layout = await page.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      };
      const header = document.getElementById("site-header");
      const tabs = document.getElementById("category-tabs");
      return {
        headerDirection: getComputedStyle(header).flexDirection,
        headerTop: rect(".header-top"),
        brand: rect(".brand"),
        mode: rect("#playback-mode"),
        refresh: rect("#refresh-control"),
        tabs: rect("#category-tabs"),
        tabsOverflow: tabs.scrollWidth > tabs.clientWidth + 1,
      };
    });

    expect(layout.headerDirection).toBe("column");
    // Brand, playback mode and refresh share the top row, with refresh at
    // the right edge.
    expect(layout.brand.top).toBeLessThan(layout.headerTop.bottom);
    expect(layout.mode.top).toBeLessThan(layout.headerTop.bottom);
    expect(layout.refresh.top).toBeLessThan(layout.headerTop.bottom);
    expect(layout.refresh.left).toBeGreaterThan(layout.mode.right);
    expect(layout.refresh.right).toBeGreaterThan(370);
    // The category tabs sit on their own row below the header-top row.
    expect(layout.tabs.top).toBeGreaterThanOrEqual(layout.headerTop.bottom - 1);

    // Force an overflow if the fixture collection happens not to have
    // enough categories at this viewport, then check the edge fade appears
    // and disappears at the end of the strip.
    await page.evaluate(() => {
      const tabs = document.getElementById("category-tabs");
      while (tabs.scrollWidth <= tabs.clientWidth + 1) {
        tabs.append(tabs.firstElementChild.cloneNode(true));
      }
      window.dispatchEvent(new Event("resize"));
    });

    const tabs = page.locator("#category-tabs");
    await expect(tabs).toHaveClass(/overflowing/);
    await expect(tabs).not.toHaveClass(/at-end/);
    const mask = await tabs.evaluate(
      (el) =>
        getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage,
    );
    expect(mask).toContain("linear-gradient");

    await tabs.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect(tabs).toHaveClass(/at-end/);
    await expect
      .poll(() =>
        tabs.evaluate(
          (el) =>
            getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage,
        ),
      )
      .toBe("none");
  });

  test("lists are single-column with compact row spacing", async ({ page }) => {
    await page.goto("/");

    const list = await page.evaluate(() => {
      const list = document.querySelector(".folder-list.multicolumn");
      const items = [...list.querySelectorAll("li")];
      const rects = items.slice(0, 2).map((item) => {
        const box = item.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      });
      const itemStyle = getComputedStyle(items[0]);
      return {
        count: items.length,
        columnCount: getComputedStyle(list).columnCount,
        rects,
        paddingTop: parseFloat(itemStyle.paddingTop),
        minHeight: parseFloat(itemStyle.minHeight),
      };
    });

    expect(list.count).toBeGreaterThanOrEqual(2);
    expect(list.columnCount).toBe("1");
    expect(list.rects[0].left).toBeCloseTo(list.rects[1].left, 0);
    expect(list.rects[0].right).toBeCloseTo(list.rects[1].right, 0);
    expect(list.rects[1].top).toBeGreaterThanOrEqual(list.rects[0].bottom - 1);
    expect(list.paddingTop).toBeLessThanOrEqual(6);
    expect(list.minHeight).toBeLessThanOrEqual(42);
  });

  test("player bar has two rows with queue on row one", async ({ page }) => {
    await page.goto("/");

    const boxes = await page.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
          width: box.width,
          height: box.height,
        };
      };
      return {
        bar: rect("#player-bar"),
        nowPlaying: rect("#now-playing"),
        queue: rect("#drawer-toggle"),
        seek: rect("#seek-bar"),
        transport: rect("#transport"),
        volume: rect("#volume-toggle"),
      };
    });

    // Row 1: now-playing spans the width, with the queue button on the right.
    expect(boxes.nowPlaying.width).toBeGreaterThan(boxes.bar.width * 0.75);
    expect(boxes.nowPlaying.right).toBeLessThanOrEqual(boxes.queue.left + 1);
    expect(boxes.queue.top).toBeLessThan(boxes.nowPlaying.bottom);
    expect(boxes.queue.bottom).toBeGreaterThan(boxes.nowPlaying.top);
    expect(boxes.queue.right).toBeGreaterThan(boxes.bar.right - 20);

    // Row 2: seek, transport and volume sit side by side without overlapping.
    for (const box of [boxes.seek, boxes.transport, boxes.volume]) {
      expect(box.top).toBeGreaterThanOrEqual(boxes.nowPlaying.bottom - 1);
      expect(box.left).toBeGreaterThanOrEqual(boxes.bar.left - 1);
      expect(box.right).toBeLessThanOrEqual(boxes.bar.right + 1);
    }
    expect(boxes.seek.right).toBeLessThanOrEqual(boxes.transport.left + 1);
    expect(boxes.transport.right).toBeLessThanOrEqual(boxes.volume.left + 1);
    expect(boxes.bar.height).toBeLessThan(140);
  });

  test("volume button opens a popover slider that drives playback volume", async ({
    page,
  }) => {
    await page.goto("/");

    const toggle = page.locator("#volume-toggle");
    const slider = page.locator("#volume");
    await expect(toggle).toBeVisible();
    await expect(slider).toBeHidden();

    await toggle.click();
    await expect(slider).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    const sliderBox = await slider.boundingBox();
    const toggleBox = await toggle.boundingBox();
    expect(sliderBox).not.toBeNull();
    expect(toggleBox).not.toBeNull();
    // The popover opens above the player bar and stays within the viewport.
    expect(sliderBox.y + sliderBox.height).toBeLessThanOrEqual(toggleBox.y);
    expect(sliderBox.x).toBeGreaterThanOrEqual(0);
    expect(sliderBox.x + sliderBox.width).toBeLessThanOrEqual(390);

    await slider.fill("42");
    await expect
      .poll(async () => page.evaluate("document.querySelector('audio')?.volume"))
      .toBeCloseTo(0.42);

    // Clicking outside closes the popover.
    await page.locator("#now-playing").click();
    await expect(slider).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    // Escape also closes it and returns focus to the toggle.
    await toggle.click();
    await expect(slider).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(slider).toBeHidden();
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  test("queue drawer is a bottom sheet above the player bar and backdrop", async ({
    page,
  }) => {
    await page.goto("/");

    const backdrop = page.locator("#drawer-backdrop");
    await expect(backdrop).toBeHidden();

    await page.locator("#drawer-toggle").click();
    await expect(page.locator("body")).toHaveClass(/queue-open/);
    await expect(backdrop).toBeVisible();
    await page.waitForFunction(
      () => getComputedStyle(document.getElementById("drawer")).transform === "none",
    );

    const sheet = await page.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
      };
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        drawer: rect("#drawer"),
        backdrop: rect("#drawer-backdrop"),
        z: {
          drawer: Number(getComputedStyle(document.getElementById("drawer")).zIndex),
          backdrop: Number(
            getComputedStyle(document.getElementById("drawer-backdrop")).zIndex,
          ),
          playerBar: Number(getComputedStyle(document.getElementById("player-bar")).zIndex),
        },
      };
    });

    expect(sheet.drawer.bottom).toBeCloseTo(sheet.viewport.height, 0);
    expect(sheet.drawer.top).toBeGreaterThan(0);
    expect(sheet.drawer.left).toBeCloseTo(0, 0);
    expect(sheet.drawer.right).toBeCloseTo(sheet.viewport.width, 0);
    expect(sheet.backdrop.left).toBe(0);
    expect(sheet.backdrop.top).toBe(0);
    expect(sheet.z.drawer).toBeGreaterThan(sheet.z.backdrop);
    expect(sheet.z.backdrop).toBeGreaterThan(sheet.z.playerBar);

    // Tapping the backdrop outside the sheet closes it.
    await page.mouse.click(10, 10);
    await expect(page.locator("body")).not.toHaveClass(/queue-open/);
    await expect(backdrop).toBeHidden();
  });
});

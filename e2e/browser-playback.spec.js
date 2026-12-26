const { test, expect } = require("@playwright/test");

/**
 * Walk the collection via the JSON API for a folder with tracks, preferring
 * one with at least two so the advance/skip flows can be exercised. Used to
 * navigate the UI to a page with playable tracks.
 */
async function findFolderWithTracks(request) {
  const categories = await (await request.get("/categories")).json();
  let frontier = categories.categories.map((folder) => folder.id);
  let anyFolder = null;
  while (frontier.length > 0) {
    const id = frontier.shift();
    const folder = await (await request.get(`/folders/${id}`)).json();
    if (folder.tracks.length >= 2) return folder;
    if (folder.tracks.length > 0 && !anyFolder) anyFolder = folder;
    frontier.push(...folder.folders.map((child) => child.id));
  }
  if (anyFolder) return anyFolder;
  throw new Error("no folder with tracks in the test collection");
}

/**
 * The row action buttons (add/next) are hover-revealed with CSS
 * `visibility: hidden`; hovering the row first is what makes them
 * clickable.
 */
async function addTrackRow(page, index = 0) {
  const row = page.locator(".track-list li").nth(index);
  await row.hover();
  await row.locator(".action-add").click();
}

async function openQueue(page) {
  await page.locator("#drawer-toggle").click();
}

/**
 * Drag one queue row onto another. `placement` picks the half of the target
 * to drop on, which is how the queue decides whether the dragged track goes
 * before or after it.
 */
async function dragQueueRow(page, from, to, placement = "before") {
  const source = page.locator("#queue-list li[data-index]").nth(from);
  const target = page.locator("#queue-list li[data-index]").nth(to);
  const box = await target.boundingBox();
  if (!box) throw new Error("queue row has no bounding box");
  await source.dragTo(target, {
    targetPosition: {
      x: box.width / 2,
      y: placement === "before" ? 3 : box.height - 3,
    },
  });
}

function queueTitles(page) {
  return page.locator("#queue-list .queue-title").allTextContents();
}

function audioState(page) {
  return page.evaluate("(() => { const a = document.querySelector('audio'); return a ? { paused: a.paused, currentTime: a.currentTime } : null; })()");
}

test.describe("browser playback", () => {
  test("the default mode is browser playback", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#player-bar")).toHaveAttribute("data-mode", "browser");
    await expect(page.locator("#mode-browser")).toHaveClass(/active/);
    await expect(page.locator("#mode-jukebox")).not.toHaveClass(/active/);
    await expect(page.locator("#transport-play")).toBeVisible();
  });

  test("playing a track sounds it in the browser", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const track = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    await page.locator(".track-title", { hasText: track.title }).first().click();

    // The bar shows the track, and the audio element is really playing:
    // its position advances.
    await expect(page.locator("#now-playing .np-title")).toHaveText(track.title);
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.5);
    await expect(page.locator("#transport-pause")).toBeVisible();
    // The drawer marks the current track as playing.
    await expect(page.locator("#queue-list li.playing .queue-title")).toHaveText(
      track.title,
    );
  });

  test("going back keeps the player playing", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const track = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    await page.locator(".track-title", { hasText: track.title }).first().click();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.5);

    // Leave the page with a boosted navigation, then use the browser's back
    // button. History restores only #content, so the player bar (and the
    // audio element behind it) is never swapped out and playback continues.
    await page.locator(".brand").click();
    await expect(page).toHaveURL("/");
    await page.goBack();

    await expect(page).toHaveURL(`/browse/${folder.id}`);
    await expect(page.locator("#now-playing .np-title")).toHaveText(track.title);
    await expect(page.locator("#transport-pause")).toBeVisible();
    expect((await audioState(page)).paused).toBe(false);
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.5);
  });

  test("the track row play button plays the track now", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const track = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    const row = page.locator(".track-list li").first();
    await row.hover();
    await row.locator(".action-play").click();

    // The bar shows the track and the audio element is really playing.
    await expect(page.locator("#now-playing .np-title")).toHaveText(track.title);
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.5);
    await expect(page.locator("#transport-pause")).toBeVisible();
  });

  test("add queues without playing; the play button starts the front", async ({
    page,
  }) => {
    const folder = await findFolderWithTracks(page.request);
    const first = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);

    // Queued, not playing: the bar names the track but the transport shows
    // the play button, and the audio element is silent and idle.
    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);
    await expect(page.locator("#transport-play")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBe(0);

    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.5);
  });

  test("a finished track advances to the next one", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const [first, second] = folder.tracks;
    test.skip(!second, "needs an album with two tracks");

    await page.goto(`/browse/${folder.id}`);
    // Queue both, then start the front from the transport.
    await addTrackRow(page, 0);
    await addTrackRow(page, 1);
    await page.locator("#transport-play").click();
    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);

    // Seek to the very end of the track; the ended event must advance the
    // session queue and start the next track.
    await page.evaluate(
      "(() => { const audio = document.querySelector('audio'); audio.currentTime = audio.duration - 0.2; })()",
    );
    await expect(page.locator("#now-playing .np-title")).toHaveText(second.title, {
      timeout: 10_000,
    });
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.2);
    // The drawer now highlights the second track.
    await expect(page.locator("#queue-list li.playing .queue-title")).toHaveText(
      second.title,
    );
  });

  test("skip advances to the next track", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const [first, second] = folder.tracks;
    test.skip(!second, "needs an album with two tracks");

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await addTrackRow(page, 1);
    await page.locator("#transport-play").click();
    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);

    await page.locator("#transport-skip").click();
    await expect(page.locator("#now-playing .np-title")).toHaveText(second.title);
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.2);
  });

  test("clear stops the player and empties the queue", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await page.locator("#transport-play").click();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.2);

    // The drawer is off-canvas until it is opened.
    await page.locator("#drawer-toggle").click();
    await page.locator("#queue-clear").click();
    await expect(page.locator("#queue-list .queue-empty")).toHaveText(
      "The queue is empty",
    );
    await expect(page.locator("#now-playing")).toContainText("Nothing playing");
    await expect
      .poll(async () => page.evaluate("document.querySelector('audio')?.paused"))
      .toBe(true);
  });

  test("adding a track while playing keeps the bar showing pause", async ({
    page,
  }) => {
    const folder = await findFolderWithTracks(page.request);
    const [first, second] = folder.tracks;
    test.skip(!second, "needs an album with two tracks");

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();

    // A queue add swaps the bar out-of-band; the re-rendered transport must
    // still match the audio element, which is still sounding the front track.
    await addTrackRow(page, 1);
    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);
    await expect(page.locator("#transport-pause")).toBeVisible();
    await expect(page.locator("#transport-play")).toBeHidden();
    expect((await audioState(page)).paused).toBe(false);
  });

  test("the volume slider drives the browser player", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    test.skip(folder.tracks.length < 2, "needs an album with two tracks");

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();

    await page.locator("#volume").fill("42");
    await expect
      .poll(async () => page.evaluate("document.querySelector('audio')?.volume"))
      .toBeCloseTo(0.42);

    // A bar swap re-renders the slider at its default; it must be pointed
    // back at the volume the audio element is really using.
    await addTrackRow(page, 1);
    await expect(page.locator("#volume")).toHaveValue("42");
    expect(await page.evaluate("document.querySelector('audio')?.volume")).toBeCloseTo(
      0.42,
    );
  });

  test("toggling modes switches the bar and stops the other player", async ({
    page,
  }) => {
    const folder = await findFolderWithTracks(page.request);

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();

    // Switch to jukebox: the bar becomes the server-driven flavor and the
    // browser player stands down.
    await page.locator("#mode-jukebox").click();
    await expect(page.locator("#player-bar")).toHaveAttribute("data-mode", "jukebox");
    await expect(page.locator("#mode-jukebox")).toHaveClass(/active/);
    await expect
      .poll(async () => page.evaluate("document.querySelector('audio')?.paused"))
      .toBe(true);

    // Switch back: the session queue is still there, loaded and paused.
    await page.locator("#mode-browser").click();
    await expect(page.locator("#player-bar")).toHaveAttribute("data-mode", "browser");
    await expect(page.locator("#mode-browser")).toHaveClass(/active/);
    await expect(page.locator("#transport-play")).toBeVisible();
    await expect(page.locator("#now-playing .np-title")).toHaveText(
      folder.tracks[0].title,
    );
  });

  test("the folder title play button plays the folder now", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const first = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    // The h1 buttons are hover-revealed like the row actions.
    await page.locator("h1").hover();
    await page.locator("h1 .action-play").click();

    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.5);
    await expect(page.locator("#transport-pause")).toBeVisible();
  });

  test("the folder title add button queues the folder without playing", async ({
    page,
  }) => {
    const folder = await findFolderWithTracks(page.request);
    const first = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    await page.locator("h1").hover();
    await page.locator("h1 .action-add").click();

    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);
    await expect(page.locator("#transport-play")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBe(0);
  });

  test("the folder title next button queues the folder behind the current", async ({
    page,
  }) => {
    const folder = await findFolderWithTracks(page.request);
    const [first, second] = folder.tracks;
    test.skip(!second, "needs an album with two tracks");

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await page.locator("#transport-play").click();
    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);

    await page.locator("h1").hover();
    await page.locator("h1 .action-next").click();

    // Next inserts the whole folder behind the current track, so the first
    // track is queued again and the second lands one deeper: three entries.
    const queued = page.locator("#queue-list li");
    await expect(queued).toHaveCount(3);
    await expect(queued.nth(2)).toContainText(second.title);
    await expect(page.locator("#now-playing .np-title")).toHaveText(first.title);
  });

  test("spacebar toggles pause/play", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const track = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.5);

    // Spacebar pauses.
    await page.keyboard.press("Space");
    await expect(page.locator("#transport-play")).toBeVisible();
    await expect(page.locator("#transport-pause")).toBeHidden();
    expect((await audioState(page)).paused).toBe(true);

    // Spacebar plays again.
    await page.keyboard.press("Space");
    await expect(page.locator("#transport-pause")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.paused"),
      )
      .toBe(false);

    // Spacebar while paused and no track loaded starts the front of the queue.
    await page.evaluate(
      "(() => { const audio = document.querySelector('audio'); audio.pause(); audio.removeAttribute('src'); currentTrackId = null; })()",
    );
    await expect(page.locator("#transport-play")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.locator("#now-playing .np-title")).toHaveText(track.title);
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? -1"),
      )
      .toBeGreaterThan(0.2);
  });

  test("the pause button toggles to play", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const track = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.paused"),
      )
      .toBe(false);

    // Clicking pause while playing should toggle back to play, not stay paused.
    await page.locator("#transport-pause").click();
    await expect(page.locator("#transport-pause")).toBeHidden();
    await expect(page.locator("#transport-play")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.paused"),
      )
      .toBe(true);

    // Clicking pause again (now showing play) should start playing.
    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.paused"),
      )
      .toBe(false);
  });

  test("the progress bar seeks in the browser player", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const track = folder.tracks[0];

    await page.goto(`/browse/${folder.id}`);
    await page.locator(".track-title", { hasText: track.title }).first().click();
    await expect(page.locator("#transport-pause")).toBeVisible();
    // The slider becomes usable once the browser knows the track duration.
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.duration ?? 0"),
      )
      .toBeGreaterThan(60);

    await page.locator("#seek").fill("30");
    await expect
      .poll(async () =>
        page.evaluate("document.querySelector('audio')?.currentTime ?? 0"),
      )
      .toBeGreaterThan(29);
    await expect(page.locator("#progress")).toContainText("0:30");
  });

  test("the jukebox progress bar seeks on the server", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);

    await page.goto(`/browse/${folder.id}`);
    await page.locator("#mode-jukebox").click();
    await expect(page.locator("#player-bar")).toHaveAttribute(
      "data-mode",
      "jukebox",
    );

    const row = page.locator(".track-list li").first();
    await row.hover();
    await row.locator(".action-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();
    // The server's render carries the track duration into the slider.
    await expect(page.locator("#seek")).toBeEnabled();

    await page.locator("#seek").fill("5");
    await expect
      .poll(async () => {
        const status = await (await page.request.get("/status")).json();
        return status.position_secs ?? 0;
      })
      .toBeGreaterThan(4);

    // Stop the server player and leave the jukebox queue empty.
    await page.locator("#drawer-toggle").click();
    await page.locator("#queue-clear").click();
  });

  test("the queue can be reordered by dragging while idle", async ({ page }) => {
    const folder = await findFolderWithTracks(page.request);
    const [first, second] = folder.tracks;
    test.skip(!second, "needs an album with two tracks");

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await addTrackRow(page, 1);
    await expect(page.locator("#queue-list li[data-index]")).toHaveCount(2);
    await openQueue(page);

    // Nothing is playing, so even the front of the queue can be reordered.
    await dragQueueRow(page, 1, 0, "before");
    await expect(page.locator("#queue-list .queue-title")).toHaveText([
      second.title,
      first.title,
    ]);
  });

  test("the playing track and the top of the queue are locked", async ({
    page,
  }) => {
    const folder = await findFolderWithTracks(page.request);
    const [first, second] = folder.tracks;
    test.skip(!second, "needs an album with two tracks");

    await page.goto(`/browse/${folder.id}`);
    await addTrackRow(page, 0);
    await addTrackRow(page, 1);
    await page.locator("#transport-play").click();
    await expect(page.locator("#transport-pause")).toBeVisible();
    await openQueue(page);

    // The playing row is the front of the queue and cannot be dragged.
    const playing = page.locator("#queue-list li.playing");
    await expect(playing.locator(".queue-title")).toHaveText(first.title);
    await expect(playing).toHaveAttribute("draggable", "false");

    // Dropping another track ahead of it is rejected too.
    await dragQueueRow(page, 1, 0, "before");
    await expect(page.locator("#queue-list .queue-title")).toHaveText([
      first.title,
      second.title,
    ]);
  });
});

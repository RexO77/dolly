# Close-ups

Dolly makes a still or a short video of a part of your UI. Add the toolbar to your app, pick on the page, and save or copy a 4K PNG. Video export needs `dolly open` or the command line.

```sh
npm i @nischalskanda/dolly
```

**React.** Add this in a client component. Dolly renders in development. Pass `force` to enable it in a production build.

```jsx
import { Dolly } from '@nischalskanda/dolly/react';
<Dolly />
```

**Vite.** Add the plugin to your Vite config to inject the toolbar and serve the capture proxy in development.

```js
import { dolly } from '@nischalskanda/dolly/vite';
export default { plugins: [dolly({ inject: true })] };
```

**Plain JS.** Call `mount` from your development entry. It returns a function that removes Dolly.

```js
import { mount } from '@nischalskanda/dolly/kit'; mount();
```

Press Alt+D (Option+D on a Mac) or click the Dolly button. Click an element or drag an area. Arrow keys move between elements, Enter picks, and Escape cancels. Choose a look, size, and background, then save or copy the PNG. Film uses the launch camera and the page around the subject. Flat uses the selected part and lets you set padding and a window frame.

Both `mount` and `<Dolly />` accept `shortcut` (for example `{ code: 'KeyD', shiftKey: true, altKey: true }`, or `false`) and `proxy` (a URL ending in `?url=`, or `false`). The default proxy URL is `/__dolly/proxy?url=`. Use `dolly()` in Vite to serve the proxy with a manual mount. Image copy requires a secure context and clipboard permission. Browser capture can omit page features it cannot draw, and the toolbar shows any capture notes.

To try the toolbar in Wrenly, run `npm run build:kit` and `node examples/demo/app/serve.mjs`, then open `http://localhost:5190/?dolly`.

## Keep a pick

Click **Keep** to save the page, viewport, colour scheme, scroll position, and framing choices. The subject is either an element selector or the rectangle you dragged. Open **Kept picks** to rename, delete, or re-shoot a pick. Toolbar replay uses the saved page, viewport, and colour scheme. Keep the same viewport and colour scheme to replay there, or use the CLI to set them for you.

Dolly tries a unique test ID, ID, accessible label, or role and name before it tries a short path through the page. If there is no unique selector, drag an area instead. A selector follows its element if the page changes. An area uses the same viewport coordinates.

| Where you picked | Where Dolly keeps it |
| --- | --- |
| Vite dev server with the Dolly plugin | `dolly.picks.json` at the Vite project root, ready to commit if you want |
| `dolly open` | `out/closeups/picks.json` in a workspace, or `picks.json` beside the PNGs |
| Plain mount or React without the plugin | The current site's browser storage |

**Copy pick** copies a versioned JSON file with a single pick. **Copy for agent** gives the agent the subject, page, and replay command. When a pick has a custom background image, send the Copy pick JSON with it. The image is embedded in the file.

## Command line

For agents and scripts, use `dolly closeup` to make a still or a video from a live page, an image, or the screen.

```bash
dolly closeup https://example.com ".pricing"
dolly closeup wrenly ".topbar-actions" --look film --dark
dolly closeup wrenly ".topbar-actions" --look film --dark --video --seconds 4 --loop
dolly closeup shot.png --area 40,120,600,320 --background paper
dolly closeup --screen --background "#2a2733,#0f0e12"
```

`--video` writes a silent H.264 MP4 next to its PNG poster. The poster shows the opening frame. Videos run for 4 seconds by default. Use `--seconds N` to set the length and `--loop` to ease back to the opening view. Flat video pushes slowly in at 30 fps. Film video follows the launch camera's drift at 24 fps with motion blur, grain, and the launch film's depth of field. Each video uses one capture at the density the move needs.

### Re-shoot kept picks

```bash
dolly closeup --picks dolly.picks.json
dolly closeup --picks dolly.picks.json "Issue filters" --to ./shots
```

Leave out the name to re-shoot the whole file, or pass the exact name to re-shoot matching picks. Dolly writes one PNG per pick, reports identical images, and names any selector that cannot be matched uniquely. Use `--to` to choose the output directory. The CLI opens a fresh Chrome context. For a signed-in page, re-shoot in the same `dolly open` session. Page state managed by the app, such as open menus or scroll positions inside panels, is set by the page when it loads.

## Why it stays sharp

A screenshot has the pixels it was taken with. Zoom into a button four times and every edge goes soft, because each pixel is now four pixels wide.

A live page is different: Dolly renders it again. It opens the page once, then raises Chrome's pixel ratio on the open page to whatever the close-up needs (up to 8x) and captures only the part it frames. A button that fills a 4K frame is drawn at 4K, with real text, not stretched pixels.

## What it can start from

| Source | How sharp | How |
| --- | --- | --- |
| A web page | Up to 8x, rendered again | a URL, or a project's name (Dolly starts it, `--path` picks the page) |
| A Chromium desktop app | Up to 8x, rendered again | `dolly open --app`, if the app allows Chromium remote debugging |
| A screenshot or image | What the file has: a Retina PNG is 2x | the file's path; a PNG's own pixel ratio is read from it, `--density` sets it otherwise |
| The screen, on macOS | The display's: 2x on Retina | `--screen`: drag an area, or press space and click a window |

An image is never magnified past its pixels. When a part would need more than the file has, the close-up shows it smaller and says so, rather than blurring it. A sharper source, or a smaller `--size`, fills more of the frame.

A Mac app captured on a Retina display has 2x, which holds a close-up of a panel well and a single button less well.

## Open a site you cannot change

Ask your coding agent:

> Install Dolly and open https://... so I can sign in and take close-ups

```bash
dolly open https://example.com
```

Dolly opens the site in a visible window using your installed Google Chrome. Sign in there, including any SSO or two-factor steps. Open Dolly, then click **Pick a part** and click an element or drag over the area you want. Choose **Save PNG** for a still or **Save video** for a four-second loop and its PNG poster. The toolbar shows the render progress and saved path. Close the window when you are done.

Dolly captures the selected area at up to 8x, with each side capped at 16,384 pixels. Files go to `out/closeups/` in a Dolly workspace or to Downloads outside one. Use `--to DIR` to choose a folder. If a name is taken, Dolly adds `-2`, `-3`, and so on.

Each hostname has its own Chrome profile. It holds session cookies and other browsing data and lives under one of these folders:

- macOS, `~/Library/Application Support/dolly/profiles/`
- Linux, `$XDG_DATA_HOME/dolly/profiles/` or `~/.local/share/dolly/profiles/`
- Windows, `%LOCALAPPDATA%\dolly\profiles\`

Use `--fresh` for an empty profile that is removed on close. Run `dolly open https://example.com --forget` to remove that host's saved profile, including its cookies. Use `--viewport 1200x800` to size the page or `--dark` to ask the site for dark mode.

## Open a desktop app

Quit the app first. On macOS, pass its installed name or the path to its `.app` bundle. On Windows and Linux, pass the executable path.

```sh
dolly open --app "Slack"
dolly open --app "/Applications/Slack.app" --to captures
dolly open --app "C:\Apps\MyApp.exe"
```

Dolly launches the app with Chromium remote debugging on localhost and adds its toolbar to the app's web windows. Pick an area inside a window to capture it at up to 8x. The app uses its usual profile. Quit the app or press Ctrl-C to finish.

This works with Electron and other Chromium apps that accept the debugging flag. Some apps reject the flag or ship a build with Chromium remote debugging disabled. Electron's `nodeCliInspect` fuse controls the separate main-process debugger. An app's content security policy can also block parts of the toolbar.

For native UI, window chrome, or an app Dolly cannot attach to, use `dolly closeup --screen` on macOS. On Windows and Linux, pass a screenshot from your system to `dolly closeup`.

## Name the part

- A CSS selector, for a page: `".pricing"`, `"text=New issue"`, anything Playwright reads. The first match is scrolled into view and framed.
- `--area x,y,w,h`, in CSS pixels for a page and points for an image (a 2x screenshot 2880 pixels wide is 1440 points wide).
- Neither: the whole page, or the whole image.

`dolly inspect <project>` lists a page's controls with their boxes, which helps find a selector or an area.

## Looks

**flat** (the default): the part, level and crisp, as a card on a background with a soft shadow. The card holds the part alone with padding of its own edge colour around it (half the part's smaller side, 8 to 32 CSS pixels, or `--padding N`), so nothing beside it is cut in half at the card's edge. `--context` fills that space with the real page instead. `--window` puts the card in a browser window.

**film**: a launch film's hero shot of the part, the same renderer `dolly film` uses: tilted back in a black void, text on a diagonal, light falling off into the dark. A still is read rather than glimpsed, so its focus is deeper than a film's: `--depth` runs from 0 (all in focus) to 1 (a launch film's thin focal plane), 0.4 by default.

## Backgrounds

For the flat look, `--background` takes:

- a name: `dusk` (the default), `ink`, `paper`, `wash`
- one colour: `#1d1b22`
- two colours, for a gradient from the top left: `#2a2733,#0f0e12`
- an image file, which covers the frame: `--background ~/Pictures/wall.jpg`

## Sizes

`--size landscape` (3840x2160, the default), `square` (2160x2160), `portrait` (2160x2700), or any `WxH`, like `1200x630` for a link preview.
Video widths and heights must both be even.

## Where it goes

In a workspace, `out/closeups/<page and part>-<look>.png`. Outside one, the current folder. `--to FILE` names it.

## From Node

```js
import { closeup, closeupVideo, pageSource, writePng } from '@nischalskanda/dolly';

const source = await pageSource({ url: 'https://example.com', colorScheme: 'dark' });
const subject = await source.measure('.pricing');
const { frame, width, height, notes } = await closeup({ source, subject, look: 'flat', background: 'paper' });
writePng(frame, width, height, 'pricing.png');
await closeupVideo({ source, subject, look: 'flat', out: 'pricing-loop.mp4', loop: true });
await source.close();
```

`imageSource(path, {density})` reads an image the same way. Every number behind a close-up is in `CLOSEUP`, in `engine/closeup-frame.mjs`.

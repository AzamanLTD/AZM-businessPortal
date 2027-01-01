# Testing the app storefront in Experience Studio

The local preview places Flutter inside the existing editor’s storefront window. The controls, draft, undo flow and save request still belong to the portal. The preview has no save, account, checkout or order API. Selecting a product identifies it as a preview. Comparing layouts and editing other screens continue to use the existing portal previews.

This version covers loaded Shop and Eat catalogues with one to 500 visible products. It uses the app’s actual ShopPresentation, EatPresentation and ComponentStore widgets. It supports templates and the existing custom header, colour, card, section and artwork choices. Zoom changes the scale from 50% to 200% in steps of 25% while the app layout stays at 390 by 800 logical pixels. Scroll the surrounding area to inspect enlarged details. Zoom keeps the point at the centre of the visible phone area in place where the edges allow it. When the whole width fits, the phone stays centred. The preview window is keyboard focusable. Zoom controls wait for the current draft to finish painting.

The browser check uses a 320-pixel-wide viewport around the phone. It scrolls away from the top left, measures the centre in logical phone pixels, zooms to 125%, changes the design and resets to 100%. The centre must remain within one logical pixel on both axes for Shop and Eat. The test page intercepts every request and does not require a live business.

## Check both projects without a server

Use a local checkout of the Flutter frontend that contains tool/build_studio_preview.dart. Prepare each repository’s normal dependencies. Run one Flutter command at a time in the frontend.

```sh
flutter test test/storefront/studio_canvas_test.dart
dart run tool/build_studio_preview.dart
```

In the portal, substitute the path to that generated build/studio-preview directory in the last command. The test uses locally installed Chrome. Set STUDIO_BROWSER to chromium to use the Playwright Chromium channel instead.

```sh
npx vitest run src/test/studio-canvas.test.jsx src/test/storefront-components.test.jsx src/test/storefront-layouts.test.jsx --maxWorkers=1
npm run build
node scripts/test-studio-preview.mjs ../AZM-frontend/build/studio-preview
```

The browser test serves all requests from memory or local files through Playwright interception. It checks that an unmarked Flutter build never starts a frame and that an older marked renderer returns to the regular editor when a branch label is required. It then exercises both catalogue categories with synthetic data, receives a rendered frame for each draft, applies a component edit with a single branch name, zooms and returns to the original editor. It does not establish visual parity with a physical device.

## Branch names and incomplete drafts

The Flutter frame is available for complete catalogues after section matching finishes. A Branch header also needs a successful locations read. For a single active branch, the portal shares only its trimmed display label, limited to 120 UTF-16 code units without control characters or line separators. Missing or invalid single-branch labels keep the editor preview. With zero or multiple branches the app uses its ordinary Shop or Menu caption. No location records are sent.

The version 1 ready message advertises `branchLabel: true` when the renderer can display that name. A frame without this capability falls back to the editor for drafts that require a label. The previous render stays hidden until the newest draft is painted. An incomplete catalogue or a failed branch read removes the frame. Reopen it after the data is available again.

## Try the editor on loopback

Copy the generated build/studio-preview contents into the ignored studio-flutter directory at the portal root. The index should be at studio-flutter/index.html. Use a fresh directory if a previous local build exists. Keep the build out of public and dist.

Before opening a frame the portal looks for a single `<meta name="azaman-studio-canvas" content="1">` in the document head, the preview base path and the Flutter bootstrap script. This helps catch accidental copies of the full application. An older build without the marker falls back to the editor. Rebuild with the dedicated script above and replace the whole local preview directory. Never add the marker to the normal app or combine files from different builds. The marker does not authenticate code.

Start the portal with the project’s local test data and VITE_STUDIO_FLUTTER_PREVIEW=true in its development environment. Open Studio on localhost or 127.0.0.1, choose a Shop or Eat layout with visible items and press **Try app preview**. Change the heading, switch templates and try custom components. Confirm the unsaved changes appear in the window and that switching to **Use editor preview** preserves the draft. The Flutter build may request public Cloudinary product images when a catalogue includes them. Use image-free fixtures for offline checks.

The local entry point expects the exact window and origin that opened it. A random per-frame session prevents stale responses from a previous window. Each draft carries a growing revision. The editor sends only display fields and accepts only readiness, paint and rejection responses. A missing build, malformed draft or stalled handshake returns the merchant to the existing preview. This is trusted local code running on the same origin. The frame is not an isolation boundary for untrusted scripts.

## Product button shape

With the local preview flag on, build an Eat or Shop page from components and choose **Product button corners**. The default follows the chosen layout. Soft, Squared and Rounded use radii of 12, 4 and 48 logical pixels respectively. The choice affects ordinary product actions, including a single leftover item in an otherwise swipeable layout. Swipe arrows, basket and checkout controls retain their existing shapes.

Until the matching backend and customer app are released, keep VITE_STUDIO_PRODUCT_CORNERS unset. A local change is preview-only and blocks both Save experience and the conflict overwrite action. Choosing **Layout default** removes the override. Choosing a swipe style also drops a temporary preview override and hides the selector. Already supported corner values can be read and displayed without enabling new edits.

Only after both readers support sections.forms.corners should a release owner enable VITE_STUDIO_PRODUCT_CORNERS=true. With this capability enabled, the existing section undo, draft save and confirmation path covers shape edits. A built-in layout without components has no new field.

## Verify the compiled files

Running `npm run build` checks every script, stylesheet and module preload linked from the compiled portal, along with the public reporting contact. A missing, empty, wrongly cased or HTML response in place of an asset fails the build. When the optional `studio-flutter` directory exists at the portal root, the same command also checks its dedicated entry, bootstrap and compiled renderer. The browser check above also verifies the renderer when given an external directory. The portal build rejects a copy of this local-only canvas inside `dist` and never uploads it. These file checks do not verify the response headers or caches of a running host.

## Release boundary

Production builds exclude the opt-in path even if the environment variable is set. Hosting headers have not changed. Review a dedicated hosting policy, content security, read-only asset access, bundle size and real-device parity before considering release. Current coverage excludes checkout, detail pages, shell navigation, branch-specific controls, live offers and customer-specific themes. Stay, Ride and Fuel keep the existing preview.

Keep the saved experience as versioned data. A future native iOS renderer can consume the same data and compare fixtures for product order, wrapping, stock labels and appearance. A Flutter web preview alone does not certify a Swift interface.

![ion.rangeSlider](_tmp/logo-ion-range-slider.png)

[Support the plugin on GitHub sponsors](https://github.com/sponsors/IonDen)

# Update History

### Version 2.6.6. January 01, 2027
* `min` and `max` given as an array with one number, for example `data-min="[50]"`, which jQuery reads as an array, now work as that number, the same as `data-min="50"`. The array used to stay an array and gave wrong values. With `data-min="[50]" data-max="[150]" data-from="60"` the slider ended up with a `max` of 50 and a value of 50, and with `min: [50], max: 100, from: 60` the value was 100; both now give 60. With `min: 0, max: [250]` and the handle on 250, an `update()` that did not set `from` moved the handle to 0, and it now stays on 250. With `step_from_min` and a `from` above `min`, an array in `min` stopped the slider with an error
* With arrays in `min` and `max`, the callbacks now get both as numbers. An array with two or more entries, such as `[10, 20]`, now gives `NaN`, as the string "abc" does
* A slider with the same number in both arrays, such as `min: [5], max: [5]`, now fires `onFinish` after a press, as `min: 5, max: 5` does
* Issues: #995

### Version 2.6.5. December 25, 2026
* `update()` called from a jQuery `change` or `input` listener on the input no longer loops. With a listener that calls `update({})`, a click, a drag, an arrow key press or the page's own `update({from: 70})` used to report the same value again and again, until the browser stopped it with "Maximum call stack size exceeded". `onChange` and `onFinish` never fired for that click, drag or key press. The listener now hears each new value once, and both callbacks fire. As with `update()` called from `onChange`, each call rebuilds the slider, so a drag still ends at its first movement and the track loses focus. Two sliders that update each other from such listeners looped in the same way and now settle on one value
* `onChange` no longer fires after the page's own `update()` or `reset()` when a `change` or `input` listener answers that change with one `update()` of its own
* With `drag_interval`, a click on the track moves the interval as a whole and now stops it as soon as either handle reaches a limit. Each handle used to stop on its own, which could cross the handles or change the width of the interval. With `min: 0, max: 100, from: 60, to: 80, from_min: 50`, a click at 10 % of the track used to give 50 and 0 and now gives 50 and 70. With `from_max: 70` instead, a click at 95 % used to give 70 and 100 and now gives 70 and 90. The arrow keys after such a click, and a drag of the merged value label after it, stop at the limit in the same way. Dragging the interval by its bar, or moving it with the arrow keys after a press on the bar, can still stretch it at a limit (#879)
* A drag goes on when the width of the slider changes during it, also when the interval is dragged by its bar. The handle used to stay in place until the release. The change of width keeps the value, and the next movement of the pointer brings the handle back under it
* The arrow keys keep working after the width of a focused slider changes; they used to do nothing until the slider got focus again. An arrow key pressed right after the change no longer makes the value jump: with `min: 0, max: 100` and the handle on 39, one press after a change from 600 to 400 pixels could give 61 and now gives 40. The keys also work on a hidden slider that gets focus as soon as it is shown
* `onChange` now also fires for a click, an arrow key press or a drag movement made just before the width of the slider changes, and for an arrow key pressed just after it, while the slider has not been redrawn yet. It used to be left out. A change of width alone still fires no `onChange`
* Issues: #963, #985, #988

### Version 2.6.4. December 24, 2026
* A click on the track right after the slider's container changes its width now goes to the clicked position, and `onChange` fires when the value changes. The slider notices a new width on its next redraw, up to 300 ms later, and a click before that redraw was calculated with the old width. With `min: 0, max: 100, from: 30`, after a change from 600 to 400 pixels, a click at 80 % of the track used to give 53 and now gives 81, the same as a later click
* A press on a handle, a value label or, with `drag_interval`, the interval right after such a change of width now starts a drag. The handle used to stay in place for the whole press
* Such a click and such a press also work right after a slider in a hidden container is shown, for example when a tab or a dialog opens. A slider created there used to ignore such a click with jQuery 3.3 or newer, and went to a wrong value with older versions. With jQuery 3.3 or newer, a slider that was hidden and shown again could jump on the first pixel of a drag, from 30 to 62 on the slider above
* `destroy()` called from `onChange`, or from a jQuery `change` or `input` listener on the input, no longer throws an error, and neither does `destroy()` from `onFinish`, which could throw at the release of a handle. The slider ends there, none of its later callbacks fire, and the input keeps the value just set. A new slider can be created on the same input inside the callback
* Issues: #973, #974, #982

### Version 2.6.3. December 22, 2026
* A press that follows a click on the track within 300 ms no longer changes the value the click has set. With `min: 0.5, max: 10.5, step: 1, from: 5.5`, a click at 20 % of the track gives 3, and pressing and releasing the handle right after it used to turn that into 4; it now stays on 3. The same holds for a press on a value label and, with `drag_interval`, on the interval. `onChange` and `onFinish` for the click each fire once, before the `onFinish` of the press, as in 2.6.2. A press that moves the pointer still drags the handle; on a few sliders that drag now ends one step away from where 2.6.2 ended it, on the value the same drag gives when it starts later
* On a double type slider with `drag_interval` whose two value labels are merged into one, a press on the merged value label within 300 ms of a click on the track no longer undoes the click. With `min: 0, max: 100, step: 5, from: 40, to: 45` on a slider 300 pixels wide, a click at 10 % of the track moves the handles to 5 and 10, and that press used to put them back on 40 and 45 without firing `onChange`
* Issues: #968

### Version 2.6.2. December 13, 2026
* On some sliders the handle could not reach `max`, and now it does. With `min: 0, max: 3.3, step: 1`, a start value of 3.3 used to load as 3, and a drag, a click on the end of the track, the right arrow key and `update({from: 3.3})` all stopped on 3; the handle now reaches 3.3 and stays there. A whole `max` can be affected too: `min: -0.3, max: 100, step: 1` used to stop on 99.7 and now reaches 100. From 3.3 the left arrow key goes to 2 and skips 3, which is still open (#936). On some of these sliders the stops at the end of the track change too: with `min: 0.2, max: 17.2, step: 1` the last three stops are now 15, 16 and 17.2, where 2.6.1 stopped on 15, 16 and 17; a start value of 17 still loads as 17 and becomes 17.2 at the first drag or right arrow key press. A handle on `max` no longer moves without being touched; the one exception is the `max_interval` case in the next point. 2.6.1 still moved such handles on some sliders: on `type: "double", min: -0.755, max: 12.3, step: 0.75` the to handle used to read less than 12.3 and drop a little at each of the next few resizes, and now holds 12.3. Sliders that already reached `max` keep their values
* Same sliders, double type: a pair with a handle on `max` can end differently than in 2.6.1. On `min: 0, max: 3.3, step: 1` with `drag_interval`, an interval dragged to the end with the handles on 1 and 2 ends on 2 and 3.3 and used to end on 2 and 3. With `max_interval: 2` and the handles on 2 and 3.3, a from handle dragged to the start of the track leaves them on 1 and 3.3, wider than `max_interval` allows, until the next `update()` moves the to handle to 3. With `min_interval: 1` and the handles on 0 and 3.3, a from handle dragged to the end of the track reads 2 and is drawn a little to the right of 2 until the next resize or `update()`. A slider such as `min: 0, max: 10.2, step: 1`, which could always reach its `max`, already did all of this in 2.6.1
* A press and release that does not move the pointer no longer changes the value. With `min: 0.5, max: 10.5, step: 1, from: 5`, a press on the handle or on its value label used to move the handle to 6; it now stays on 5 and fires `onFinish` once, as before. The same holds for a press on the interval of a double type slider with `drag_interval`: with `from: 3, to: 7` on that slider it used to give 4 and 8. Any movement along the track, even one pixel, is still a drag and snaps to a step. On the few sliders where the first arrow key press after such a press used to depend on where the handle was pressed, that no longer happens. A press that follows a click on the track within 300 ms can still change the value, as in 2.6.1 (#968)
* A slider that `update()` disables during a drag no longer fires `onFinish` for that drag later. With `from: 30`, a drag to 40 and then `update({disable: true})` used to fire `onFinish` with 40 at the next mouse release anywhere on the page after `update({disable: false})`. Now a release while the slider is disabled fires nothing, with the mouse or with touch, and neither does any later release. If the slider is enabled again before the mouse button is released, that release fires `onFinish` once, as before
* An `update()` called while the interval of a double type slider with `drag_interval` is held now applies and keeps the `min_interval`, `from` and `to` it passes. With `min_interval: 5`, `update({min_interval: 10})` used to be undone at the release, so the limit went back to 5; it now stays 10. With the handles on 30 and 50, `update({to: 45})` used to leave them on 30 and 50 and now gives 30 and 45
* Issues: #935, #938, #969

### Version 2.6.1. December 08, 2026
* A slider whose `min` equals `max`, or whose `values` array has one entry, now responds to presses unless `disable` or `block` is on: releasing a handle and a click on the track each fire one `onFinish`, and so does an arrow key press when `keyboard` is on, with no `onChange` and no change of value. Such a slider used to ignore every press, so code that waited for `onFinish` waited forever. It now handles the mouse, touch and keys like any other slider, so with `keyboard` on, the arrow keys on its focused track no longer scroll the page
* `destroy()` gives the input back its own `tabindex` and `readonly` state; a value the page changed after the slider was last built (created, or rebuilt by `update()` or `reset()`) is left alone. On jQuery 2.0 and newer the input used to keep `tabindex="-1"` and could not be reached with the Tab key, and jQuery 1.x left `tabindex="0"`; either way a `tabindex` the page had set was lost. On every jQuery version an input that was `readonly` before the slider was created came back editable
* `data-values` with a single number, a boolean or a JSON array creates the slider; it used to throw an error and no slider appeared. `data-values="10"` gives one entry, and each element of a JSON array is one entry, so `data-values='["1,000","2,000"]'` gives two entries with a comma in each. `data-values` set to `null`, `[]` or a JSON object used to throw as well and now counts as not set
* With `block`, a press on the part of a value label that sticks out past the slider no longer starts a drag or a click
* Hidden container (jQuery 3.3 or newer): a slider created in a hidden container writes its final value into the input at once. In values mode the input used to stay empty on the single type and read `null;null` on the double type until the slider was shown or updated. Without `values` the input used to hold the value as it was passed and change when the slider was shown: on a slider from 0 to 100, `from: 40.4` read 40.4 and later 40, and now reads 40 from the start
* Hidden container (jQuery 3.3 or newer): `onStart` and `onInit` get the same data as on a visible slider. `from_pretty` and `to_pretty` used to be missing there, `from_percent` and `to_percent` were 0, `from` and `to` were the values as they were passed, and in values mode `from_value` and `to_value` were `null`. After `update()` or `reset()` on a hidden slider, `onUpdate` and the input carry the value rounded to `step` (40 for a passed 40.4), not the value as it was passed
* Hidden container (jQuery 3.3 or newer): a `prettify` function now runs for the handle values when the slider is created, as it does on a visible slider
* On a visible slider without `values`, `update()` makes 2 fewer calls to `prettify` than in 2.6.0 and `reset()` makes 4 fewer; the text it returns is the same
* Negative `min` with more decimals than a fractional `step` (such as `min: -0.395, max: 0.312, step: 0.25`): the value a handle stops on no longer drifts at the next recalculation, except in some cases that are not fixed yet (#938, #900, #882). On that slider two presses of the right arrow key used to give 0.09, and the next resize or `update()` turned it into 0.07. Now the handle stops on -0.395, -0.15, 0.1 and 0.312, and each of them stays through `update()`, `reset()` and a resize. On some of these sliders the left arrow key could not move a handle off `max`: with `min: -84.05, max: -83.55, step: 0.1` a handle on -83.55 stayed there and now walks back to -84.05
* Same sliders: a value can still move without being touched in some cases, such as a handle on `max` on some of them (#938), a start value between two handle positions (#900), or a handle held by `from_min`, `from_max`, `to_min`, `to_max`, `min_interval` or `max_interval` (#882)
* Same sliders: a key press, a click or a drag can report a value one unit of the last decimal of `step` away from the one 2.6.0 reported: -0.15 where 2.6.0 reported -0.16, and with `min: -0.05, max: 0.25, step: 0.1` the first right arrow press gives 0.1 where 2.6.0 gave 0.2. A start value can differ by more: `from: 9` with `min: -0.45, max: 10.01, step: 0.2` used to start on 9.4 and now starts on 9. A grid label can read one step lower, and on a few settings an interval that 2.6.0 kept within the limits now ends shorter than `min_interval` or longer than `max_interval`, in most cases by no more than one step
* On the double type, when the slider is created or updated, a `from_min` or `to_max` that pushes one handle past the other no longer leaves the from handle above the to handle: the other handle moves to meet it. With `from: 10, to: 30`, `from_min: 50` used to give 50 and 30 and now gives 50 and 50; `to_max: 40` on `from: 60, to: 80` used to give 60 and 40 and now gives 40 and 40. The pair stays crossed, as in 2.6.0, when the handle that would have to move is fixed with `from_fixed` or `to_fixed`, or when the limits leave no ordered pair (`from_min` above `to_max`, or a handle whose own min limit is above its max limit). With `drag_interval`, a click on the track, or a key press that follows the click, can still leave the pair crossed, as in 2.6.0, and so can a `from_min` or `to_max` that falls between two handle positions (#882). A handle moved this way stays where it is if the limit is removed later. Where the limits and an interval cannot all be kept, the pair can differ from 2.6.0: with `from: 30, to: 40`, `to_max: 20` and `min_interval: 30` the handles now start together on 20, where 2.6.0 started on 30 and 20
* Issues: #888, #896, #897, #919, #920, #921, #928, #958

### Version 2.6.0. October 18, 2026
* Grid: a `grid_num` below 1 after rounding (such as 0 or a negative number), or one that is not a number, draws the default 4 units and logs one console warning; a fractional `grid_num` is rounded
* Grid: a value range whose `min` equals `max`, or a `values` array with one entry, draws a single grid tick instead of five ticks on the same value, a lone "NaN" tick (with `grid_snap`) or a lone "undefined" tick
* Grid: a `prettify_grid` that returns `undefined` or `null` falls back to `prettify` and then to the built-in formatting; one that throws no longer stops the slider from being created
* Grid: the first grid label is always visible, and so is the last unless it would overlap the first on a very narrow slider; no two visible grid labels overlap
* Grid: every labelled grid tick names a value the handle can reach and sits where the handle stops on it. `grid_num` is a target, so the grid can use more or fewer units than it names: from 0 to 100 with `step: 10` and the default `grid_num` of 4, the grid shows 0, 20, 40, 60, 80 and 100
* Grid: with `grid_margin` on (the default) every grid label is centred on its tick, a shift of a few pixels at most. Shown grid labels no longer carry an inline `visibility: visible`, so a stylesheet rule that hides `.irs-grid-text` now applies to them
* Grid: with `grid_snap`, a value range such as 0 to 2.7 with `step: 0.3` no longer draws a blank extra tick
* `destroy()` hands the input back as it was: no `from` or `to` left in its data, and its disabled state restored
* A slider with `block` no longer responds to the keyboard; the arrow keys used to move it. On a focused blocked slider the arrow keys now reach the page, as with `keyboard: false`
* The input's value is matched against the text of each `values` entry, so `data-values` lists and number-like entries find the right one. With `data-values="1,2,3,4"` and `value="2"` the slider now starts on the entry 2; it used to start on the entry at index 2, which is 3
* On a slider without `values`, `from_value` and `to_value` are `null` after `update()` too; they used to be `undefined` there
* The max label has one space between `max_postfix` and a `postfix` that starts with a space; it used to have two
* On the single type the callback data has `to_pretty`, `to_percent` and `to_value` from the first callback; until the first `update()` or `reset()`, `to_pretty` used to be missing and `to_percent` was 0
* `min_interval` and `max_interval` now also apply when the slider is created and when `update()` runs: a starting pair that breaks either one is moved to keep it, so such a slider can start on different values than before
* With `prettify_enabled: false` the `*_pretty` callback fields are strings, the same as the labels
* The built-in formatting no longer puts the thousands separator inside the decimals: 1.2345 reads "1.2345", not "1.2 345". Values with three decimals or fewer read as before; with `prettify_all_values`, a decimal number inside a text entry is no longer split either
* On the double type a click on the track moves the nearer handle; just past the middle between the handles it used to move the farther one. A click exactly halfway between the handles moves the to handle
* With `drag_interval` and both handles on one value, a click on the track, the key presses after it and a drag of the bar keep the value label visible; they used to hide every value label
* With `drag_interval` and a fixed handle, a key press after a click on the bar now fires `onFinish` and still moves nothing. Since 2.4.0 that press fired nothing, so code that counts `onFinish` calls sees one more
* When `min` is not a whole number of steps (such as `min: 0.5, step: 1`), each arrow key press moves to the next or previous value a drag can reach; a press used to skip a value or do nothing
* `min_interval` now holds when rounding would leave it short with the other handle on `min` or `max`. With `min: 0.5, max: 10.5, step: 1` and `min_interval: 1`, the from handle stops at 9 while the to handle sits on 10.5; it used to stop at 10. The same holds for a `min_interval` that is not a whole number of steps
* That `min_interval` change leaves sliders with `max_interval`, with `step_from_min` or in values mode, and whole-interval drags, as they were before
* README: a note on jQuery 3.0.x and 3.1.x, which measure the `square` skin's handle too wide, so values picked by mouse or touch land slightly off; jQuery 3.2.1 or newer measures it correctly
* README rewritten for first-time readers, with the contributing and releasing guides and the package description revised; the CDN examples list jsDelivr first
* The browser test suite now covers every option, every interaction and a combination matrix of 128 configurations; on every change it runs against jQuery 1.8.3, 3.7.1 and 4.0.0 slim and the minified build (the matrix on 1.8.3 and 3.7.1), and weekly against 19 jQuery builds
* Issues: #875, #877, #880, #881, #883, #884, #885, #886, #887, #889, #890, #891, #892, #893, #898, #903, #906, #909, #910, #911, #918

### Version 2.5.0. September 09, 2026
* New `step_from_min` option makes every value `min` plus a whole number of steps: with `min: 0.5, step: 1` the values are 0.5, 1.5, 2.5 instead of 0.5, 2, 3, and the grid labels follow the same scale. Off by default. An initial `from`/`to`, the handle limits and `min_interval`/`max_interval` should sit on that scale too; a value off it is moved to the nearest point
* New `values_raw` option keeps `values` entries exactly as given, so "20.0" stays "20.0" in `from_value`/`to_value`, in the input and on the label instead of becoming the number 20. Off by default. Spaces around the commas in `data-values` are ignored when it is on
* `drag_interval`: an interval whose width is not a multiple of `step` keeps that width while the bar is dragged, fires one `onChange` per step instead of two, and no longer ends up a step wider after a release. When the width is off the step grid the upper end now sits off the grid instead of the interval changing size
* The built `js` and `css` files on the master branch are now rebuilt and committed after every merge, so master always carries a current build between releases
* Issues: #505, #867, #869

### Version 2.4.2. September 05, 2026
* A double slider whose handles start at the same value can now be opened in either direction: the first drag or key press after the coincident start decides which handle moves, on mouse, touch and keyboard alike
* `data-prettify-separator=""` now disables the thousands separator instead of being ignored, matching what the JavaScript `prettify_separator: ''` option already did
* Fixed a `step`, `min` or `max` written in exponent notation (such as `1e-8`) rounding every interior drag to 0
* Fixed floating-point noise in the from/to values, handle labels and grid ticks on sliders with a negative fractional `min` and a whole-number `step`
* Fixed the grid repeating a label when two ticks land on the same value; the tick mark stays, only the duplicate number is blanked
* Releasing a drag without further movement, a motionless press, or a click or key press that doesn't change the value no longer fires an extra `onChange`
* Fixed `result.min_pretty`/`max_pretty` staying unset or stale when `hide_min_max` is on
* Pull requests no longer need to carry rebuilt `js`/`css` files; CI builds them from source and checks a PR's built files only if the PR itself touched one
* Issues: #507, #681, #684, #760, #772, #851, #852, #853

### Version 2.4.1. September 02, 2026
* `drag_interval`: dragging the whole interval by its bar fires one `onChange` per step instead of two, and the event no longer reports the interval one step wider than it is. On sliders with a visible handle the first leftward step now fires after one step of mouse travel, where it used to need more. Dragging the bar past the left limit keeps the left edge pinned at `from_min` (or `min`)
* Values mode: the callback data object now has `min_pretty` and `max_pretty` (they were undefined), and `from_pretty`/`to_pretty` hold the prettified entry the handle bubble shows rather than the prettified index. A custom `prettify` function is called with real entries only, once per entry when the slider is built or updated. The index-based calls and the stray `0` calls are gone
* The slider renders correctly inside `display: flex` and `inline-flex` containers: `.irs` now declares `width: 100%`. Block layouts are unaffected
* README: the "Callback data" section now says which fields hold the index and which hold the value in values mode
* Tests: pinned that a Tab-key focus never changes the value (the fix itself shipped in 2.4.0)
* Issues: #319, #557, #577, #639, #661, #776

### Version 2.4.0. August 30, 2026
* New `onInit` callback fires once when the slider is created and its first render is done
* New `drag_over_limit` option lets a dragged handle push the other handle instead of stopping at it (mouse/touch drag only)
* New `min_prefix`/`max_prefix` options add a prefix wherever the minimum or maximum value appears, including a from/to bubble that lands on it
* New `prettify_grid`/`prettify_min_max` options format the grid and the min/max labels separately from `prettify`
* New `prettify_all_values` option runs `prettify` on non-numeric `values` entries too
* `prettify` now also accepts the name of a window-global function as a string, checked against a denylist to block arbitrary code execution
* `result` now also mirrors `from_min`, `from_max`, `to_min` and `to_max`
* `to_max` is now applied at initial render, not only afterward
* Arrow-key step no longer doubles when moving the whole interval in `drag_interval` mode, completing the fix started in 2.3.2
* Focusing the slider with keyboard navigation no longer fires callbacks on its own; only real interaction does
* Backfilled browser (Playwright) test coverage for existing behavior
* RELEASING.md now includes a GitHub Release creation step
* npm releases are now published from CI via trusted publishing, with provenance
* Issues: #276, #302, #306, #359, #503, #535, #679, #742, #825, #827, #830, #831, #836

### Version 2.3.2. August 24, 2026
* Keyboard controls in double mode now work on focus, without needing a mouse click first
* Arrow-key step no longer doubles on the single, `from` and `to` handles. `drag_interval` whole-interval stepping is unchanged, tracked in #825
* Fixed the caller's `values` array being mutated by the plugin
* Fixed IE8 syntax hazards in the unminified source (trailing comma, `console` guard)
* Corrected the readme defaults table
* Removed Bower support
* Added build/test/release tooling and CI (npm run build/test, GitHub Actions), with CI covering jQuery 1.8.3 through 4.0.0, full and slim builds
* Issues: #506, #696, #759, #797, #798, #799, #818

### Version 2.3.1. December 19, 2019
* Website update
* Minor bugfixes

### Version 2.3.0. December 11, 2018
* Website update
* Big skins update
* Minor bugfixes

### Version 2.2.0. June 21, 2017
* Slider has `TabIndex` support now. Issue #321
* `keyboard_step` option removed as confusing.
* `keyboard` controls are enabled by default now
* `keyboard` movement is bind to step now
* Traverse extra class names to container. Issue #318
* Prettified values added to `result object`. Issue #356
* It is possible to pass `scope` for callbacks now. Issue #402
* New option `block`. Light version of `disabled` but sliders value can be send with form. Issue #242

### Version 2.1.8. June 19, 2017
* Issues resolved: #420, #423, #441, #464, #479

### Version 2.1.7. March 26, 2017
* Issues: #438
* Reverted: #390

### Version 2.1.6. December 27, 2016
* Issues: #393, #406, #429, #431, #432

### Version 2.1.5. December 12, 2016
* Issues: #331, #332, #333, #337, #338, #343, #358, #374, #380, #389, #390, #394, #411, #412, #413

### Version 2.1.4. April 27, 2016
* Issues: #330, #369

### Version 2.1.3. April 10, 2016
* Issues: #342, #350

### Version 2.1.2. October 13, 2015
* Fixed bugs. Issues: #310, #312, #313, #316

### Version 2.1.1. September 21, 2015
* Fixed bugs. Issues: #305
* New features. Requests: #282

### Version 2.1.0. September 20, 2015
* Fixed bugs. Issues: #288
* New features. Requests: #281, #284, #286, #289
* Some code refactoring
* Code documentation updated

### Version 2.0.13. July 25, 2015
* Fixed bugs. Issues: #208, #270, #273
* New features. Requests: #233

### Version 2.0.12. July 10, 2015
* Fixed more bugs. Issues: #247, #263, #265, #269

### Version 2.0.11. July 02, 2015
* Fixed more bugs. Issues: #247, #253

### Version 2.0.10. June 06, 2015
* Fixed rounding bug. Issue #247

### Version 2.0.9. May 30, 2015
* Fixed critical bug. Issue #246

### Version 2.0.8. May 30, 2015
* Fixed some bugs. Issues: #219, #228, #230, #245

### Version 2.0.7. May 26, 2015
* Fixed memory issue: #220
* Fixed CPU issue: #186
* Merged PRs: #209, #226, #235

### Version 2.0.6. February 17, 2015
* Issues done: #197
* Fixed bug with broken From and To

### Version 2.0.5. February 13, 2015
* Issues done: #193, #195, #201

### Version 2.0.4. February 12, 2015
* Issues done: #174, #184
* NPM support added
* Readme files optimisations

### Version 2.0.3. December 29, 2014
* Issues done: #160, #165, #166, #168, #170

### Version 2.0.2: December 02, 2014
* Issues done: #143, #148, #153, #155, #159
* API update.

### Version 2.0.1: November 15, 2014
* Some bugs fixed
* Some new methods

### Version 2.0.0: November 08, 2014
* New Core
* New API
* Lot's of bug fixes
* Many improvements
* SPM support added

### Version 1.9.3: August 06, 2014
* Bower support added

### Version 1.9.2: August 04, 2014
* New param gridMargin
* Issues done: #89, #94, #96, #97, #98, #103

### Version 1.9.1: April 15, 2014
* Issues done: #81, #82, #85

### Version 1.9.0: March 16, 2014
* Issues done: #65, #68, #70, #77, #78
* New plugin description
* New demos design
* Some new slider params

### Version 1.8.5: January 12, 2014
* Issues done: #12, #30, #33, #43, #47, #52, #58
* Bug fixes
* New param "disable"
* Link to input and slider in all callbacks
* Click on slider to move it

### Version 1.8.2: October 31, 2013
* Issues done: #13, #31, #35, #37, #40
* Some code optimisations

### Version 1.8.1: October 10, 2013
* Issues done: #25
* New Flat UI Skin
* Some skin optimisations

### Version 1.8.0: October 08, 2013
* Issues done: #20, #21, #23, #24, #26
* Removed hideText option
* New method and options
* Improved code style
* Minor optimisations

### Version 1.7.2: September 11, 2013
* Issues done: #15, #16
* Fixed bug on Android-devices
* Added support for negative and fractional values

### Version 1.7.0: August 23, 2013
* Issues done: #7, #8, #9, #10
* Some enhancements

### Version 1.6.3: July 29, 2013
* Issues done: #2
* Moved to Semantic Versioning

### December, 2012
* Plugin release

***

[Support the plugin on GitHub sponsors](https://github.com/sponsors/IonDen)

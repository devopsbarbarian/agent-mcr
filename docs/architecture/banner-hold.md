# Banner clicks

### Banner hold (MCR-180)

A click on a macOS banner opens the session that raised it, and nothing leaves for the operator until they act. The design is MCR-180 comment 17639 with the lead's additions A to D. It replaces the old branch `mcr-180-banner-click`, which guarded each path on the page and failed six reviews.

**Posting.** The service posts banners through `banner::post` (`notify_user` in `harness.rs`, Slack's `Host::notify`). A banner about a session carries the session id in its request identifier, `session/<id>/<random>`, and groups by it (`threadIdentifier`). The state-file notice names none. macOS asks whether the app may post banners once: the app asks right after the person's Allow on the welcome card (`banner::ask`, MCR-251 S2), and `post` still asks before each banner, which gets the stored answer and is the fallback for an install whose app never asked. `ask` touches nothing of the hold. The body shows the attention text, an approval command included: the owner decided this on 26 Nov in MCR-184, although Notification Centre keeps the body on disk.

**The token.** `banner::Hold`, in the app process only. Only the app's `UNUserNotificationCenterDelegate` issues it (`listen_in_app`, set in `setup` before launching ends), with a `CLOCK_UPTIME_RAW` stamp. The click handler runs in this order (`present`): issue the token, emit `harness-banner` to the page, then bring `main` forward for a click about a session. A newer click replaces the token and keeps the hold. A click about no session only changes what is opened. Opening the session does not end the hold, and the hold has no deadline. Nothing of it is written to a store, and the runner and service protocols do not carry it.

**The gate.** `banner::gate` is the only check. The `ack` op is sent only from `acknowledge`, and a view is written only from `Views::type_into`; each asks the gate first, before the service call, the write and the `Draft`. The views' streams are private to `mod views` in `harness_commands.rs` (`add_view`, `type_into`, `close_view`), so the compiler keeps every other piece of the app from them (review 17684 P3.2). The test `every_exit_asks_the_gate` is the second line: it checks by structure, not spelling, in every command file, with line endings and whitespace ignored:
* no other item names the `ack` op;
* only the state, the attach, detach and input commands and the module's own items reach the views (the identifier `views` or `Views` outside a string literal, destructuring included, or the map's type), and only `type_into` writes;
* nothing sends the runner a `write` or `input` op.

Text built to hide from that check (an op name made with `concat!`) is out of its reach and left to review.

While held, the gate refuses:
* every acknowledgement (`HELD`);
* the presence reports xterm makes: focus `CSI I`/`CSI O` and mouse reports (`report_kind`, which `Draft::report` uses too);
* after the first scroll since the click, keys too (`State::Scrolled`, refusal `HELD`, quiet; review 17684 P2): xterm turns a wheel over a full-screen program that does not track the mouse (less, man) into Up and Down keys. The terminal's answers, key-shaped ones included, still pass. A newer click keeps it; only the end of the hold ends it.

Otherwise keys and the terminal's answers to queries pass. A key after the click comes with a key-down that ended the hold first, so a key that meets the hold was typed before the click, until the first scroll after it. An OSC or DCS answer counts as one only whole, to its `BEL` or `ST`: Option+] sends a bare `ESC ]` and Option+Shift+P `ESC P`. A cursor report at row 1, column 2 to 16 (`CSI 1;m R`) is also F3 with a modifier, so it is `KeyShaped`: it passes while held, and is refused with the keys after a key and before a click. Not gated:
* `terminal_resize`: a size is no word of the operator's, and the opened session must draw for the screen;
* reads (attach, list, status);
* commands that only follow a click or key: signal, restart, cockpit, clear draft.

**What ends it.** An `NSEvent` local monitor in every window of the app, which runs before AppKit dispatches the event:
* a key-down ends the hold on acks and focus, but keys, and key-shaped answers, still reach no session until a mouse button goes down (`State::Unclicked`, refusal `CLICK_FIRST`, lead's addition A: a key that ended the hold, and the Enter after it, never answer a menu in a terminal nobody clicked into);
* a left, right or other mouse-down ends it whole.

A scroll ends nothing (review 17665, lead's decision 17666): momentum after a scroll made before the click, and two fingers resting on a trackpad, come as scroll events too. The monitor sees scrolls only to close keys (above). Scrolling the scrollback still works, because it sends nothing; a wheel report to an agent with mouse tracking stays refused until the first click or key. Activation, focus, moves, a button going up, a modifier alone and anything a script makes are no input either. If the monitor cannot be installed, the hold is never armed: a click issues no token and opens nothing, as before MCR-180, and the line `NO_MONITOR` (`banner hold: the input monitor could not be installed; …`) goes to the log (addition B). Installing it has three answers (`Watch`: not here, installed, failed), decided on every platform by `watched`, so AppKit's missing monitor can never read as "no banners here" (17684 P3.1). Only the AppKit and notification calls are macOS code (`banner::platform`); the hold, the gate and their table compile and run their tests on every platform, where the hold is never armed and the gate lets everything through.

**The page** (`src/utils/bannerHold.ts`, installed by `App` in the main window only) never holds anything back for safety.
* It mirrors the hold from the events and one `harness_banner` read at start, for a click that launched the app. The newest `at` wins.
* A held click about a session shows Sessions → Live.
* Live opens the session only from a `harness_list_since` answer whose rows were read after that very click and before any newer one (`banner.at` and `rowsAfter` equal the click's stamp), and only if they list it running. Otherwise it says the session no longer runs. An answer that names a later click or the hold's end opens nothing.
* While the mirror holds, a capture `focus` listener turns away focus into `.hs-terminal`, and a terminal that had the keyboard when the event came gives it up. A trusted `pointerdown` or `keydown` ends that at once; a `wheel` does not, as natively.
* While the mirror holds, `TerminalPane`'s custom wheel handler gives xterm no wheel it would turn into keys or a report (the alternate screen, or mouse tracking on); scrolling the normal screen's scrollback goes on. This is for what the operator sees; the native rule is what holds.
* A refusal starting with `Held:` is quiet where the page sent on its own: the automatic ack, a report or a key after a scroll in `flushInput`. So is either refusal of something the terminal made (`madeByTerminal`: one escape sequence that no key press sent, told by xterm's `onKey`), such as a cursor reply at row 1: no notice, and no Enter dropped for it (17684 P3.3). It is shown where the operator asked (Mark report as seen through an accessibility action, addition C). The ack effect runs again when the mirror ends.

**Tests.** `banner_cases.json` is one table, run by the Rust tests and by the page's fake hold (`src/test/bannerGate.ts`): which `NSEventType`s are input, which writes are which kind of report, and cases of event sequences with their refusals and stamped snapshots. `a_click_while_the_rows_are_read_is_named_as_newer_than_them` holds the order of `stamped_list` (the hold before the rows, then after). `src/App.banner.test.tsx` drives the real window (App → Workbench → SessionWorkspace → LiveWorkspace → TerminalPane on headless xterm) against that fake behind `mockIPC`, with one test per reproduction of reviews 17338 to 17378; every test that leaves Live runs twice, with Past and with Integrations shown, the views a click can find the main window in.

**Left out** (17639 §9):
* the service's delegate and fallback: they wait for MCR-185, which records which process macOS hands a click to;
* an activation that reaches the page before the delegate runs, whose ack and report can leave before the token exists (also MCR-185);
* keys queued in a pane the banner replaces, dropped at unmount as at every pane switch (MCR-224);
* answers to queries replayed from scrollback on mount;
* a refused focus-in report, which is not sent again.

Live opens the session with `select`, as a row click does, and whatever that sends meets the gate. Keep what may leave in the gate, not in page-side guards: guarding each path on the page is what failed six reviews.

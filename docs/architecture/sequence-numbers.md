# Sequence numbers

#### State sequence numbers (MCR-293)

> **Contract, revision 4, built as §7 records.** This contract follows the owner's mirror-numbers scope (MCR-293 comments 18277 and 18286). The owner's choice of 6 Dec, relayed by the lead after 18335, amends that scope: **there is no task-finish number**. Revision 3 answered the re-check 18330 with the lead's choices in 18335; revision 4 makes only the remaining edits of the re-check 18579. It replaces the contracts `a6d240a` and `f325955` on `mcr-293-state-seq`. Line numbers refer to `harness.rs` at main `8dcf009`. The code lands on main after MCR-335, MCR-333 and MCR-334 (agreed order, 18295). That base is called **the integration base** below.

##### 1. Scope and what the owner approves as not covered

Each session gets durable sequence numbers that mirror decisions the service already makes on main: a session enters `idle`, `waiting` or `exited`. A waiter (MCR-294) pins a number. From then on it learns of at least one qualifying entry into each state after that pin, even if the state was short. Nothing changes in turn attribution, task completion, dispatch, the queue, typing or hooks. `apply_hook`, `apply_look`, `trim`, `pump`, `nudge` and `next` decide exactly as on main, and their return values are unchanged. A number is as reliable as the state the service shows today, and no more.

**Not covered: for the owner's approval.** In N1 to N8, N10 to N12 and N14, main's decision is wrong or missing, and the numbers mirror it. In N9, N13 and N16 to N21, and for the pending numbers of N15, main's state can be right: the numbering is limited on purpose. Each of those limits, an outage, a removal or a durable reset among them, needs the owner's approval as a limit.

| # | Case | What the numbers show | What a waiter wrongly concludes |
|---|---|---|---|
| N1 | A late or stale end: an old `Stop` after a new turn started; Codex's notify, which is asynchronous and can be stale | An `idle` entry, `turn_end` | That the target finished and is idle, while a newer turn runs |
| N2 | A repeated end | On a qualifying `idle`, no entry. On an `idle` that does not qualify (`harness`, `screen`, `restored`, `carried`), an entry: an upgrade, provided the end changes the evidence. An end stamped in the same millisecond as the last one (`turn_ended`) leaves the evidence the same and makes no entry, so entries, not only writes, depend on the clock (review 18645, 7). | Qualifying idle: it misses the second end. Other idle: that a turn ended after its pin. |
| N3 | A lost or filtered start (no prompt or tool hook) | `idle` stays. The turn's end makes no entry on a qualifying `idle`, and upgrades one that does not qualify (N2). | A fresh call: "idle now" at once, while the agent works. A pin taken during the turn times out, unless the end upgrades an `idle` that did not qualify. |
| N4 | A `Stop` that another Stop hook continues, with or without an observed `working` in between | `idle`, maybe `working`, then `idle` | It returns at the first `idle`. Without an observed `working`, the second `Stop` is N2. |
| N5 | A lost or filtered end hook, with the start received; an interrupt with no end hook; a dialog whose hook is missing or filtered | `working` stays. The dialog makes no `waiting` entry. | It times out on `idle`, although the agent sits at its input. It times out on `waiting`, although a dialog is open. |
| N6 | A late or duplicated prompt, tool or dialog hook; a prompt vetoed after its hook; a plan dialog announced at the plan tool's start (4001–4005, MCR-318) that does not open | `working` or `waiting` entries after the action is over. A late hook can clear a real dialog. | That the target works or waits when it does not, or that a dialog is over while it is still open |
| N7 | Harness writers. `pump` and `nudge` write `working` before their delivery (5742, 5826), and the delivery may not be taken (a swallowed Enter, a lost submission or sign). An argv task launch inserts `working` with `created` (5308–5320). A busy Claude Code or Qwen Code `SessionStart` writes `working` with `start`; Codex's own `SessionStart` only binds (3792–3800). `requeue` (2030) or a notice that could not be typed (5857) sets `idle`. A hard delivery error leaves `working`. | `working` or `idle` with source `harness`, `created` or `start`. None of these qualifies. | It times out on `idle`. MCR-292's stall mark, when it is raised, is the signal. |
| N8 | A start-up `idle`: `SessionStart` before the agent reads keys (MCR-303); main's `pump` may type at once | `idle`, `start`, which qualifies (18330 agrees): a fresh Claude Code or Qwen Code session satisfies "idle now" | That the agent can take input, or that a task completed. `peer_wait` types nothing. |
| N9 | A `Stop` while a peer still owes a reply: the task stays `working` (4046–4050). Main's state is right. | `idle`, `turn_end` | That the work is finished |
| N10 | A dialog answered with no later hook; a subagent that sends nothing more; a Qwen child dialog that outlives the turn, or one swept away by a later foreground start | `waiting` stays current, or ends without any sign from the agent | "Waiting now" while nobody is asked, or the end of a dialog |
| N11 | Dialogs known only from the screen (`look`, `stalled`): false positives and missed guesses; the harness's own attention marks (5729, 5801) | Source `guess` or `harness`, which never qualifies. An attention mark alone is no `waiting` state. | `until: waiting` times out |
| N12 | A dialog of another thread (Codex `PermissionRequest` from any thread, 3822), of a foreign conversation (3922–3930), or of a subagent; the runner's approval notification, recognised by its text (7098) | `waiting`, `dialog` or `child`, which qualifies | That the session's own agent is blocked. A wait says neither which conversation nor who is asked. |
| N13 | A turn that ends during a subagent's dialog and is revealed when the dialog ends; a restore of `child_was` with no hidden writer; a screen-only return | The reveal is an entry that qualifies as its hidden source (§2). The child-only restore (`restored`) and the screen return (`screen`) are entries that never qualify. | Reveal: that the turn ended after its pin, although it may have ended before it, under the dialog. The other two: not "idle", although main shows `idle` again. |
| N14 | A hook before registration (`create` inserts after the spawn); Codex thread evidence missing or provisional, so the first wrong thread is taken or the right one ignored (3742, 3892–3920); a foreign conversation; mixed or no-hook launches; an untracked live row | Entries from the wrong thread, or none. An untracked row is refused. | Any of N1 to N12 |
| N15 | The service was down; a crash after a failed write; a crash while numbers are pending after a write main skipped (D5) | No entries for hooks it never got. Unwritten decisions and pending entries are lost; main loses the decisions too. | It misses a short state of that window, and the state after the restart can be stale. |
| N16 | An outage without a crash (failed writes, then a successful one); the target removed during a wait | Only while the epoch and the target's lifetime continue, and only for entries a successful write published (before the removal, if any): the latest qualifying entry per state since the pin. Two latches order those two latest entries; they never give the full sequence. After a failed write, publication waits for main's next write, however long that takes (D5). | How many entries there were, and their order; any entry not published before the removal |
| N17 | **The unobservable gap:** a run that gave no numbers (D4) or a frozen run, after which the next open finds an unchanged, valid continuing pair (no disabled write reached disk, or main skipped it) | The old epoch continues at the next open | A pin from before resumes with no `discontinuity`, although that run's entries were never numbered |
| N18 | An epoch change (migration, damage, exhaustion) | Every row is `carried` (an exited row stays `exit`); latches are 0. A row qualifies again only when a writer changes its saved evidence (§2). | That an `idle` session is not "idle now" until a real change. Pins: `discontinuity`. |
| N19 | An undetectable rollback: of the mark, or of a pair whose history is plausible (§3 catches contradictions it can observe); a state file put back by hand; forged hooks (D5a); power loss without fsync | Older or forged values in the same epoch | Values lower than shown before, or untrue ones; a resumed pin can miss an entry |
| N20 | **A downgrade to v0.1.1:** it reads a layout-4 file, defaults the whole store on any error, and rewrites without keeping the old file aside | Waits, relations and history can be lost, not just numbers. Back on layout 4: a new epoch. | A lossless downgrade to v0.1.1 is not supported. Copy the state folder first. |
| N21 | A target forgotten, pruned or recreated under the same id, seen by a continuation with a pin of the removed lifetime (a reconnect included) rather than by a wait admitted before the removal | `target_gone` (§4). An admitted wait gets its retained observation instead (§4). An authorized fresh call without a pin follows the fresh-call table: `unknown_target` while no row has the id, or admission on the recreated row. | Whether it exited first is not known. A fresh call: that a recreated row is the one it meant. |

##### 2. Fields and entries

**Per session**, stored as `Tracked.numbers`; it is present exactly when numbering is enabled (§3). **It is storage only.** `numbers` goes into `saved`'s image (3310) and nowhere else: it is not in a row's `harness` field (`json!(tracked)`, 4668), so not in the `sessions` control op (7421), a tool result, a notice or a log. Outbound, numbers come only from the projection, as `seq` (below).

| Field | Meaning |
|---|---|
| `born` | The number of this record's lifetime: its creation entry, or its renumbering at an epoch change. Neither qualifies. A pin carries it. |
| `entered`, `source`, `via` | The latest **entry** of the session: its number, its source (table below), and `via`: `reveal` or absent |
| `idle`, `waiting` | **Latches**: the `entered` number of the latest qualifying entry into that state. 0 means none in this epoch. A downgrade leaves the latch where it is. |
| `mark` | The source of the permission mark in force (`dialog`, `guess`, `harness`), or absent. It is set in the update whose writer replaced main's saved mark, and goes when main's mark goes. |
| `hidden` | `{state, source}`: a foreground or harness decision that `trim` hid under a child dialog, or absent. A newly hidden decision replaces it; it is discarded when `child_was` is consumed (restored or cleared). |

**Store**: `numbers: {epoch, seq}`, with `epoch` either 16 lower-case hex digits or `null`, and `seq` the highest number given (0..`MAX_SEQ` = 2^53−1).

**Evidence** of a session is the part of main's record that decides its state, **as `saved` writes it** (redacted): `state`, the whole `attention` object (kind, text, `since` and its flags), `child_asks`, `child_was` and `turn_ended`. **An entry happens only in an update that changed a session's evidence.** It is computed after `trim` and before `write`, under the update's guard. Evidence that is byte for byte the same keeps the entry, its qualification and its `mark` as they were: a repeated child `Notification` that leaves the mark in place makes no entry. A replaced permission mark with a new `since` or text is changed evidence, resolved in the update that replaced it. In the update, each guarded writer that actually ran, past its guards, tags its session with a source. The tag lasts for that update only. Writes to an ended row do nothing, as on main. After `trim`, the session's (state, source) is resolved:

| Effective state after `trim` | Source |
|---|---|
| `waiting` | The first that applies. (1) `child`, if a subagent's dialog **newly admitted** an ask in this update: it inserted an id that was not in `child_asks` when the update began (3862). (2) Else, if this update replaced the saved mark, that writer's source (`dialog`, `guess`, `harness`), which also becomes `mark`. (3) Else, if this update removed the last id from `child_asks` (3875) and the session stays `waiting`: the provenance of the mark that survives, which is `mark` (`dialog`, `guess`, `harness`), or `carried` when `mark` is absent (after an epoch change, or when no mark survives). The `waiting` latch keeps the number of the child entry: a downgrade leaves it where it is. (4) Else, if the state was already `waiting` when the update began, the current source stays. (5) Otherwise: `carried`. **Trim reasserting an inherited ask decides nothing.** When `keep_child_marks` sets `waiting` again (1970–1973), and puts back its child mark (1979), because ids that were there before the update still ask, as after a foreground `Stop` (4046), rule (4) applies: no source changes, and the foreground decision becomes `hidden`. On a healthy row whose source is `child`, that makes no entry. After an epoch change, a `carried` row is not upgraded. |
| restored from `child_was` in this update | `hidden.source` with `via: reveal` if `hidden.state` equals the restored state; otherwise `restored` |
| restored by `apply_look` Answered (3541: `was`, or `working` when `was` is empty or `waiting`) | `screen` |
| any other | the tag of this update's last writer, if it decided this state. With no such tag: when the state changed, `carried` (`exit` for `exited`), which never qualifies; when it did not, the current source stays (review 18645, 4) |

A new entry takes one number when the state changes, or when, in the same state, it goes from not qualifying to qualifying (an **upgrade**) or back (a **downgrade**). A latch takes the entry's number only when the entry qualifies. If `trim` hides a state that a tagged foreground or harness writer decided in this update, that decision becomes `hidden`. This holds also when a Qwen Code prompt leaves the children in place and replaces `child_was` with `working` (3952–3962). It is revealed only when `keep_child_marks` restores `child_was`. If several entries in one update need numbers, all get one or none do (§3, D4). Main's `since` is unchanged.

| Source | Guarded writer that ran (line) | Qualifies for |
|---|---|---|
| `created` | `create`, the record inserted after the spawn, `working` for an argv task launch (5308–5320) | — |
| `start` | Claude Code and Qwen Code `SessionStart` from `starting`, `unknown` or `waiting`: `idle`, or `working` when a task is open (3973–3976). Codex's own `SessionStart` (3792–3800) writes no state. | `idle` |
| `agent` | own `UserPromptSubmit` or `PostToolUse` past the thread and foreign filters (3990) | — |
| `turn_end` | `Stop` or Codex `agent-turn-complete` past those filters (4046) | `idle` |
| `dialog` (mark) | `Notification` permission or elicitation, own or foreign (4009–4024); the plan tool's start (4001–4005, MCR-318); Codex `PermissionRequest` from any thread (3822); the runner's approval notification (7098) | `waiting` |
| `child` | a subagent's dialog that newly admits an ask (3862). `keep_child_marks` reasserting an inherited ask (1970–1973, 1979) is no writer and decides nothing. | `waiting` |
| `guess` (mark) | `apply_look` Asking (3526); `stalled` (7162) | — |
| `harness` | `pump` and `nudge` writing `working` before their delivery (5742, 5826); `requeue` (2030); a notice that could not be typed (5857). As a mark: 5729, 5801. | — |
| `screen`, `restored` | the returns above | — |
| `via: reveal` | as its `hidden.source` | as that source |
| `exit` | `Store::end` (1805) | — |
| `carried` | an epoch change (§3) | — |

Valid (state, source) pairs: `exited` takes only `exit`. `waiting` takes `child`, `dialog`, `guess`, `harness` and `carried`. `idle` takes `start`, `turn_end`, `harness`, `screen`, `restored` and `carried`. `working`, `starting` and `unknown` take `created`, `start`, `agent`, `harness`, `screen`, `restored` and `carried`. **Any other state string**, kept verbatim as main keeps it (the empty state of a legacy record that has a name but no state: 1234–1240, 3216–3224), takes any source but `exit` and never qualifies. **Hidden and reveal pairs** come only from a reachable hidden decision: a state other than `waiting` that a tagged writer decides while a child set stands, and that `trim` then hides. There are six: `idle` with `start`, `turn_end` or `harness`, and `working` with `start`, `agent` or `harness` (a `SessionStart` that is not a startup keeps the child set, 3967–3969). A valid `hidden` holds one of these six, and `via: reveal` comes only with one of them. `created` is never hidden, because it writes only a new record, whose child set is empty (5313, 6973). `carried`, `restored` and `screen` are no writer's decision, and `trim` never hides `exited` (1966). None of these is ever revealed, and `starting`, `unknown` and any other state string take no reveal.

**Qualifies(state, source)** follows the table. **Current S** holds when `state == S` and the entry qualifies; this is equivalent to `latch_S == entered`. **Entered S since a pin with number p** holds when `latch_S > p`. A latch proves at least one qualifying entry since the pin; it does not give each entry or their order.

**Public view.** Each row carries the object `seq` = `{available, why, epoch, born, enteredSeq, state, source, via, qualifies, idleSeq, waitingSeq}`. It is built only from the **projection**: the numbers part of the image last written successfully, never from the live `Tracked`. `sessions()` captures each row's state and its `seq` under the one guard in which it builds the row (4640–4668). It carries the pair through the `sessions` op, `session_status`, `overview` and `whoami`. The `whoami` builder reads the profile ref under the lock and calls `profiles::pinned` outside it, on the path this change touches. **D5 decides availability before any state comparison.**

| Row | `seq` |
|---|---|
| Tracked; the store is published (D5); the projection holds this lifetime (id, `born`); the shown state is the published state | `available: true` |
| The store is not published: a write failed, or numbers wait for main's next write (D5). This holds even when the live and published state strings are the same, as in a same-state upgrade. | The last published values of this lifetime, `available: false`, `why: "last published"` |
| Published, but the runner's exit is reconciled for display only (4654) | As above. Main's live display stays. |
| The projection has no row for this lifetime: created, or recreated under the same id, since the last successful write | `available: false`, `why: "unpublished"`, numbers `null` |
| A run without numbers (D4) | `available: false`, `why: "no numbers"`, numbers `null` |
| An untracked runner row (4645) | `available: false`, `why: "untracked"`, numbers `null` |

Exit is spelled `exited`, as on main (`ENDED`, 1723). **0** means none in this epoch and can be compared; **null** cannot be compared. **Left out:** any prompt, completion or guessed-waiting number. `list_peers` is unchanged.

##### 3. Durability

* **D1 One owner.** `serve` creates the private folder and then takes `harness.lock` (`File::try_lock`, held for the life of the process). It does this before it looks at the socket (8489) or opens the store. It retries for 2 s, and otherwise refuses to serve: a contender never runs, with or without numbers. There is no takeover. The existing socket checks stay, for older builds.
* **D2 The mark is written at open only**, before the store mutex exists. It is `harness-numbers.json`, holding exactly `{"epoch": <16 lower-case hex>, "reserved": <integer 1..MAX_SEQ>}` with mode 0600, written to a temporary file and renamed into place. A number is given only at or below the `reserved` installed in this run. Randomness is drawn here only, and a draw equal to the file's epoch or the mark's is drawn again. Epochs rely on fresh 64-bit randomness. The state write stays the only file-system call under the store mutex.
* **D3 Open, from the durable pair.** The block is 2^32. A writer only installs positive multiples of it.

| State file | Mark | Outcome |
|---|---|---|
| Layout 4, read with no loss, epoch E, `seq` S | Parsed, epoch E, `reserved` R a positive multiple of the block, R ≥ S, and R + block ≤ `MAX_SEQ` | Continue E. Install (E, R + block) before any number. Numbers start above the floor R, never from S: S can lag R when numbers were pending (D5). Once the mark is installed, the file's image is the projection. |
| as above | that install fails | No numbers this run (D4) |
| Missing; layout not 4; any loss (MCR-99 list, the reader's checks below); epoch `null` | anything | New epoch |
| Layout 4, epoch E | Missing; unparsable (kept aside as `harness-numbers.unread-<stamp>.json`); another epoch; R not a positive multiple of the block; R < S; R + block > `MAX_SEQ` | New epoch |
| anything | Cannot be opened (rights, I/O), or unparsable and cannot be kept aside | No numbers this run; the mark is left in place |
| `frozen` run | — | No numbers; nothing is written (N17) |

  **New epoch.** Draw En and install (En, block). If either step fails, the run has no numbers. Each row, whatever its state string, is renumbered in id order: `born = entered`, `source: carried`, or `exit` for an exited row. Latches are 0, and `mark` and `hidden` are absent. Nothing is exposed until a successful state write that main makes carries En (D5): a parsed older file never supplies a baseline that can be pinned. An empty store therefore writes nothing at open, as on main.
* **D4 A run without numbers.** This covers a failed randomness draw or mark install, the conditions above, and the first allocation that cannot be served (past `reserved`; also part-way through one update's entries). From then on the projection is empty (`available: false`), and every state write main makes carries the **disabled form** `numbers: {epoch: null, seq: 0}` with no session `numbers`. Decisions go on as on main. The next open evaluates the actual durable pair by D3's table. A disabled write on disk means a new epoch, and so does a pair that already mismatched. A failed disabled write never turns a mismatch into a continuing pair. Only an unchanged, valid continuing pair continues the old epoch (N17).
* **D5 Published means written.** *Amended in revision 3:* as signed in revision 2, D5 required a write on a no-op update after a failed write, which D6 and the agreement 18295 forbid (18330-6). The skip rule below replaces that sentence. The rest of D5 stands.
  * **Order in `update`** (4395–4410), as on main: under the one store guard, `f`, `trim`, the numbering pass and `write`. On success, the written image becomes the projection and the store is **published**, still under the guard. Then the guard is dropped, `wake_waiters` runs, and only then does `Perf` count. That is MCR-330's order, wake before count, unchanged. A waiter therefore never sees a number that is not on disk. `update` stays synchronous.
  * **`write`** reports success only when the temporary file was written and renamed. Main ignores a failed rename (4386). On failure, the projection stays, the store is not published, and the latches go on counting in memory. What `Perf` counts is MCR-330's and unchanged.
  * **The skip** (MCR-335, at the integration base) compares main's part of the image with the main part of the last *successful* write, under the lock. Main's part is the redacted serialised image without `numbers`. `Perf`'s last *serialised* bytes (`Perf::saved`) are not that baseline: a failed write updates them too. **`numbers` never forces a write.** If the whole image equals the last successful one, the skip counts as written and the store is published. If only `numbers` differs, as in a recovery after a failed write, the numbers stay pending and the store stays unpublished until main's next write carries them. Nothing else publishes them. Recovery can therefore wait indefinitely, and a crash meanwhile loses the pending entries (N15). The new epoch (D3) and the disabled form (D4) are published by the same rule. Until MCR-335 lands, every update writes, as on `8dcf009`.
* **D6 No extra writes.** An entry happens only when main's own saved evidence changed. From a healthy baseline, where main's last write succeeded, changed evidence changes main's part of the image, so main writes anyway. After a failed write it need not: the evidence can change back to the last successful image (a reversal, 18579-6). MCR-335 then skips the rename, and the entry stays pending, with the store unpublished (D5). Pending numbers wait for main's next write (D5). A healthy reopen writes only the mark. A migration or a notice is written with main's first write.

| Cut | Durable pair afterwards | Next open |
|---|---|---|
| Before the mark is installed (continuing) | Old file, old mark | Continue E from R: no number was given |
| Mark (E, R + block) installed, no state write yet | File E, mark R + block | Continue from R + block |
| A state write failed, or numbers were pending after a skipped write; then a crash | The last written file, a covering mark | Continue. The unwritten entries are lost (N15). |
| New mark En installed, its first state write not done | Old file, mark En | The pair mismatches: a new epoch. En was never exposed. |
| No numbers, and the disabled write succeeded | File `null` | New epoch |
| No numbers, and the disabled write failed or was skipped, or the owner died first | The pair as it was | D3 on that pair: continue only an unchanged, valid continuing pair, with an unobservable gap (N17); otherwise a new epoch |

**`read_store` (MCR-99).** Every session's `numbers` value is removed and checked *before* `readable_entries::<Tracked>`, so a bad numbers leaf never costs its session. Any failure goes on the loss list, which means a byte-preserving copy aside before the first write (or `frozen`) and a new epoch. The checks catch every contradiction the file shows. A plausible, matching rollback is N19.

* **Enabled form:** store `numbers` with a hex `epoch` and an integer `seq`.
* **One lifetime:** `born ≥ 1` and `born ≤ entered ≤ seq`. Each latch is 0, or `born < latch ≤ entered`: the birth never qualifies. The two latches are distinct unless both are 0. `latch_S == entered` ⇔ current S. `entered == born` only with both latches 0. The pair (state, source) is valid (§2), `via` comes only with one of the six reveal pairs of §2, and `hidden` holds one of the six hidden pairs.
* **Witnesses across sessions:** every non-zero `born`, `entered`, `idle` and `waiting` is an allocation witness. Each belongs to one row only; within a row, the only equal witnesses are the aliases above. A witness claimed by two rows fails. Example: A is born at 1, pinned at 2 and working at 4, and B is born at 3. A damaged idle latch of 3 on A fails, because 3 is B's.
* **`mark` and `hidden`:** `mark` is present only with a permission attention whose flags fit its source (`guess` with `attention.guess`, `dialog` or `harness` without it); `hidden` only with a non-empty `child_was`.
* **Disabled form:** epoch `null`, `seq` 0, and no session `numbers`.

A file that cannot be opened stays where it is (`frozen`); one that cannot be parsed is moved aside (main's rule, unchanged).

**Layout.** `STORE_SCHEMA` becomes 4: the next free number after main's 3 (MCR-318, `8dcf009`). On 6 Dec no branch, local or on origin, writes 4. If another change takes 4 first, this takes the next free number. Readers of layout 1 (0.2.x), 2 (main before MCR-318) and 3 (main since MCR-318, and the private `fdc56c0`) call 4 "later": they copy the file aside or freeze, and they rewrite only fields they know. Their `seq` and `stateChangeSeq` never meet `numbers`.

Migrating forward to layout 4:

* Every layout other than 4 is a new epoch.
* A layout-3 file is always copied aside, byte for byte, before the first write. Layout 3 is main's, and also `fdc56c0`'s, whose fields this build drops: `turnSeq`, `turnAt`, `turnId`, `turnConversation`, `lastTurn`, `threadVerified`, `stateChangeSeq`, `completionSeq`, `promptSeq`, and its store `seq`. Its `seqEpoch` was `#[serde(skip)]`: never in its file. `harness-seq.json` and `harness-seq.lock` are never read or written.
* Every field of main carries unchanged: MCR-318's plan fields, launch provenance (`launched`, `launchConversation`), and a state string main keeps verbatim (§2).
* A copy aside never replaces an earlier one (main's stamped names, `keep_aside`, 3291–3293). A downgrade and a later re-upgrade each keep their own copy.
* Getting history back from a copy aside is the owner's step, separate from this automatic migration.

The runner `PROTOCOL` is unchanged. No `update` runs under a held store guard; `wait_for`'s checks only read.

##### 4. Consumer: MCR-294

A **pin** is (id, `born`, epoch, number n), taken from a `seq` the caller received: a result, or an earlier `session_status` or `overview` read. A call cut off by a closed bridge can be resumed only with a pin the caller already received. A **fresh call** supplies no pin. A **continuation** is a new call that supplies one. An **admitted wait** is a call, of either kind, that has passed admission and is still waiting.

**Envelope.** Every result is `{outcome, why, seq, pin}`, and `why` stands in the envelope, never inside a `null`. `seq` and `pin` are given only about an authorized, tracked target whose publication is available. Every other result carries both as `null`, with **one exception, `unavailable`**. Its one shape, at a fresh call and at the deadline (step 11): `seq` is the row's public `seq` object of §2 (`available: false`, its `why`, and the last published values of this lifetime, or `null` numbers when it has none), `pin` is `null`, and the envelope's `why` repeats the row's `why`. `bad_request`, `bad_pin`, `unauthorized` and `unknown_target` disclose nothing about the target: no state, no epoch, no number. `untracked`, `target_gone` and every result taken from a retained observation carry both as `null`.

| Fresh call, in order | Result |
|---|---|
| The id or `until` is malformed | `bad_request` |
| The caller may not watch the target (MCR-294's scope) | `unauthorized` |
| No row with that id | `unknown_target` |
| An untracked runner row | `untracked` |
| The target has exited, for every `until` | `ended` (refused) |
| `available` is false | `unavailable` |
| Admitted | The pin is the published (id, `born`, epoch, `enteredSeq`); the waiting follows the continuation rules from step 2 |

| Continuation (pin p with number n), at the call and after each publication, in order | Result |
|---|---|
| 1. p is malformed, or its id is not the requested id. Nothing is compared with the target's data. | `bad_pin` |
| 2. The caller may not watch the target. An admitted wait is checked again only on an actual revocation: the caller's scope over a target that still exists changes. The target's removal is no revocation. | `unauthorized` |
| 3. An admitted wait whose target lifetime was removed | Its retained observation (below) |
| 4. `available` is false | Keep waiting; never compare stale fields |
| 5. The epoch differs from p's (before any number is compared) | `discontinuity` |
| 6. No row with p's id, or that id now has another `born` | `target_gone` (forgotten, pruned or recreated: N21) |
| 7. n is outside `born ≤ n ≤ enteredSeq` of that row | `bad_pin` |
| 8. `latch_S > n` (S = `until`; for `exited`: the state is `exited` with `enteredSeq > n`) | `satisfied`, `entered` |
| 9. Current S | `satisfied`, `current` |
| 10. The state is `exited` | `exited` |
| 11. At the deadline, one final check under the lock: the rows above if `available`, else `unavailable`; otherwise | `timeout` |

**Retained observation.** A row can be removed: `forget` (4526), `keep_listed` pruning (1843–1849), the restart's `forget` (4854), or a replacement under the same id. For each wait admitted on that lifetime (epoch, id, `born`) and still waiting, the service then keeps an immutable observation in memory: that lifetime's *published* latches, `enteredSeq` and whether it published `exited`, taken from the projection. It is kept until those waits end, and it is never served to any other call. A continuation with a pin of the removed lifetime (a reconnect included) is no admitted wait and gets `target_gone` (step 6, N21). An authorized fresh call without a pin follows the fresh-call table: `unknown_target` while no row has the id, or admission on a row recreated under it. An admitted wait with an observation applies steps 8 and 10 to it, in order: `satisfied`, `entered` when step 8's test holds on the observation (its latch for S is above n; for `until: exited`, it published `exited` with an `enteredSeq` above n); else `exited` when the exit was published; else `target_gone`. So the outcome is the same whether the waiter wakes before the row is removed or after it. The observation is never taken as the current row, and a row recreated under the same id never supersedes it. An exit not yet written when the row was removed is never reported: published means written.

**It may conclude** two things. Since its pin, the service decided at least one qualifying entry into S, in the order the service observed. Or the last written state is a qualifying S. **It must never conclude:**

* that the agent can take input now, that a turn or a task ended, or which turn ran;
* anything from another epoch, id or lifetime;
* that a number is a time or a count;
* that an entry that does not qualify came from the agent;
* that a target reported `target_gone` did not exit.

MCR-294 may refuse adapters that never give a qualifying entry by asking `adapter(profile)`.

##### 5. Invariants and tests

| # | Invariant | Test that can fail |
|---|---|---|
| I1 | No decision differs from main | The existing behavioural assertions stay unedited. A baseline driver with fixed inputs, fixed time and normalised generated ids compares, after each step: return values, the fake runner's typed bytes, attention, tasks, queue, notices and the store without `numbers`. It runs against `8dcf009` and against the integration base. |
| I2 | One number per entry, none otherwise; numbers strictly rise within an epoch; none is given twice across reopens | An allocation journal checked against an **independent expected-entry table** (state, source, number) per step: changes, upgrades, downgrades, a write hidden and then revealed, a writer suppressed within an update, repeated same-state evidence, and metadata-only writes. 18330-2 on a carried `waiting` row: a foreground `Notification` that replaces the mark with a new `since` upgrades in that update; a repeated child `Notification` that leaves the mark makes no entry. After an epoch change, a hidden foreground `Stop` under an inherited child set makes no `waiting` upgrade. 18579-2, the inherited ask: a foreground `Stop` under an inherited child set on a healthy row whose source is `child` makes no entry and sets `hidden` to (`idle`, `turn_end`); the last child's later end reveals it as `idle`, `turn_end` with `via: reveal`. On a carried row the same `Stop` makes no upgrade, while a second subagent's newly admitted ask upgrades the row to `child`. 18579-2, guess → child → guess on healthy writes: `apply_look` Asking gives (`waiting`, `guess`) at e1, which does not qualify; a subagent's dialog gives (`waiting`, `child`) at e2, an upgrade with the `waiting` latch at e2; the last child's end, with the guess mark still standing, gives (`waiting`, `guess`) at e3, a downgrade with the latch still at e2. After e3 a fresh `until: waiting` call is admitted and does not return `current`; a pin at e1 returns `satisfied`, `entered`. |
| I3 | The table of §2 and the `latch == entered` ⇔ current equivalence | Asserted after every `update` in test builds. 18306-3 both ways; a hidden foreground `Stop`; one `trim` affecting several sessions; a write to an ended row; a row with an empty state and a later ordinary writer |
| I4 | Restores: a screen return never qualifies; a child-only restore never qualifies; a reveal qualifies only as its hidden source | 18306-4's trace; a child dialog over `idle` with no hidden writer; a Qwen Code own prompt that replaces `child_was` under children, then the restore |
| I5 | Admission, envelope and results of §4 | Fresh calls before, inside and after an outage; an outage wholly between two wake-ups; a qualifying transient, then a return to S that does not qualify; a future pin; a fresh call on an ended target. 18330-3 and 18579-3: pruning a `working` target with no exit (`target_gone`); exit published, then `forget` and the id recreated, run twice, with the waiter woken before the removal and with it woken only after the recreation: `until: exited` gives `satisfied`, `entered` both times, and `until: idle` with no idle latch above n gives `exited` both times; a removal before a failed exit write was ever published (no `exited`); a continuation with the old pin after removal, a reconnect included (`target_gone`); an authorized fresh call without a pin after the removal (`unknown_target`) and after the recreation (admitted on the new row). 18330-4: an authentic old pin numbered 100 against a new epoch whose `seq` is 2 (`discontinuity`); a pin for another id (`bad_pin`); a denied continuation (`unauthorized`, `seq` and `pin` `null`). The envelope for untracked, unavailable, malformed and absent targets. 18579-4: a fresh call on a row whose lifetime was published in epoch E (its 16 hex digits) as born 3, entered 7, `idle`/`turn_end`, idle latch 7 and waiting latch 5, after which a write failed, returns exactly `{"outcome": "unavailable", "why": "last published", "seq": {"available": false, "why": "last published", "epoch": E, "born": 3, "enteredSeq": 7, "state": "idle", "source": "turn_end", "via": null, "qualifies": true, "idleSeq": 7, "waitingSeq": 5}, "pin": null}`; a wait admitted on that row earlier, whose deadline falls during the outage, returns the same payload at step 11. |
| I6 | The view changes only after a successful write; latches survive an outage; rows pair state with `seq`; `numbers` never leaves the store | Injected write failure (the temporary path made a folder) with an update interleaved in each of `session_status`, `overview` and `whoami`. The complete `sessions` control response (7421) is checked as well: no `harness` field carries `numbers`, and a same-state upgrade or a recreated lifetime during the outage shows `available: false`. |
| I7 | The open rule and the crash cuts of §3 | Real files at each cut: mark and disabled-write failures combined, a failed second rename, recovery from a frozen run, admission in the same epoch after the owner died, a crash with numbers pending after a skipped write, a disabled write that failed over a pair that already mismatched (new epoch), a mark whose `reserved` is not a block multiple |
| I8 | One owner | Two child processes of the test binary run the ownership step and `open`, with a fake runner, an in-memory vault and a socket below `ipc::test_socket_dir`. The contender is seen to refuse and changes no file; it acquires once the owner is killed. |
| I9 | No file-system call under the store mutex but the state write; no `update` under a held guard; MCR-330's order | A test-build "store held" flag, asserted in the file helpers this change uses, at projection construction and before `update` takes the lock (a nested update is caught before it blocks). Projection under the guard is allowed; file-system work there is not. `Perf::step` records the publication before `notified`, and `notified` before the count. The claim reaches only what is instrumented. |
| I10 | `read_store` catches each damaged numbers part and keeps the session | One case per field and per cross-field rule: 18330-5's damaged latch claimed by another row, a latch at or below `born`, unreachable `hidden` and reveal pairs. 18579-5: a `working` row with born 1, entered 2, both latches 0, `source: carried` and `via: reveal` is refused (`carried` is never hidden), as are a `hidden` of `created` and a reveal into `starting`. A bad leaf keeps its session. |
| I11 | Every generated file reads back clean; old layouts migrate; old builds keep layout 4 aside | A second open of every file the tests write, including an old exited row, a row created without numbers and the recovery images the tests produce; deliberately damaged inputs are expected to take recovery. A legacy record with a name and no state: two consecutive opens and an ordinary writer. A layout-3 file of main and one of `fdc56c0` are both copied aside. A downgrade and a re-upgrade keep both copies. For v0.2.3, main `524e195` (layout 2), main `8dcf009` (layout 3) and `fdc56c0`: their own `open` and `update` on a layout-4 fixture with waits, relations and tasks, run by `cargo test` in a scratch checkout, then reopened in 4, checking history and the copy aside. A commit that no longer compiles is named in the hand-in. v0.1.1 is covered by N20. |
| I12 | No extra writes | Over the I1 traces, successful state-file renames and waiter results equal those at the integration base (with MCR-335), with and without injected write failures. This includes 18330-6's recovery: the numbers stay pending, and no rename is added. |

Existing tests that must pass unedited include `hooks_drive_state_attention_and_tasks`, `messages_wait_unread_and_an_open_question_keeps_the_task_open`, `qwen_hooks_drive_the_session_as_claude_codes_do`, `a_qwen_session_gets_the_stall_mark_through_mains_path`, the `a_subagents_…` and `a_qwen_subagents_…` dialog tests, `the_runners_exit_event_ends_the_session_in_the_store`, `an_exit_the_service_did_not_hear_of_is_learnt_from_the_runners_list`, MCR-330's wake-order tests (`a_waiter_wakes_while_the_counting_is_blocked` among them), and the state-file tests from `a_missing_state_file_starts_clean_and_says_nothing` (no file after opening an empty folder) to `a_state_file_that_cannot_be_opened_stays_in_place_and_the_run_writes_nothing`.

##### 6. The implementation round

* **Contains:** D1 to D6; the `numbers` parts, storage only, and their checks; the writer tags and the numbering pass after `trim`; the projection and its published flag; the retained observations; `seq` in the views; tests I1 to I12; this section updated to what was built. It is cut on the integration base.
* **Not in this round:** `peer_wait` itself.
* **May port from `fdc56c0`:** the integer bound and checked increment, and the atomic-rename and OS-lock primitives. Mark parsing, private permissions and backup failures are adapted to the new format (`fdc56c0` accepts wider epochs).
* **Not ported:** `Tracked::enter`, which allocates before `trim`; `take_count`; takeover; the reservation in `update`; the sleeps; the clock floor; the fallback epoch; everything on turns.
* **Left to other issues:** MCR-294, including its scope, rate limit, no-input test and the owner's live check; provable completion, readiness and attribution (to be filed, 18286); the criteria of MCR-303 item 2 and MCR-304 done-when 1; fsync.


##### 7. As built

* **Code.** `harness_seq.rs` is `harness::seq`, a child module, so it reaches the store's private parts. It holds the types (`Numbers`, `StoreNumbers`, `Tags`, `Run`, `Projection`), the numbering pass (`Store::before`, then `Store::number` after `trim`, with `plan` per row), the `read_store` checks (`take`), D1 to D3 (`own`, `read_mark`, `install_mark`, `open`), the view (`Store::seq_view`) and the §4 evaluator (`Harness::seq_wait`, `seq_fresh`, `seq_check`, `seq_deadline`). That evaluator has no tool this round: only tests call it. `seq_wait` calls its `authorized` and `listed` callbacks under the store guard (in `wait_for` and at the deadline): the caller MCR-294 adds must pass ones that take no other lock and make no blocking call (the runner, a file) under the guard. `harness.rs` changes in a few places only:
  * the tags its writers set (below);
  * `read_store`, which takes `numbers` out before `Tracked` is parsed;
  * `Harness::open`, which copies a layout-3 file aside before the first write and then calls `seq::open`;
  * `write`;
  * `update`;
  * the `seq` field of `sessions`, `session_status`, `overview` and `whoami`;
  * `serve`, whose first steps are `start`: `ipc::private_dir`, then `harness.lock` (D1), the socket and `Harness::open`. I8 runs `start` itself in two child processes, so a `serve` that stops taking the lock fails it (review 18637).
* **Serialisation.** `Tracked.numbers` and `Store.numbers` are written only inside `seq::image` (a thread-local flag). `saved(store)` stays main's part: the skip in `write` compares only main's part, so `numbers` never forces a write (D5, D6). When main's part changes, the image with the numbers is written. On success, `written` keeps main's part, `on_disk` is set and the projection is taken, all still under the guard. Then the guard drops, `wake_waiters` runs, and `Perf` counts last (MCR-330's order). On a skip, `on_disk` holds only when the numbers equal the projection (`as_projected`): pending entries wait for main's next write. `Perf` compares main's part. `lastBytes` reports the length of the last image serialised with the numbers (`Perf::saved`'s `image_len`), so it still equals the file's size after a write. Main's part and that length share one mutex in `Perf`: no two Perf locks nest, and `stats` takes each lock in its own statement. An earlier build took `last_saved` then the length in `saved` (under the store guard) and the reverse in `stats`, a deadlock (review 18637, P1; `saved_and_stats_never_wait_on_each_other`).
* **Writer tags.** `set_state_as` tags a row that has not ended, then calls `set_state`. The tags are:

  | Writer | Tag |
  |---|---|
  | `end` | `exit` |
  | `SessionStart` | `start` |
  | `UserPromptSubmit`, `PostToolUse` | `agent` |
  | `Stop` | `turn_end` |
  | permission `Notification`, the plan's `PreToolUse`, Codex `PermissionRequest`, the runner's approval | mark `dialog`, state `dialog` |
  | `apply_look` Asking, `stalled` | mark `guess`, state `guess` |
  | `apply_look` Answered | `screen` |
  | `pump` and `nudge` writing `working`, a notice that could not be typed (`idle`), `requeue` (`idle`) | `harness` |
  | the marks of `pump` and `nudge` | mark `harness` only |
  | `keep_child_marks` | hide, restore and consume tags |

  A subagent's dialog stays untagged: §2's child rule decides it. A changed state with no tag that decided it, or a pair §2 does not allow (a new row in a state that cannot pair with `created`), resolves to `carried`, or `exit` for an exited row (`neutral` in `plan`). That can only under-report (lead, 7 Dec). An untagged change of evidence in the same state keeps the current source, as §2 says. An earlier build kept the current source on a changed state too, so an untagged `working` → `idle` after `start` made a qualifying `idle` entry that no writer decided; no production writer reached it (review 18645, 4; `a_changed_state_that_no_writer_decided_never_qualifies`).
* **STORE_SCHEMA 4.** A layout-3 file is copied aside (`harness-state.unread-<stamp>.json`) before the first write. The log line holds the path only. If the copy fails, the run is frozen with a notice. A missing store `numbers` is read as the disabled form, not as a loss. The one edit to an existing test is the schema literal in `a_subagents_open_dialog_outlives_a_restart_of_the_service` (3 to 4).
* **Tests.** They are in `harness_seq.rs`: I2 to I12, the two cases of 18627, the cases of review 18645 (I10's cross-row claim, D3's loss and R < S, the frozen layout-3 copy, D4 exhaustion, the display-only exit, the untagged state change), and the fixture `harness_seq.layout4.json`. The checks of §2 and §3 (`check_numbers`) and the held-guard flag run in every `update` of a test build. I1 is a baseline driver (`harness_baseline.rs`) whose trace is compared with `harness_baseline.golden.json`, written by the same driver at the integration base `4c94f8e`. The test hooks are 2 ms apart, so a hook that only stamps a time always changes the evidence. Without the gap, both the count of writes and the entries depend on the clock: two turn ends stamped in the same millisecond around a harness `idle` leave `turn_ended` byte for byte the same, and the second `Stop` makes no qualifying `idle` entry (N2; review 18645, 7, 40 to 66 of 200 fast loops). I2's expected entries rely on the gap. Two turn-end hooks within one millisecond are not expected in production, so the code is unchanged.
* **Not run.** The I11 cross-build opens of `8dcf009`, `524e195` and `fdc56c0` (the lead reduced the set): `4c94f8e` and v0.2.3 opened the fixture in scratch checkouts.

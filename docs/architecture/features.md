# Features and updates

#### Feature channels (features.rs)

Feature channels (owner's decisions of 10 Dec 2026). `docs/FEATURES.md` gives each feature's stage and channel.

**The model.** `features.rs` lists every feature that is not stable (`FEATURES`: id, `Channel` Beta or Alpha, label, summary).
- A stable feature has no entry and is always on.
- The person's choice is kept in `features.json` in the config dir: `{"preset": "stable"|"beta"|"alpha", "on": {"<id>": bool}}`.
- The reader is lenient: a file that is not an object, a part it cannot read, or an unknown id counts as no choice.
- Reads go through `read_capped`: never through a link, the opened handle checked again, at most the cap read from it. `features.json` is capped at 64 KiB, the features' own state files at 64 MiB, since Slack keeps its history there.
- `features::set` merges into what is there in one write, so a later build's keys stay, and writes with `atomic_write`. One `set` runs at a time (a lock around the whole read-modify-write), and it answers the status read before the lock is let go. The page sends its writes one after another, so answers arrive in the order of the writes. A file that is there but cannot be read is never written over, and a write larger than the reader's cap is not made: `set` refuses and says so.
- `onlyIfUnset` applies a change only while the kept file has no preset, checked under the lock, and never over a switch the person set. The welcome card's writes use it, so a page that read an older status can never undo a newer choice.
- `pending: true` beside a preset: a new install whose card has not asked yet. Its preset holds, but `chosen` stays false.

**How a feature resolves** (`resolve`, pure):
1. A feature in use is on.
2. Otherwise the person's own switch wins.
3. Otherwise the preset decides (`channel <= preset`).
4. An install that never chose (`preset` absent) counts as Beta, with delivering leads on, which is what every install had before channels.
5. A readable `{"supervision": false}` in `previews.json` (MCR-251) still turns supervision off. Nothing writes that file.

"In use" (`used`, one feature at a time; `on` reads only the asked feature's state, so supervision never parses Slack's history) comes from each feature's own state:
- `memory-state.json` `on`, or a 0.2.0 file without the switch;
- `slack-state.json` `enabled`;
- `inference.json`, or the 0.3.x `local-model-server.json` (`inference::Settings::present`);
- the service's settings `codexHooks`, `programQuery` and `outsideSupervisors`, read only while the service runs (`settings_if_running` never starts it).

`set` refuses to switch off a feature that is in use: it is turned off in its own settings.

**Offers, not allows.** A flag decides what the app offers, never what the service allows.
- `harness_status` offers agent profiles only while `supervision` is on, and a profile with `deliversWithoutAsking` only while `delivering-lead` is on. The service still checks every profile id it gets.
- Features that change the service keep their native confirmations: memory, Slack, Codex hooks, program status and outside agents.
- Any program of the person can write `features.json`. That is acceptable because the file only shapes what is shown.

**Agents.** Agents are not flags: every installed agent is offered (agent-contract decision of 10 Dec 2026). `agent_channel` gives each agent's channel for its badge, and `harness_status` sends it as `agentChannels`. The adapter's envelope takes this over once MCR-405 has one.

**Commands.**
- `features_status` returns the preset, `chosen`, and each feature with `on`, `inUse` and `own`.
- `features_set {preset?, id?, on?, clear?}` returns the new status.
- Both run in the app process. The service never reads the file.

**The page.**
- `utils/features.ts`: `useFeature(id)` and `featureOn`. Before the first answer they count supervision and plan-first as on, and alpha features as off.
- `FeatureGate` shows a note with **Turn it on** in place of a surface whose feature is off, and nothing before the answer.
- `ChannelBadge` replaces the old raw "Preview" tags.
- Settings → **Features** (`FeaturesSettings.tsx`) has the preset, then each feature with its switch. **Follow the preset** clears the person's own switches.
- A change sends `FEATURES_CHANGED` and `HARNESS_PREFERENCES_CHANGED`, so Live asks the status again.

**The welcome card.** `welcomeStep` gets `chosen`, and shows `features` between `consent` and `start` for a new install only: progress `shown` and the file unchosen. It defaults to Stable.

A new install's Allow writes Stable as `pending` (`holdStableUntilAsked`) before the card moves on. The write is tried again while the card shows, should it have failed. A card left without an answer, for example when the first session is started from the list, keeps Stable.

An install that finished the card before channels existed is written down once, in one write, by `keepEarlierInstall`: preset Beta, with `delivering-lead` on, because the built-in Lead delivered before. It counts as earlier only when its progress was already `done` when the window opened, the file had no preset, and the window never marked it `newInstall`. `newInstall` is kept in the Live list's choices, beside `welcome`, as soon as the card shows while features are unchosen. A new install whose Stable could not be written keeps trying, also after the card.

The store drops a status read that started before a newer write answered (`writes`), and reads again when its window is focused, so a change made in another window reaches it. Every reader of the status, `useFeature` and the Features tab, starts that with `watchFeatures`, so a reader window opened straight to Settings → Features is kept fresh too.

**Gate points** are in `docs/FEATURES.md`. Running sessions keep their surfaces: a Supervisor that runs keeps its tile and Cockpit, **Detach from supervisor** stays, and a session's board shows whatever was published. Settings → Harnesses keeps an experimental row while its setting is on, as `harness_status` says, whatever the cached feature status. Slack's panes are gated wherever they are mounted (`SlackPane`), not only in Integrations: the pane keeps its frame, title and controls, and only its body becomes the off note. A pane that shows the note does not poll Slack, and neither does the Integrations tab's count of waiting posts. The Supervisor harness selector follows supervision, and the outside supervisor's setup command follows outside supervisors. While `previews.json` turns supervision off, its gate names the file and offers no switch.

#### Update history

The update history (owner's decision of 10 Dec 2026).

**In the app.**
- `CHANGELOG.md` is bundled into the app (`utils/changelog.ts`, a `?raw` import, about 36 KB).
- `parseChangelog` splits it on `## Agent MCR x.y.z (date)`. Any other level-2 heading, such as `## Unreleased`, ends a section and is not shown.
- `between(releases, from, to)` and `compareVersions` (numeric) select releases.
- `UpdateHistory.tsx` renders each release through the reader's `renderMarkdown`, with html off and URLs sanitised. `withoutMedia` then removes images and anything else that loads by itself: the renderer holds back only http(s) images for consent, and a scheme-relative one would load on Windows' http(s) app origin. A click on an http(s) link opens the browser, never this window.
- Settings → About → **Update history** shows every release, newest first, with this version marked.

**After an update.** `UpdateBar` keeps `mcr-last-version` in localStorage (`whatsNewSince`).
- An older stored version gives the row "Agent MCR is now X. What's new · Dismiss", which shows the releases after it.
- No stored version on an install whose welcome card is `done` means an update from 0.3.2 or earlier, which kept none: that version's own section is shown once.
- A new install stores its version and shows nothing.
- Dismiss stores the running version.

**Before an update.**
- `packaging/homebrew/update-tap.sh` copies the tag's `CHANGELOG.md` to `Notes/agent-mcr.md` in the tap, under the same never-back guard as the cask, and the release workflow commits it.
- After `brew update`, `update::check` (only when a newer version is out) asks `brew --repository <tap>` for the tap that `brew info` names. A tap must be a plain `user/repo`.
- `read_notes` opens `Notes` once as a folder, never through a link (`O_DIRECTORY | O_NOFOLLOW`), then the file inside that open folder (`openat`, `O_NOFOLLOW`). It needs a regular file of at most 512 KiB, read from the handle, in UTF-8. `UpdateCheck.notes` carries it. It runs on Unix only, as the check runs on macOS alone.
- The page shows `notesFor` (the releases after the running version, up to the latest) in the Live bar's offer and in About, and falls back to the GitHub release link when the tap has none.
- The app makes no request of its own: Homebrew fetched the tap (MCR-401's rule).

**The GitHub release body.** `packaging/release/changelog-section.sh <version>` prints that version's section and fails without one. The release workflow puts it under "What changed in x.y.z".

**Guard.** `changelog.test.ts` fails when the newest section is not `package.json`'s version. A change waits under `## Unreleased` until the release renames it.

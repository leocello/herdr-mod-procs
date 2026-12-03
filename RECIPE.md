# Processes

A project's everyday commands (dev servers, watchers, log tails, setup scripts) kept in a
`.herdr/procs.json` file and run from a **Processes** tab: the list of commands on the left,
grouped in folders, and one terminal pane per started command on the right. Each row
shows whether its command is running, starting, stopping or has exited, and starts, stops or
restarts it in place.

![Processes](preview.png)

## What you see

- **The Processes tab** of the current space, opened from the palette ("Processes"). The list
  pane on the left is 320px wide once a command runs (the first split takes the rest); before
  that it fills the tab.
- **Header** (padding 12px sides, 10px top, 8px bottom): a terminal icon (14px, `muted`), the
  title `Processes · <space name>` (13px, semibold, truncated) and a ✎ button on the right
  ("Edit procs.json").
- Under it, the config file's path with `~` for home (11px, `dim`, truncated).
- If the file has a mistake: a box (margin 8px, `raised` background, radius 6, 11.5px, `ansi1`
  text) with the first problem found, e.g. `Two processes are called "Docker / Up"`.
- **The list**, scrolling, 4px side padding, 1px between rows:
  - **Folder row** (indent 4px + 16px per level, 5px vertical padding, radius 7): a chevron
    (12px, `dim`, right when closed, down when open), a folder icon (13px, `ansi2` if any
    command inside runs, else `muted`), the folder name (12.8px semibold), a count (11px, `dim`:
    `3` commands, or `1/3` running), then "Start all" (▶, `muted`) when any is idle and
    "Stop all" (■) when any runs.
  - **Command row** (indent 8px + 16px per level, 6px vertical padding, 9px gap, radius 7,
    `selected` background while its pane has focus): a status dot (8px circle), the name
    (12.8px, `foreground`) with a status word after it (11px), the command under it (11px,
    `dim`, truncated), and buttons: ▶ Start (`muted`, when not running) or ■ Stop (when
    running), ↻ Restart, and ✕ Close (when it has a pane). Buttons are 13px icons in a 4px
    padded box, radius 5, `hover` background on hover.
  - Rows get the `hover` background on hover.
- **Status dot and word:** running = `ansi2` dot, "running"; starting = `working` dot pulsing
  (opacity 0.3 → 1, 900ms), "starting…"; stopping = same pulse, "stopping… (■ again to kill)";
  exited with 0 or 130 = `dim` dot, "stopped" (130) or "exited 0"; exited with another code =
  `ansi1` dot and word, "exited 2"; never started = `border` dot, no word.
- **No file:** "No processes for `<folder>` yet. Create .herdr/procs.json to add some." and a
  solid button (`solid` / `solid_foreground`, radius 6) "Create .herdr/procs.json".
- **File with no commands:** "No processes yet. Add some to procs.json." (12px, `dim`).
- **Command panes:** named after the command's id (`Docker / Up`). Each shows the folder (with
  `~` for home) and command first (`~/app $ npm run dev`, dim), then the output. When the command ends:
  `[Docker / Up exited with code 0 · Enter: run again · Ctrl-D: close]`.

## How it behaves

- **Which file:** `.herdr/procs.json` in the space's own folder. If there is none and the folder
  is inside a git repo, the one at the root of that repo (the nearest repo only: a repo nested
  in another repo never shows the outer one's list). No other folder above is read. The file
  is read again every 3 seconds (not while the window is hidden); a save with a mistake keeps
  the last good list on screen, with the error box.
- **Opening:** "Processes" in the palette selects the space's Processes tab, or makes one
  named "Processes".
- **Click a command row:** focuses its pane, or starts it if it has none.
- **▶ Start:** the first command opens a pane to the right of the list. Each next one splits
  the biggest command pane (by its terminal's cells) along its longer side: to the right when
  its columns are more than twice its rows (a cell is about twice as tall as wide), else
  below. On a wide screen four commands make a 2×2 grid. If no size can be read, it opens
  below the last command pane. Once the first one is there, the list is given back its 320px
  width. A command that exited runs again in its own pane (Enter).
- **■ Stop:** sends Ctrl-C. Pressed again while stopping, it kills the terminal.
- **↻ Restart:** Ctrl-C, then Enter once it has exited, so the pane is reused. On a command that
  isn't running, it starts it.
- **✕ Close:** kills the command's terminal and its pane.
- **Folder row click:** opens or closes the folder. Folders start closed; `"collapsed": false`
  starts one open. What the person opened or closed is remembered per config file.
- **Folder ▶ / ■:** start every idle command inside, one after another (each waits for the
  last one's pane, up to 4s), or stop every running one.
- **autostart:** commands with `autostart` start when the tab first loads that space's config.
- **autorestart:** a command that exits on its own while running is run again after 1s; after
  5 exits within a minute it stops trying and shows a warning notification. Not after the person
  stopped it.
- **✎ / Create:** makes `.herdr/procs.json` from a template if missing (in the space's own
  folder), then opens it in a new tab with `$VISUAL`, else `$EDITOR`, else `nvim`.

## Config

```json
{
  "processes": [
    { "name": "Setup", "command": "./setup.sh" },
    {
      "group": "App", "dir": "app", "env": { "NODE_ENV": "development" },
      "processes": [
        { "name": "Dev server", "command": "npm run dev", "autostart": true, "autorestart": true }
      ]
    }
  ]
}
```

- Command: `name` and `command` required; `dir` (relative to the folder holding `.herdr/`, or
  absolute, or `~`), `env`, `autostart`, `autorestart`.
- Folder: `group` and `processes` required; `dir`, `env`, `autostart`, `autorestart`,
  `collapsed`. Nest as deep as wanted. Inside a folder, `dir` is relative to the folder's `dir`,
  `env` is merged over the folder's, and autostart/autorestart come from the folder unless set.
- A command's id is its folder path and name joined with ` / `. Ids must be unique; so must
  folder paths. Env names that aren't shell identifiers are dropped.

## Built from

- One mod, `mods/procs/`: `main.js`, `mod.json`, and 9 one-color 24px stroke icons (Lucide
  style): `chevron-down`, `chevron-right`, `close`, `edit`, `folder`, `play`, `restart`,
  `stop`, `terminal`.
- `mod.json`: `"place": "none"`, an invisible 1×1 overlay, and a palette entry "Processes"
  running `mod.open {name: "procs"}`. The overlay copy (`props().overlay` set) does the job and
  closes: `tab.select {id}` on the tab holding a `procs` pane in the active space, else
  `tab.new {space, name: "Processes", mod: "procs", props: {space}}`. That pane is the list.
- `herdr`: `spaces()`, `panes()`, `terminals()`, `run`, `hc`, `exec`, `readTextFile`, `theme`,
  `props`, `closeOverlay`, `checking`, `home`, `settings` (zoom), `window` (visible), `notify`,
  plus `localStorage` for folds and `cx.timer.every` (3000ms reload, 700ms sync).
- Pane sizes: the API has none, so read each command terminal's `cols`/`rows` with
  `hc get <address> --json`.
- Commands: `tab.select`, `tab.new`, `pane.split {direction: "right" | "down", pane, argv}`,
  `pane.rename`, `pane.resize {pane, direction: "left", px}`, `pane.focus {terminal}`,
  `terminal.kill`. `hc keys <address> ctrl+c | enter`.
- Programs: `git -C <folder> rev-parse --show-toplevel` (once per folder), `sh` to create the
  config file, and per command `env HERDR_PROC=… HERDR_PROC_SPACE=… HERDR_PROC_DIR=…
  HERDR_PROC_CMD=… <env> sh -c <wrapper>`.
- **The wrapper** (sh): `trap : INT`; labels its own terminal with `hc label "$HC_TERMINAL_ID"`
  `herdr.proc=<id>`, `herdr.proc.space=<space id's last part>`, and `herdr.proc.state` =
  `running` | `exited:<code>`; `cd`s to the dir (`~` expanded; a missing folder exits with
  127 and a red message); then loops: run `$SHELL -i +m -c "$cmd"` (bash/zsh/ksh; fish gets
  `-i -c`, others `-c`), print the exit line, `read` (Enter runs again, Ctrl-D ends).
- The list finds each command's terminal by those labels (live terminals only), so state
  survives the window closing and reopening.

## Watch out

- The command must run through an **interactive** shell, or `.zshrc` PATH setup (mise, nvm) is
  missing; and with **job control off** (`+m`), or Ctrl-C stops the wrapper instead of only the
  command.
- `pane.resize` takes px at zoom 1, while `on_size_change` reports window px: divide by
  `settings().zoom`. Resize the first command pane leftwards; the list pane has no border to its
  left to move.
- Herdr resizes panes only in a window that's on screen ("that pane isn't on screen"), and
  sends `on_size_change` only while the window is drawn: a window on a hidden workspace gets
  neither. Fit the list only when this copy made the first command pane (never on a reload or
  restart with panes already there, or every open Processes tab jumps), only in the shown tab,
  and only after a run of starts has finished.
- Starting several at once in parallel makes the panes split in a random order (and each
  split reads the others' sizes): start them one after another, and before each wait for the list pane, the last one's labelled terminal and
  that terminal's pane. Read the space again each time: the one read when the tab was made
  doesn't list the new tab yet, and without the list pane every split lands beside whatever
  has focus, in a row.
- Name the pane once per terminal (`pane.rename`), not on every sync, or it fights renames.
- Guard every side effect with `checking()`: `herdr-app check` loads the mod once and must not
  start commands or open tabs.
- Renaming a command or a folder while it runs orphans it from the list (the label is the old
  id). It keeps running in its pane.
- autostart and autorestart only happen while the Herdr window, and so the mod, is running.
- Only tried on spaces on this computer; the config is read from the space's machine, but other
  machines are untested.

## Done when

- With no `.herdr/procs.json`, the tab shows the empty message; Create makes the file from the
  template and opens it in the editor; saving it shows the commands within 3 seconds.
- A space in a subfolder of a git repo shows the repo root's list; a space in a repo nested in
  another repo shows only its own (or the empty message).
- Folders show closed; clicking opens one; it stays open after closing and reopening the tab.
- ▶ on two commands in a wide window gives one pane right of the list and the second beside
  it, named after the commands, and the list is 320px wide; in a narrow window the second goes
  below.
- ■ on `sleep 100` shows "stopped" and the gray dot; ↻ runs it again in the same pane.
- A command exiting with 2 shows "exited 2" in red; with `autorestart` it runs again, and
  stops after 5 exits in a minute with a warning.
- A config with four `autostart` commands, opened in a new tab on a wide window, places them as
  a 2×2 grid in order (1 | 2 on top, 3 | 4 below) and narrows the list once they're all there;
  reloading the mod resizes nothing.
- `herdr-app check mods/procs` passes and starts nothing.

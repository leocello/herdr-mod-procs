# procs: preset commands for Herdr

A [Herdr](https://herdr.dev) app mod that keeps a project's commands (dev servers, watchers,
log tails, setup scripts) in a file and runs them from a **Processes** tab: the list on the
left, one terminal pane per running command on the right.

It uses its own config format and is not compatible with Solo's `solo.yml`.

## Install

Clone the repo anywhere, then link its `mods/procs` folder into Herdr's mods folder:

```sh
git clone https://github.com/leocello/herdr-mod-procs.git ~/Projects/herdr-mods/herdr-mod-procs
ln -s ~/Projects/herdr-mods/herdr-mod-procs/mods/procs ~/.config/herdr-app/mods/procs
herdr-app check ~/.config/herdr-app/mods/procs
```

Herdr loads mods on the fly, and follows the link. Open it from the command palette
(Ctrl+Shift+P) → **Processes**.
That selects the space's "Processes" tab, or creates it if there isn't one.

You can also copy `mods/procs` into `~/.config/herdr-app/mods/` instead of linking it, but then
`git pull` won't update it.

### Update

```sh
git -C ~/Projects/herdr-mods/herdr-mod-procs pull
```

Herdr picks up the change by itself; reopen the mod if it was open.

### Moving from the old `herdr-procs` repo

That repo was cloned straight into `~/.config/herdr-app/mods/procs`. Move it out of the way
(or delete it), then install as above:

```sh
mv ~/.config/herdr-app/mods/procs ~/herdr-procs-old
```

## Config: `.herdr/procs.json`

The mod reads `.herdr/procs.json` in the space's own folder. If there isn't one and the folder
is inside a git repo, it reads the one at that repo's root instead. Only the nearest repo counts:
a repo nested inside another repo never shows the outer repo's commands. No other folders above
are searched, so a space without a file shows an empty list with a button to create one.
The ✎ button in the list creates the file from a template if needed, and opens it in
`$VISUAL` / `$EDITOR`. Changes are picked up within a few seconds.

```json
{
  "processes": [
    { "name": "Setup", "command": "./setup.sh" },
    {
      "group": "App",
      "dir": "app",
      "env": { "NODE_ENV": "development" },
      "processes": [
        { "name": "Dev server", "command": "npm run dev", "autostart": true, "autorestart": true },
        { "name": "Tests (watch)", "command": "npm test -- --watch" }
      ]
    }
  ]
}
```

Commands:

| Field | |
|---|---|
| `name` | Shown in the list and as the pane's name. Unique within its folder. |
| `command` | Run through your shell, so aliases and `.zshrc` PATH setup (mise, nvm…) work. |
| `dir` | Where it runs, relative to the folder that holds `.herdr/`. Absolute and `~` paths work too. Default `.`. |
| `env` | Extra environment variables. |
| `autostart` | Start when the Processes tab first loads the config. |
| `autorestart` | Start again after it exits (1 s delay). It gives up after 5 exits in a minute. |

Folders are entries with `group` and their own `processes` list, nested as deep as you like:

- A folder's `dir` applies to what's inside it. A command's relative `dir` is relative to its folder's `dir`.
- A folder's `env` is merged into its commands' `env`.
- A folder's `autostart` and `autorestart` apply to its commands, unless a command sets its own.
- Folders start closed; click one to open it. The list remembers what you opened or closed.
  `collapsed: false` starts a folder open.
- Each folder row shows how many of its commands are running, and has start-all and stop-all buttons.

## Behaviour

- **Start** opens a pane for the command. The first one opens to the right of the list. Each next one splits
  the biggest command pane along its longer side: beside it when it's wider than tall, else below it, so a
  wide screen fills up as a grid instead of thin strips.
- **Stop** sends Ctrl-C. Pressing it again while the command is stopping kills the terminal.
- **Restart** stops the command and runs it again in the same pane.
- After a command exits, its pane stays open with the output: Enter runs it again, Ctrl-D closes the pane.
- Each command's terminal is labelled `herdr.proc=<folder path / name>` and `herdr.proc.state=running|exited:<code>`.
  That's how the list finds running commands again.
- `autostart` and `autorestart` only work while the Herdr window is open.

## Limits

- Renaming or moving a command (or a folder around it) while it runs disconnects it from the list.
  It keeps running in its pane, so close that pane by hand.
- Only tested in spaces on this computer. The config is read from the space's machine, but
  spaces on other machines (`hc machine`) haven't been tried.

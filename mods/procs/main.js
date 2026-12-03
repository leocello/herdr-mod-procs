// Processes: preset commands per project, like Solo's process list.
//
// A project lists its commands in `.herdr/procs.json`, in the space's own folder or else at the
// root of the git repo it's in (the nearest repo only, so a repo nested in another never shows
// the outer one's list). Other folders above aren't searched: without a file the list is empty. Opening "Processes" (palette, or `mod.open:procs` on a key) shows, for the
// current space, a tab with this list on the left and one terminal pane per started command.
//
// Each command runs inside a small sh wrapper that labels its own terminal
// (herdr.proc, herdr.proc.space, herdr.proc.state = running | exited:<code>) and, when the
// command ends, keeps the pane open with its output: Enter runs it again, Ctrl-D closes it.
// Stop presses Ctrl-C; Restart is Stop then Enter, so a command keeps its pane.
//
// Commands can be grouped: an entry with "group" and its own "processes" is a folder (nested
// as deep as wanted), closed until the person opens it. A folder's dir, env, autostart and autorestart apply to what's inside.
// A command's id is its folder path and name ("Docker / Up"); terminals are labelled with it.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, terminals, run, hc, exec, readTextFile, theme, props, closeOverlay, checking, home, settings, window as appWindow, notify } from "herdr";

const CONFIG = ".herdr/procs.json";
const LIST_WIDTH = 320;
const ICON = (name) => `mods/procs/${name}.svg`;

const TEMPLATE = `{
  "processes": [
    {
      "name": "Dev server",
      "command": "npm run dev",
      "dir": ".",
      "autostart": false,
      "autorestart": false,
      "env": {}
    },
    {
      "group": "Docker",
      "dir": ".",
      "processes": [
        { "name": "Up", "command": "docker compose up" },
        { "name": "Logs", "command": "docker compose logs -f" }
      ]
    }
  ]
}
`;

// Runs the command through the person's interactive shell (aliases, mise, PATH from .zshrc)
// with job control off, so Ctrl-C reaches the command and the wrapper (which traps it) lives on.
const WRAPPER = String.raw`trap : INT
L() { hc label "$HC_TERMINAL_ID" "$@" >/dev/null 2>&1; }
L "herdr.proc=$HERDR_PROC" "herdr.proc.space=$HERDR_PROC_SPACE"
case "$HERDR_PROC_DIR" in "~"*) HERDR_PROC_DIR="$HOME${'$'}{HERDR_PROC_DIR#\~}";; esac
if ! cd "$HERDR_PROC_DIR" 2>/dev/null; then
  L herdr.proc.state=exited:127
  printf '\033[31mprocs: no such folder: %s\033[0m\n' "$HERDR_PROC_DIR"
  read _; exit 1
fi
case "$PWD" in "$HOME") W="~";; "$HOME"/*) W="~${'$'}{PWD#"$HOME"}";; *) W=$PWD;; esac
case "${'$'}{SHELL##*/}" in fish) set -- -i -c;; bash|zsh|ksh) set -- -i +m -c;; *) set -- -c;; esac
while :; do
  L herdr.proc.state=running
  printf '\033[2m%s $ %s\033[0m\n' "$W" "$HERDR_PROC_CMD"
  "${'$'}{SHELL:-sh}" "$@" "$HERDR_PROC_CMD"
  c=$?
  L "herdr.proc.state=exited:$c"
  printf '\n\033[2m[%s exited with code %s · Enter: run again · Ctrl-D: close]\033[0m\n' "$HERDR_PROC" "$c"
  read _ || exit 0
done`;

const localId = (id) => (id ?? "").split("/").pop();
const join = (base, rel) => {
  if (!rel || rel === ".") return base;
  if (rel.startsWith("/") || rel.startsWith("~")) return rel;
  return `${base.replace(/\/+$/, "")}/${rel.replace(/^\.\//, "")}`;
};
const tilde = (p) => {
  const h = home();
  return p === h ? "~" : p.startsWith(h + "/") ? "~" + p.slice(h.length) : p;
};

// A dir inside a folder's dir: relative to it, unless absolute or from ~.
const within = (base, rel) => {
  if (!rel || rel === ".") return base;
  if (rel.startsWith("/") || rel.startsWith("~") || base === ".") return rel;
  return `${base.replace(/\/+$/, "")}/${rel.replace(/^\.\//, "")}`;
};
const cleanEnv = (env) => env && typeof env === "object" && !Array.isArray(env)
  ? Object.fromEntries(Object.entries(env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k, v]) => [k, String(v)]))
  : {};

// Turns the file's text into { tree, procs, error }: the folders as written, and every command
// in order. Every problem is reported, none thrown; what parsed before it is kept.
function parseConfig(text) {
  let data;
  try { data = JSON.parse(text); } catch (e) { return { tree: [], procs: [], error: `Invalid JSON: ${e.message}` }; }
  if (!Array.isArray(data?.processes)) return { tree: [], procs: [], error: `"processes" must be a list` };
  const procs = [];
  const seen = new Set();
  let error = null;
  const walk = (list, path, inherit, depth) => {
    const nodes = [];
    for (const [i, p] of list.entries()) {
      if (error) break;
      const where = path.length ? `in "${path.join(" / ")}"` : "";
      if (p && typeof p === "object" && "group" in p) {
        const name = typeof p.group === "string" ? p.group.trim() : "";
        if (!name) { error = `Group ${i + 1} ${where} has no name`.replace(/ +/g, " "); break; }
        if (!Array.isArray(p.processes)) { error = `Group "${name}" needs a "processes" list`; break; }
        const id = [...path, name].join(" / ");
        if (seen.has(`group:${id}`)) { error = `Two groups are called "${id}"`; break; }
        seen.add(`group:${id}`);
        const ctx = {
          dir: within(inherit.dir, typeof p.dir === "string" ? p.dir : "."),
          env: { ...inherit.env, ...cleanEnv(p.env) },
          autostart: typeof p.autostart === "boolean" ? p.autostart : inherit.autostart,
          autorestart: typeof p.autorestart === "boolean" ? p.autorestart : inherit.autorestart,
        };
        nodes.push({ kind: "group", id, name, depth, collapsed: p.collapsed !== false, children: walk(p.processes, [...path, name], ctx, depth + 1) });
        continue;
      }
      const name = typeof p?.name === "string" ? p.name.trim() : "";
      if (!name) { error = `Process ${i + 1} ${where} has no "name"`.replace(/ +/g, " "); break; }
      const id = [...path, name].join(" / ");
      if (seen.has(id)) { error = `Two processes are called "${id}"`; break; }
      if (typeof p.command !== "string" || !p.command.trim()) { error = `"${id}" has no "command"`; break; }
      seen.add(id);
      const proc = {
        kind: "proc",
        id,
        name,
        depth,
        command: p.command,
        dir: within(inherit.dir, typeof p.dir === "string" ? p.dir : "."),
        autostart: typeof p.autostart === "boolean" ? p.autostart : inherit.autostart,
        autorestart: typeof p.autorestart === "boolean" ? p.autorestart : inherit.autorestart,
        env: { ...inherit.env, ...cleanEnv(p.env) },
      };
      procs.push(proc);
      nodes.push(proc);
    }
    return nodes;
  };
  const tree = walk(data.processes, [], { dir: ".", env: {}, autostart: false, autorestart: false }, 0);
  return { tree, procs, error };
}

// Every command inside a folder node, in order.
const procsIn = (node) => node.kind === "proc" ? [node] : node.children.flatMap(procsIn);

// Opened with mod.open (palette, key): show this space's Processes tab, making it if needed.
function openProcessesTab() {
  const space = spaces().find((s) => s.active);
  if (!space) return;
  const tabIds = new Set(space.tabs.map((t) => t.id));
  const mine = panes().find((p) => p.mod === "procs" && tabIds.has(p.tab));
  if (mine) run("tab.select", { id: mine.tab });
  else run("tab.new", { space: space.id, name: "Processes", mod: "procs", props: { space: space.id } });
}

export default class Procs extends View {
  init(_props, cx) {
    if (props()?.overlay) {
      // Launcher copy: do the job and go.
      if (!checking()) openProcessesTab();
      closeOverlay(props().overlay);
      this.launcher = true;
      return;
    }
    this.config = null;       // { path, root, procs, error } once looked for
    this.loadedFor = null;    // the space the config belongs to
    this.pending = new Map(); // name -> ms a start was asked for
    this.stopping = new Set();// names the person stopped (no auto restart)
    this.restartAfter = new Set(); // names to run again once they've exited
    this.states = new Map();  // name -> "address|state" last seen, for transitions
    this.crashes = new Map(); // name -> recent auto-restart times
    this.named = new Set();   // terminals whose pane was named
    this.autostarted = false;
    this.folds = {};          // group id -> folded, as the person left it (per config file)
    this.foldsFor = null;
    this.width = 0;
    this.sized = true;        // a copy that starts with command panes there leaves their size alone

    this.load(cx);
    cx.timer.every(3000, (cx) => {
      if (appWindow()?.visible === false) return;
      this.load(cx);
    });
    cx.timer.every(700, (cx) => this.sync(cx));
  }

  space() {
    const all = spaces();
    const id = props()?.space;
    return (id && all.find((s) => s.id === id)) ?? all.find((s) => s.active) ?? null;
  }

  // This copy's own pane (the list), in this space.
  myPane(space) {
    // Read the space again: the one passed in may be from before this tab existed.
    const now = spaces().find((s) => s.id === space.id) ?? space;
    const tabIds = new Set(now.tabs.map((t) => t.id));
    return panes().find((p) => p.mod === "procs" && tabIds.has(p.tab)) ?? null;
  }

  // Reads .herdr/procs.json in the space's own folder, else at the root of the git repo the
  // folder is in (the nearest one only). Other folders above it don't count.
  load(cx) {
    const space = this.space();
    if (!space || this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const on = space.machine;
        const start = space.folder || (on ? "" : home());
        let found = null;
        const look = async (dir) => {
          const path = `${dir.replace(/\/+$/, "")}/${CONFIG}`;
          const text = await readTextFile(path, { on });
          if (text != null) found = { path, root: dir, text };
        };
        if (start) await look(start);
        if (!found && start) {
          const top = await this.gitRoot(start, on);
          if (top && top !== start.replace(/\/+$/, "")) await look(top);
        }
        const next = found ? { path: found.path, root: found.root, ...parseConfig(found.text) } : { path: null, root: start, tree: [], procs: [], error: null };
        // A broken save keeps the last good list, so running commands stay reachable.
        if (next.error && this.config?.path === next.path && this.config.procs.length) { next.procs = this.config.procs; next.tree = this.config.tree; }
        const changed = JSON.stringify(next) !== JSON.stringify(this.config) || this.loadedFor !== space.id;
        if (this.loadedFor !== space.id) this.autostarted = false;
        this.config = next;
        this.loadedFor = space.id;
        if (changed) cx.notify();
        if (!this.autostarted && found) {
          this.autostarted = true;
          if (!checking()) this.startMany(cx, space, next.procs.filter((p) => p.autostart));
        }
      } catch (e) {
        this.config = { path: null, root: "", tree: [], procs: [], error: String(e?.message ?? e) };
        cx.notify();
      } finally {
        this.loading = false;
      }
    });
  }

  // The nearest git repo (or submodule) holding dir, or null: a repo nested inside another
  // repo stops there and never reaches the outer one. Asked once per folder.
  async gitRoot(dir, on) {
    this.gitRoots ??= new Map();
    const key = `${on ?? ""}|${dir}`;
    if (!this.gitRoots.has(key)) {
      let top = null;
      try {
        const r = await exec("git", ["-C", dir, "rev-parse", "--show-toplevel"], { on, timeout: 5000 });
        if (r.code === 0 && r.stdout.trim()) top = r.stdout.trim().replace(/\/+$/, "");
      } catch {}
      this.gitRoots.set(key, top);
    }
    return this.gitRoots.get(key);
  }

  term(space, id) {
    const sid = localId(space.id);
    return terminals().find((t) => t.state === "live" && t.labels?.["herdr.proc.space"] === sid && t.labels?.["herdr.proc"] === id) ?? null;
  }

  status(space, p) {
    const t = this.term(space, p.id);
    const state = t?.labels?.["herdr.proc.state"];
    if (!t) return { kind: this.pending.has(p.id) && Date.now() - this.pending.get(p.id) < 15000 ? "starting" : "stopped", t };
    if (!state) return { kind: "starting", t };
    if (state === "running") return { kind: this.stopping.has(p.id) || this.restartAfter.has(p.id) ? "stopping" : "running", t };
    const code = Number(state.slice("exited:".length));
    return { kind: "exited", code, t };
  }

  // Transitions: name panes, run again after a stop, restart on a crash.
  sync(cx) {
    const space = this.space();
    if (!space || !this.config || checking()) return;
    let dirty = false;
    for (const p of this.config.procs) {
      const t = this.term(space, p.id);
      const state = t?.labels?.["herdr.proc.state"] ?? null;
      const now = t ? `${t.address}|${state}` : null;
      const before = this.states.get(p.id) ?? null;
      if (now === before) continue;
      this.states.set(p.id, now);
      dirty = true;
      if (t) {
        this.pending.delete(p.id);
        this.nameIt(t, p.id);
      }
      if (!t) { this.stopping.delete(p.id); this.restartAfter.delete(p.id); continue; }
      if (!state?.startsWith("exited:")) continue;
      const stoppedByPerson = this.stopping.delete(p.id);
      if (this.restartAfter.delete(p.id)) { this.again(t.address); continue; }
      const wasRunning = before?.endsWith("|running");
      if (!stoppedByPerson && wasRunning && p.autorestart) {
        const recent = (this.crashes.get(p.id) ?? []).filter((at) => Date.now() - at < 60000);
        if (recent.length >= 5) {
          notify({ title: `${p.id} keeps exiting`, body: "Stopped restarting it after 5 exits in a minute.", level: "warning" });
          continue;
        }
        recent.push(Date.now());
        this.crashes.set(p.id, recent);
        const address = t.address;
        cx.timer.after(1000, () => this.again(address));
      }
    }
    this.fitList(space);
    if (dirty) cx.notify();
  }

  nameIt(t, name) {
    if (this.named.has(t.address)) return;
    const pane = panes().find((p) => p.terminal === t.address);
    if (!pane) return;
    this.named.add(t.address);
    if (pane.name !== name) run("pane.rename", { pane: pane.pane, name });
  }

  // Once the first command splits the tab, give the list back its narrow width. The border
  // moves from the command's side (the list pane's own resize has no border to its left).
  // on_size_change reports window px; pane.resize takes px at zoom 1.
  // Only when this copy made the first command pane (not on a reload with panes already
  // there), after a run of starts has finished, and with its tab shown: Herdr resizes only
  // what's on screen, and reports sizes only for a window that's drawn.
  fitList(space) {
    const me = this.myPane(space);
    if (!me) return;
    const first = panes().find((p) => p.tab === me.tab && p.terminal);
    if (!first) { this.sized = false; this.settled = 0; return; }
    if (this.batch || this.sized || !this.width) { this.settled = 0; return; }
    // Let the split be laid out, so the width read is the list's new one.
    if ((this.settled = (this.settled ?? 0) + 1) < 2) return;
    const now = spaces().find((s) => s.id === space.id);
    if (!now?.active || !now.tabs.find((t) => t.id === me.tab)?.active) return;
    this.sized = true;
    const width = this.width / (Number(settings().zoom) || 1);
    if (width > LIST_WIDTH + 60) run("pane.resize", { pane: first.pane, direction: "left", px: Math.round(width - LIST_WIDTH) });
  }

  again(address) {
    hc(["keys", address, "enter"]);
  }

  start(space, p) {
    const st = this.status(space, p);
    if (st.kind === "running" || st.kind === "starting" || st.kind === "stopping") return;
    this.stopping.delete(p.id);
    if (st.t) { this.again(st.t.address); return; }
    const argv = [
      "env",
      `HERDR_PROC=${p.id}`,
      `HERDR_PROC_SPACE=${localId(space.id)}`,
      `HERDR_PROC_DIR=${join(this.config.root, p.dir)}`,
      `HERDR_PROC_CMD=${p.command}`,
      ...Object.entries(p.env).map(([k, v]) => `${k}=${v}`),
      "sh", "-c", WRAPPER,
    ];
    const me = this.myPane(space);
    const procPanes = me ? panes().filter((x) => x.tab === me.tab && x.terminal && this.isProc(space, x.terminal)) : [];
    const last = procPanes[procPanes.length - 1];
    this.pending.set(p.id, Date.now());
    if (!last) {
      this.sized = false; // this makes the first command pane: fit the list after
      if (me) run("pane.split", { direction: "right", pane: me.pane, argv });
      else run("pane.split", { direction: "right", argv });
      return;
    }
    // Split the biggest command pane along its longer side, like a tiling window manager:
    // beside it when it's wider than tall, else below. Panes have no size in the API, but
    // their terminals do, in cells (a cell is about twice as tall as it is wide). If no size
    // can be read, stack below the last one.
    const size = (x) => hc(["get", x.terminal, "--json"])
      .then((r) => { const j = JSON.parse(r.stdout); return j.cols > 0 && j.rows > 0 ? { pane: x.pane, cols: j.cols, rows: j.rows } : null; })
      .catch(() => null);
    Promise.all(procPanes.map(size)).then((sizes) => {
      const big = sizes.filter(Boolean).sort((a, b) => b.cols * b.rows - a.cols * a.rows)[0];
      if (!big) return run("pane.split", { direction: "down", pane: last.pane, argv });
      run("pane.split", { direction: big.cols > big.rows * 2 ? "right" : "down", pane: big.pane, argv });
    });
  }

  // Starts several in turn, each once the last one's pane is there, so they're placed in order.
  startMany(cx, space, list) {
    this.batch = (this.batch ?? 0) + 1;
    cx.spawn(async (cx) => {
      try {
        for (const p of list) {
          if (this.status(space, p).kind !== "stopped" && this.status(space, p).kind !== "exited") continue;
          const had = this.status(space, p).t;
          // Right after the tab is made, the list pane may not be listed yet: wait for it, or
          // the first split goes beside whatever has focus.
          for (let n = 0; n < 20 && !this.myPane(space); n++) await cx.sleep(100);
          this.start(space, p);
          if (had) continue; // ran again in its own pane
          let t = null;
          for (let n = 0; n < 40 && !(t = this.term(space, p.id)); n++) await cx.sleep(100);
          // The next one splits below this one's pane, so wait until it's listed too.
          for (let n = 0; t && n < 20 && !panes().some((x) => x.terminal === t.address); n++) await cx.sleep(100);
        }
      } finally {
        this.batch--;
      }
    });
  }

  stopMany(list) {
    const space = this.space();
    if (space) for (const p of list) this.stop(space, p);
  }

  folded(node) {
    return this.folds[node.id] ?? node.collapsed;
  }

  toggleFold(node) {
    this.folds[node.id] = !this.folded(node);
    try { localStorage.setItem(`folds:${this.config?.path}`, JSON.stringify(this.folds)); } catch {}
  }

  isProc(space, address) {
    const t = terminals().find((x) => x.address === address);
    return t?.labels?.["herdr.proc.space"] === localId(space.id);
  }

  stop(space, p) {
    const st = this.status(space, p);
    if (!st.t) return;
    if (st.kind === "stopping") { run("terminal.kill", { terminal: st.t.address }); return; } // second press: force
    if (st.kind !== "running") return;
    this.stopping.add(p.id);
    hc(["keys", st.t.address, "ctrl+c"]);
  }

  restart(space, p) {
    const st = this.status(space, p);
    if (st.kind === "running") {
      this.restartAfter.add(p.id);
      hc(["keys", st.t.address, "ctrl+c"]);
    } else this.start(space, p);
  }

  close(space, p) {
    const st = this.status(space, p);
    if (st.t) run("terminal.kill", { terminal: st.t.address });
    this.pending.delete(p.id);
  }

  show(space, p) {
    const st = this.status(space, p);
    if (st.t) run("pane.focus", { terminal: st.t.address });
    else this.start(space, p);
  }

  editConfig(space) {
    const path = this.config?.path ?? `${(this.config?.root || space.folder || home()).replace(/\/+$/, "")}/${CONFIG}`;
    // $VISUAL/$EDITOR may carry arguments ("omarchy-launch-editor --inline"): left unquoted
    // so the shell splits it into the program and its arguments.
    const editor = ["sh", "-c", 'exec ${VISUAL:-${EDITOR:-nvim}} "$1"', "sh", path];
    const create = this.config?.path
      ? Promise.resolve()
      : exec("sh", ["-c", 'mkdir -p "${1%/*}" && { [ -e "$1" ] || printf %s "$2" > "$1"; }', "sh", path, TEMPLATE], { on: space.machine });
    create.then(() => run("tab.new", { space: space.id, name: "procs.json", argv: editor }))
      .catch((e) => notify({ title: "Couldn't create procs.json", body: String(e?.message ?? e), level: "error" }));
  }

  // UI ----------------------------------------------------------------------------------

  iconButton(t, id, icon, title, onClick, color) {
    return div()
      .id(id)
      .p(4)
      .rounded(5)
      .flex_none()
      .text_color(color ?? t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(svg(ICON(icon)).size(13));
  }

  dot(t, st) {
    const color = {
      running: t.ansi2,
      starting: t.working,
      stopping: t.working,
      exited: st.code === 0 || st.code === 130 ? t.dim : t.ansi1,
      stopped: t.border,
    }[st.kind];
    const d = div().w(8).h(8).rounded(4).flex_none().bg(color);
    return st.kind === "starting" || st.kind === "stopping" ? d.loop("opacity", { from: 0.3, to: 1, period: 900 }) : d;
  }

  label(st) {
    switch (st.kind) {
      case "running": return "running";
      case "starting": return "starting…";
      case "stopping": return "stopping… (■ again to kill)";
      case "exited": return st.code === 130 ? "stopped" : `exited ${st.code}`;
      default: return "";
    }
  }

  row(t, space, p, i) {
    const indent = 8 + p.depth * 16;
    const st = this.status(space, p);
    const live = st.kind === "running" || st.kind === "starting" || st.kind === "stopping";
    const focused = st.t && panes().find((x) => x.terminal === st.t.address)?.focused;
    return h_flex()
      .id(`proc-${i}`)
      .pl(indent)
      .pr(8)
      .py(6)
      .gap(9)
      .rounded(7)
      .items_center()
      .when(focused, (el) => el.bg(t.selected))
      .hover((el) => el.bg(t.hover))
      .on_click(() => this.show(space, p))
      .child(this.dot(t, st))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(12.8).text_color(t.foreground).truncate().child(p.name))
          .when(!!this.label(st), (el) => el.child(div().text_size(11).text_color(st.kind === "exited" && st.code !== 0 && st.code !== 130 ? t.ansi1 : t.dim).flex_none().child(this.label(st)))))
        .child(div().text_size(11).text_color(t.dim).truncate().child(p.command)))
      .child(h_flex().gap(1).flex_none()
        .when(!live, (el) => el.child(this.iconButton(t, `start-${i}`, "play", "Start", () => this.start(space, p), t.muted)))
        .when(live, (el) => el.child(this.iconButton(t, `stop-${i}`, "stop", "Stop", () => this.stop(space, p))))
        .child(this.iconButton(t, `restart-${i}`, "restart", "Restart", () => this.restart(space, p)))
        .when(!!st.t, (el) => el.child(this.iconButton(t, `close-${i}`, "close", "Close", () => this.close(space, p)))));
  }

  groupRow(t, space, g, i) {
    const all = procsIn(g);
    const kinds = all.map((p) => this.status(space, p).kind);
    const live = kinds.filter((k) => k === "running" || k === "starting" || k === "stopping").length;
    const idle = all.filter((_p, n) => kinds[n] === "stopped" || kinds[n] === "exited");
    const folded = this.folded(g);
    return h_flex()
      .id(`group-${i}`)
      .pl(4 + g.depth * 16)
      .pr(8)
      .py(5)
      .gap(6)
      .rounded(7)
      .items_center()
      .hover((el) => el.bg(t.hover))
      .on_click((_e, cx) => { this.toggleFold(g); cx.notify(); })
      .child(svg(ICON(folded ? "chevron-right" : "chevron-down")).size(12).flex_none().text_color(t.dim))
      .child(svg(ICON("folder")).size(13).flex_none().text_color(live ? t.ansi2 : t.muted))
      .child(div().flex_1().min_w(0).text_size(12.8).font_semibold().text_color(t.foreground).truncate().child(g.name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(live ? `${live}/${all.length}` : `${all.length}`))
      .child(h_flex().gap(1).flex_none()
        .when(idle.length > 0, (el) => el.child(this.iconButton(t, `gstart-${i}`, "play", "Start all", (cx) => this.startMany(cx, space, idle), t.muted)))
        .when(live > 0, (el) => el.child(this.iconButton(t, `gstop-${i}`, "stop", "Stop all", () => this.stopMany(all)))));
  }

  // The tree as rows: folders, and what's inside the open ones.
  rows(t, space, nodes, counter = { n: 0 }) {
    const out = [];
    for (const node of nodes) {
      const i = counter.n++;
      if (node.kind === "proc") { out.push(this.row(t, space, node, i)); continue; }
      out.push(this.groupRow(t, space, node, i));
      if (!this.folded(node)) out.push(...this.rows(t, space, node.children, counter));
    }
    return out;
  }

  render(cx) {
    if (this.launcher) return div();
    const t = theme();
    const space = this.space();
    const cfg = this.loadedFor === space?.id ? this.config : null;
    if (cfg?.path && this.foldsFor !== cfg.path) {
      this.foldsFor = cfg.path;
      try { this.folds = JSON.parse(localStorage.getItem(`folds:${cfg.path}`) ?? "{}") ?? {}; } catch { this.folds = {}; }
    }
    const root = v_flex()
      .id("root")
      .size_full()
      .bg(t.background)
      .text_color(t.foreground)
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); });

    const header = h_flex()
      .px(12).pt(10).pb(8).gap(6).items_center().flex_none()
      .child(svg(ICON("terminal")).size(14).text_color(t.muted).flex_none())
      .child(div().flex_1().min_w(0).text_size(13).font_semibold().truncate().child(space ? `Processes · ${space.name}` : "Processes"))
      .when(!!space, (el) => el.child(this.iconButton(t, "edit", "edit", "Edit procs.json", () => this.editConfig(space))));

    if (!space) return root.child(header).child(div().p(12).text_size(12).text_color(t.dim).child("No space."));
    if (!cfg) return root.child(header).child(div().p(12).text_size(12).text_color(t.dim).child("Looking for .herdr/procs.json…"));

    if (!cfg.path) {
      return root.child(header).child(v_flex().p(12).gap(10).text_size(12)
        .child(div().text_color(t.muted).child(`No processes for ${tilde(cfg.root || space.folder)} yet. Create ${CONFIG} to add some.`))
        .child(div()
          .id("create")
          .px(10).py(6).rounded(6).bg(t.solid).text_color(t.solid_foreground).flex_none()
          .hover((s) => s.opacity(0.9))
          .on_click(() => this.editConfig(space))
          .child(`Create ${CONFIG}`)));
    }

    return root
      .child(header)
      .child(div().px(12).pb(6).text_size(11).text_color(t.dim).truncate().child(tilde(cfg.path)))
      .when(!!cfg.error, (el) => el.child(div().mx(8).mb(6).px(8).py(6).rounded(6).bg(t.raised).text_size(11.5).text_color(t.ansi1).child(cfg.error)))
      .child(v_flex().id("list").flex_1().px(4).pb(8).gap(1).overflow_y_scrollbar()
        .children(this.rows(t, space, cfg.tree))
        .when(!cfg.tree.length && !cfg.error, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child("No processes yet. Add some to procs.json."))));
  }
}

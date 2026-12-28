#!/bin/bash
#
# Launch an authorized tweb preview — or hand back the one already running.
#
# ONE PREVIEW PER CHECKOUT. Every preview is registered in tmp/previews/ of the
# main checkout (shared by all worktrees), and before starting anything the
# script looks there: a live preview of the same checkout — so of the same
# branch — in the same mode is REUSED and its URL printed, instead of a second
# server being started beside it. A second one would be pointless, and on the
# same --id it would share the first one's auth and log both out. A preview the
# registry has never seen (started by an older copy of this script, say in a
# stale worktree) is adopted the first time a run sees its port.
#
# LEASES. Whoever gets a preview from this script holds a lease on it, and
# --stop stops a preview only when nobody else holds it — so one session cannot
# kill the preview another one is still using. Never stop a preview by pid,
# port or tmux session; use --stop.
#   * --detach (what an agent should use): the lease belongs to the calling
#     Claude Code session, or outside one to the calling shell. It lapses when
#     that process exits, or 12 h after the holder last got the preview from
#     this script. An agent whose shell lives for one command names itself in
#     TWEB_PREVIEW_HOLDER; its lease lasts the 12 h.
#   * A foreground run holds the preview for as long as it runs. When the
#     preview already exists it ATTACHES: prints the URL and waits, holding it,
#     until Ctrl-C — unless it asked for another --port, which fails instead.
# A lapsed lease only stops protecting the preview; nothing is killed for it.
#
# The per-preview authorization is minted once per --id and reused on restart;
# pass --remint to force a new one. Minting is serialised by a lock because it
# briefly drives the master session (tmp/seed.json) and reads the login code
# from the Telegram service chat — two concurrent mints would collide.
#
# Usage (run from anywhere — the script cd's to the repo root itself):
#   bash scripts/start-preview.sh [--detach] [--label <words>] [--id <id>] [--port <port>]
#                                 [--remint] [--no-worker] [--static | --watch | --unbundled]
#   bash scripts/start-preview.sh --share [--checkout <dir>] [--detach] [--label <words>] [--port <port>]
#   bash scripts/start-preview.sh --list
#   bash scripts/start-preview.sh --stop [--port <port>] [--force]
#   bash scripts/start-preview.sh --prune [hours]
#
# Mobile browsers can drop the HMR socket when backgrounded, and Vite reloads the tab on reconnect.
# The default is the Vite DEV SERVER (hot reload) — and it answers a request
# that came from anywhere but this machine with a BUILT bundle instead. One
# command, one port: localhost keeps HMR, a remote device gets static.
#
# The dev server serves one bundle kept in memory (Vite's Full Bundle Mode,
# scripts/bundled-dev.ts): a signed-in boot is ~65 requests and 6 MB compressed
# instead of ~3200 and 21, so with ?static=0 it opens over the network about as
# fast as the built one. A started server compiles the app before it answers the
# first page (~10 s; ~25 s when nothing of it is in tmp/dev-transform-cache of the
# main checkout yet), and the first page after an edit waits for the bundle to be
# put together again (~1-2 s).
#
# The bundle is built LAZILY: nothing is built until the first remote (or
# ?static=1) request arrives, so a desktop-only session pays nothing. That first
# request gets a self-refreshing "building" page for ~20s; after that a watcher
# keeps the bundle in step with your edits (~4s per rebuild: the watcher keeps the
# Babel and Sass results of unchanged files, scripts/watch-transform-cache.mjs;
# TWEB_PREVIEW_SOURCEMAP=0 halves that by building no source maps), and an open
# page reloads itself once a rebuild has landed (one that changed something) —
# a backgrounded phone tab catches up when it comes back; ?autoreload=0 keeps a
# tab as it is (a call, a draft).
#
#   ?static=1     force the built bundle from localhost too (to check it).
#   ?static=0     force the dev server for a remote request (to debug the split).
#   TWEB_PREVIEW_REMOTE=dev (env, or .env.local of the checkout — a worktree
#                 whose .env.local says nothing takes the main checkout's): remote
#                 requests get the dev server too, ?static=1 still gets the bundle.
#   --static      serve ONLY the built bundle, no dev server at all.
#   --watch       --static plus a rebuild watcher.
#   --unbundled   the dev server module by module, as Vite's own default does.
#
#   --detach      take the running preview, or start one in the background, and
#                 return once it answers, printing its URL. The server runs in a
#                 window of tmux's default server when tmux is installed
#                 (`tmux -L default attach -t preview-<port>`); its log is
#                 tmp/previews/<port>.log of the main checkout.
#   --label       one or two words naming what this checkout works on, kept in
#                 its tmp/preview-label; given again, it renames. The preview's
#                 tab title starts with it, and a badge in the corner of every
#                 preview lists all running previews by it — as does the page
#                 /_previews of any of them (scripts/preview-switcher.js).
#   --list        the registered previews: URL, label, checkout, branch, id,
#                 mode, and who holds each.
#   --stop        drop your lease — on --port, or on every preview you hold —
#                 and stop each preview nobody else holds. --force stops it
#                 whoever holds it: a human's call, never an agent's.
#   --prune [h]   stop unheld previews (never :9001) whose metadata, leases and
#                 built bundle have seen no activity for at least h hours
#                 (default 24; 0 stops every currently unheld non-9001 preview).
#   --id          preview identity; the auth is cached per id.
#                 Default: the current worktree directory name. Without --id any
#                 preview of this checkout on the same master seed is reused;
#                 with it, only that id's — so a new id is how to get a separate
#                 preview (another account, a clean origin). An account on the
#                 test DCs is a master seed with "isTest": 1 in it
#                 (TWEB_MASTER_SEED=<it> ... --id <another>): it is minted there,
#                 and its preview boots in test mode with no ?test=1 needed.
#                 TWEB_SECOND_SEED=<master seed of another account> signs that
#                 account in as the preview's SECOND account too (minted once
#                 into account-2/<id>.json) — for multi-account work.
#   --port        port for a new preview. Default: 9001 for the main checkout's
#                 own preview (its default id) — the port is kept for it, so a
#                 fixed address can point at it — and the first free port from
#                 9002 upward for any other. Only that preview may ask for 9001.
#                 With --detach a preview of this checkout running on another
#                 port is still handed out (the script says so); a foreground
#                 run fails instead.
#   --remint      discard the cached auth for this id and mint a fresh one.
#   --no-worker   run MTProto + crypto in the main thread (debug only). Sets
#                 Modes.noWorker at build time so breakpoints span the full
#                 pipeline without needing ?noWorker=1 in the URL.
#   --hmr         the default, spelled out (dev server + static for remotes);
#                 --bundled is its older name.
#   --static      serve only the built bundle — no dev server, no HMR anywhere.
#   --watch       --static plus `vite build --watch`: every edit rebuilds (~4s)
#                 and an open page reloads itself once it lands. Old hashed
#                 chunks are kept so a page loaded mid-rebuild cannot 404.
#                 Not compatible with --hmr (which needs no rebuild at all).
#   --unbundled   the default with every module served on its own: ~3200 requests
#                 a page, slow over the network. For a fault that may be the bundle's, and
#                 for what needs a module's own URL (pnpm test:hot:app). A mode of
#                 its own: it runs beside the plain preview of the same checkout (on
#                 another --id).
#   --share       a preview to show a person outside, on a port a proxy publishes
#                 with no sign-in in front of it (SHARE_PORTS below; the address
#                 of each, when tmp/share-hosts of the main checkout says it, is
#                 printed): the plain dev server with hot reload, local and remote
#                 alike, NO account in the page — whoever opens it signs in to
#                 Telegram with their own — and nothing of the checkout served but
#                 what the app loads (vite.share.config.ts). No other preview may
#                 take those ports. A mode of its own, beside the checkout's preview.
#   --checkout    with --share: share another checkout of this repository — a
#                 worktree whose branch has no --share of its own — with this
#                 script and this checkout's vite.share.config.ts.
#
set -euo pipefail

cd "$(dirname "$0")/.."
REPO="$(pwd -P)"

say() { echo "[start-preview] $*"; }
die() { echo "[start-preview] $*" >&2; exit 1; }

ACTION=start; DETACH=0; SERVE=0; FORCE=0; LABEL_GIVEN=0; PRUNE_HOURS=24
ID=""; PORT=""; REMINT=0; NO_WORKER=0; WATCH=0; ASK_HMR=0; ASK_STATIC=0; UNBUNDLED=0; SHARE=0; CHECKOUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --id) ID="${2:?}"; shift 2;;
    --label) LABEL="${2?--label takes one or two words}"; LABEL_GIVEN=1; shift 2;;
    --port) PORT="${2:?}"; shift 2;;
    --remint) REMINT=1; shift;;
    --no-worker) NO_WORKER=1; shift;;
    --hmr|--bundled) ASK_HMR=1; shift;;
    --static) ASK_STATIC=1; shift;;
    --watch) ASK_STATIC=1; WATCH=1; shift;;
    --unbundled) UNBUNDLED=1; shift;;
    --share) SHARE=1; shift;;
    --checkout) CHECKOUT="${2:?}"; shift 2;;
    --detach) DETACH=1; shift;;
    --list) ACTION=list; shift;;
    --stop) ACTION=stop; shift;;
    --prune)
      ACTION=prune; shift
      if [ $# -gt 0 ] && [[ "$1" =~ ^[0-9]+$ ]]; then PRUNE_HOURS=$((10#$1)); shift; fi
      ;;
    --force) FORCE=1; shift;;
    --serve) SERVE=1; shift;;
    *) die "unknown arg: $1";;
  esac
done
case "$PORT" in *[!0-9]*) die "--port takes a number, got '$PORT'";; esac
# as Vite reads it: 09101 is 9101, and every check below compares strings
[ -z "$PORT" ] || PORT=$((10#$PORT))

# Claude Code's Bash sandbox gives every command its own pid and network
# namespaces: from inside, no preview's process or port is visible (each would
# look dead), and a server started there is reachable by nothing.
[ -z "${SANDBOX_RUNTIME:-}" ] || die "run this outside the sandbox — from inside it no other process or port is visible"

if [ "$ASK_HMR" = 1 ] && [ "$ASK_STATIC" = 1 ]; then
  echo "[start-preview] --hmr cannot be combined with --static/--watch." >&2
  echo "[start-preview] Plain (no flag) already gives you both: HMR on localhost," >&2
  echo "[start-preview] the built bundle for anything remote." >&2
  exit 1
fi
if [ "$UNBUNDLED" = 1 ] && { [ "$ASK_HMR" = 1 ] || [ "$ASK_STATIC" = 1 ]; }; then
  die "--unbundled is a dev server of its own: it cannot be combined with --hmr/--bundled/--static/--watch."
fi
if [ "$SHARE" = 1 ] && { [ "$ASK_HMR" = 1 ] || [ "$ASK_STATIC" = 1 ] || [ "$UNBUNDLED" = 1 ] || [ "$NO_WORKER" = 1 ] || [ "$REMINT" = 1 ]; }; then
  die "--share is the plain dev server with no account in it: it takes none of --hmr/--static/--watch/--unbundled/--no-worker/--remint."
fi
SCRIPT_REPO="$REPO"
if [ -n "$CHECKOUT" ]; then
  [ "$SHARE" = 1 ] || die "--checkout goes with --share only: any other preview runs from its own checkout's script"
  [ "$LABEL_GIVEN" = 0 ] || die "--label names a checkout's own previews: leave it to the one --checkout points at"
  REPO="$(cd "$CHECKOUT" 2>/dev/null && pwd -P)" || die "no such directory: $CHECKOUT"
  [ "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" = \
    "$(git rev-parse --path-format=absolute --git-common-dir)" ] || die "$CHECKOUT is not a checkout of this repository"
fi
# NB: not `[ ... ] && HMR=0` — under `set -e` a false test as the last command
# of the list exits the script.
if [ "$ASK_STATIC" = 1 ]; then HMR=0; else HMR=1; fi
if [ "$SHARE" = 1 ]; then MODE=share; elif [ "$UNBUNDLED" = 1 ]; then MODE=unbundled; elif [ "$HMR" = 1 ]; then MODE=hmr; elif [ "$WATCH" = 1 ]; then MODE=watch; else MODE=static; fi

sanitize() { printf '%s' "$1" | tr -c 'A-Za-z0-9._-' '_'; }

if [ -n "$ID" ]; then ID_GIVEN=1; else ID_GIVEN=0; ID="$(basename "$REPO")"; fi
# a share has an id of its own: a checkout's older copy of this script knows no share entry, and
# would take one on its default id for an authorization in use
if [ "$SHARE" = 1 ] && [ "$ID_GIVEN" = 0 ]; then ID="share-$ID"; fi
ID="$(sanitize "$ID")"

# Fresh worktrees have no seed in their gitignored tmp directory, so resolve the default from the main checkout.
MAIN="$(cd "$(dirname "$(git rev-parse --git-common-dir)")" && pwd -P)"
# The main checkout's own preview — its default id — always gets this port, and no other preview
# takes it: one address that always shows master.
MAIN_PORT=9001
if [ "$REPO" = "$MAIN" ] && [ "$ID" = "$(sanitize "$(basename "$MAIN")")" ]; then IS_MAIN_PREVIEW=1; else IS_MAIN_PREVIEW=0; fi
MASTER_SEED="${TWEB_MASTER_SEED:-seed.json}"
case "$MASTER_SEED" in
  /*) ;;
  *) MASTER_SEED="$MAIN/tmp/$MASTER_SEED" ;;
esac
SECOND_SEED="${TWEB_SECOND_SEED:-}"
case "$SECOND_SEED" in
  ''|/*) ;;
  *) SECOND_SEED="$MAIN/tmp/$SECOND_SEED" ;;
esac

# --share: the ports a proxy publishes with no sign-in in front of them. Whatever runs there is open
# to anyone who has the address, so nothing but --share may take them, and no account goes into it.
SHARE_PORTS="9101 9102 9103"
is_share_port() { case " $SHARE_PORTS " in *" $1 "*) return 0;; esac; return 1; }
if [ "$SHARE" = 1 ]; then
  [ -z "$SECOND_SEED" ] || die "--share puts no account into the page: TWEB_SECOND_SEED has nothing to do there"
  MASTER_SEED=""
fi
# Where a share port is published: tmp/share-hosts of the main checkout, "<port> <url>" lines kept
# on the machine — the address is all it takes to get in.
share_url() { awk -v p="$1" '$1 == p { print $2; exit }' "$MAIN/tmp/share-hosts" 2>/dev/null || true; }
print_url() {
  say "preview: http://localhost:$1"
  if is_share_port "$1"; then say "open to anyone at: $(share_url "$1" | grep . || echo "the address that publishes :$1")"; fi
}

# tmp/previews/<port>/meta    the preview: KEY=value lines, read back without eval
# tmp/previews/<port>/leases/ one file per holder, same format
# tmp/previews/<port>.log     the server's output when it was started --detach
REG="$MAIN/tmp/previews"
mkdir -p "$REG"
LEASE_TTL=$((12 * 3600))

kv() {
  local _line
  [ -f "$1" ] || return 0
  while IFS= read -r _line || [ -n "$_line" ]; do
    case "$_line" in "$2"=*) printf '%s\n' "${_line#*=}"; return 0;; esac
  done <"$1"
  return 0
}
# One `ps` pass covers reg_sync + list/stop/prune instead of spawning `ps` per entry and lease.
# Bash <4 (macOS /bin/bash 3.2) falls back to per-pid `ps`; cache is cleared before mutations and wait loops.
PROC_START_CACHED=0
if [ "${BASH_VERSINFO[0]:-0}" -ge 4 ]; then declare -A PROC_START_MAP=(); fi
proc_cache_load() {
  [ "${BASH_VERSINFO[0]:-0}" -ge 4 ] || return 0
  PROC_START_MAP=()
  local p d1 d2 d3 d4 d5
  while read -r p d1 d2 d3 d4 d5; do
    [[ "$p" =~ ^[0-9]+$ ]] && [ -n "$d5" ] && PROC_START_MAP[$p]="$d1 $d2 $d3 $d4 $d5"
  done < <(LC_ALL=C TZ=UTC0 ps -eo pid=,lstart= 2>/dev/null || true)
  # Only trust the bulk snapshot when our own PID parsed cleanly (handles BSD ps variants).
  if [ -n "${PROC_START_MAP[$$]:-}" ]; then PROC_START_CACHED=1; else PROC_START_CACHED=0; fi
}
proc_cache_clear() { PROC_START_CACHED=0; }
# In C and UTC: lstart follows TZ (and the locale, on macOS), and the --serve
# half of --detach runs in tmux's environment rather than its caller's.
proc_start() {
  if [ "$PROC_START_CACHED" = 1 ]; then
    if [ -n "${PROC_START_MAP[$1]+x}" ]; then
      printf '%s\n' "${PROC_START_MAP[$1]}"
      return 0
    fi
    # Dead PIDs short-circuit without spawning `ps`; newly spawned PIDs fall through to live `ps`.
    [ -d /proc ] && [ ! -d "/proc/$1" ] && return 0
  fi
  LC_ALL=C TZ=UTC0 ps -o lstart= -p "$1" 2>/dev/null | tr -s ' ' | sed 's/^ //;s/ $//' || true
}
# alive, and the same process: the start time tells it from a later one that reused its pid
proc_alive() { [ -n "$1" ] && [ -n "$2" ] && [ "$(proc_start "$1")" = "$2" ]; }
# Read afresh every time: the --serve half of --detach takes the entry over from
# the run that reserved it, so the pid changes once.
entry_alive() { [ -f "$1/meta" ] && proc_alive "$(kv "$1/meta" PID)" "$(kv "$1/meta" PSTART)"; }
proc_args() { ps -ww -o args= -p "$1" 2>/dev/null || true; }
proc_ppid() { ps -o ppid= -p "$1" 2>/dev/null | tr -d ' ' || true; }
proc_cwd() {
  readlink "/proc/$1/cwd" 2>/dev/null ||
    lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' ||
    true
}
tree_pids() { local c; echo "$1"; for c in $(pgrep -P "$1" 2>/dev/null || true); do tree_pids "$c"; done; }
if [ "${BASH_VERSINFO[0]:-0}" -ge 5 ] || { [ "${BASH_VERSINFO[0]:-0}" -eq 4 ] && [ "${BASH_VERSINFO[1]:-0}" -ge 2 ]; }; then
  fmt_time() { printf '%(%b %e %H:%M)T\n' "$1"; }
else
  fmt_time() { date -d "@$1" '+%b %e %H:%M' 2>/dev/null || date -r "$1" '+%b %e %H:%M'; }
fi

port_busy() {
  if command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1
  else ss -Hltn "sport = :$1" 2>/dev/null | grep -q .; fi
}
port_pid() {
  if command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1 || true
  else ss -Hltnp "sport = :$1" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1 || true; fi
}
listening_ports() {
  if command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n.*:\([0-9]*\)$/\1/p'
  else ss -Hltn 2>/dev/null | awk '{print $4}' | sed 's/.*://'; fi |
    awk '$1 >= 9001 && $1 <= 9099' | sort -un || true
}
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
first_free_port() {
  local p
  for p in "$@"; do
    [ -d "$REG/$p" ] || port_busy "$p" || { echo "$p"; return 0; }
  done
  return 0
}

LOCKED=0; MINT_LOCKED=0; MINT_LOCK=""; OWN_ENTRY=""; OWN_LEASE=""; BUILD_PID=""
# Every read-modify-write of the registry happens under this lock; none takes
# longer than a few process lookups, and nothing long-lived is started inside
# one (a child would inherit the flock descriptor and hold the lock).
if command -v flock >/dev/null 2>&1; then
  reg_lock() { exec 9>"$REG/.lock"; flock -w 60 9 || die "the registry lock $REG/.lock was held for a minute"; LOCKED=1; }
  reg_unlock() { flock -u 9; exec 9>&-; LOCKED=0; }
else
  reg_lock() {
    local i owner
    for i in $(seq 1 600); do
      if mkdir "$REG/.lock.d" 2>/dev/null; then echo $$ >"$REG/.lock.d/pid"; LOCKED=1; return 0; fi
      owner=$(cat "$REG/.lock.d/pid" 2>/dev/null || true)
      # A holder killed inside the section leaves the directory behind. It is
      # broken under a second lock, re-reading the owner there: two waiters
      # breaking it at once, the slower would remove the lock the faster took.
      if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null && mkdir "$REG/.lock.break" 2>/dev/null; then
        if [ "$(cat "$REG/.lock.d/pid" 2>/dev/null || true)" = "$owner" ]; then rm -rf "$REG/.lock.d"; fi
        rmdir "$REG/.lock.break"
      fi
      sleep 0.1
    done
    die "the registry lock $REG/.lock.d was held for a minute"
  }
  reg_unlock() { rm -rf "$REG/.lock.d"; LOCKED=0; }
fi

cleanup() {
  # under `set -e` a failed last command of an && list would end the trap early
  set +e
  [ "$MINT_LOCKED" = 1 ] && rmdir "$MINT_LOCK" 2>/dev/null
  [ -n "$BUILD_PID" ] && kill "$BUILD_PID" 2>/dev/null
  if [ -n "$OWN_LEASE" ] && [ -f "$OWN_LEASE" ]; then
    local _d=${OWN_LEASE%/leases/*}
    [ -d "$_d" ] && printf '%s\n' "$(date +%s)" >"$_d/last-held" 2>/dev/null
    rm -f "$OWN_LEASE"
  fi
  if [ -n "$OWN_ENTRY" ] && [ "$(kv "$OWN_ENTRY/meta" PID)" = "$$" ]; then
    [ "$LOCKED" = 1 ] || reg_lock
    [ "$(kv "$OWN_ENTRY/meta" PID)" = "$$" ] && rm -rf "$OWN_ENTRY"
  fi
  [ "$LOCKED" = 1 ] && reg_unlock
  return 0
}
trap cleanup EXIT

# Who is asking. Inside Claude Code that is the session — CLAUDE_PID is its
# process — but only if that process really is our ancestor: a tmux server hands
# the environment it was started with, stale CLAUDE_* included, to every window
# it opens. Anywhere else the shell that ran us is the holder.
find_holder() {
  local p=$$
  if [ -n "${CLAUDE_PID:-}" ] && [ -n "${CLAUDE_CODE_SESSION_ID:-}" ]; then
    while [ -n "$p" ] && [ "$p" -gt 1 ]; do
      if [ "$p" = "$CLAUDE_PID" ]; then
        HOLDER_KEY="claude-$(sanitize "$CLAUDE_CODE_SESSION_ID")"; HOLDER_PID=$CLAUDE_PID
        HOLDER_WHO="Claude Code session $CLAUDE_CODE_SESSION_ID"
        return 0
      fi
      p=$(proc_ppid "$p")
    done
  fi
  if [ -n "${TWEB_PREVIEW_HOLDER:-}" ]; then
    HOLDER_KEY="name-$(sanitize "$TWEB_PREVIEW_HOLDER")"; HOLDER_PID=""; HOLDER_WHO="$TWEB_PREVIEW_HOLDER"
    return 0
  fi
  HOLDER_KEY="pid-$PPID"; HOLDER_PID=$PPID
  HOLDER_WHO="the shell that ran it, pid $PPID: $(proc_args "$PPID" | cut -c1-50)"
}
self_holder() { HOLDER_KEY="pid-$$"; HOLDER_PID=$$; HOLDER_WHO="a foreground run in $REPO (pid $$)"; }

lease_alive() {
  local pid exp
  pid=$(kv "$1" PID)
  if [ -n "$pid" ]; then proc_alive "$pid" "$(kv "$1" PSTART)" || return 1; fi
  exp=$(kv "$1" EXPIRES)
  [ "${exp:-0}" = 0 ] || [ "$exp" -gt "$(date +%s)" ]
}
# $1 = entry dir, $2 = seconds the lease lasts without a renewal (0: while the holder runs)
lease_take() {
  proc_cache_clear
  local f="$1/leases/$HOLDER_KEY" now since exp=0
  now=$(date +%s); since=$(kv "$f" SINCE)
  [ "$2" = 0 ] || exp=$((now + $2))
  mkdir -p "$1/leases"
  local pst=""
  [ -z "$HOLDER_PID" ] || pst=$(proc_start "$HOLDER_PID")
  printf '%s\n' "PID=$HOLDER_PID" "PSTART=$pst" "WHO=$HOLDER_WHO" "SINCE=${since:-$now}" "EXPIRES=$exp" >"$f"
}
lease_note() {
  if [ -n "$HOLDER_PID" ]; then
    say "held for $HOLDER_WHO for 12 h — each run that gets it again renews that — or until it exits"
  else
    say "held for $HOLDER_WHO for 12 h; each run that gets it again renews that"
  fi
  say "let go of it with: bash scripts/start-preview.sh --stop --port $1"
}
holders() {
  local f line exp
  for f in "$1"/leases/*; do
    [ -f "$f" ] && lease_alive "$f" || continue
    line="$(kv "$f" WHO), since $(fmt_time "$(kv "$f" SINCE)")"
    exp=$(kv "$f" EXPIRES)
    [ "${exp:-0}" = 0 ] || line="$line, until $(fmt_time "$exp")"
    [ "$(basename "$f")" = "${HOLDER_KEY:-}" ] && line="$line  <- you"
    echo "$line"
  done
  return 0
}
describe() {
  local d=$1 repo branch label
  repo=$(kv "$d/meta" REPO)
  branch=$(git -C "$repo" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')
  label=$(head -1 "$repo/tmp/preview-label" 2>/dev/null || true)
  printf '%s' "http://localhost:$(kv "$d/meta" PORT)  ${label:+[$label]  }$repo ($branch)  id=$(kv "$d/meta" ID)  $(kv "$d/meta" MODE)"
  [ "$(kv "$d/meta" NO_WORKER)" = 1 ] && printf ' no-worker'
  printf '  since %s' "$(kv "$d/meta" STARTED)"
  port_open "$(kv "$d/meta" PORT)" || printf '  [starting]'
  echo
}
print_holders() {
  local h; h=$(holders "$1")
  if [ -n "$h" ]; then printf '%s\n' "$h" | sed "s/^/${2:-}held by: /"
  else echo "${2:-}held by nobody — any run may --stop it"; fi
}

entry_write() {
  proc_cache_clear
  mkdir -p "$1/leases"
  printf '%s\n' "PID=$$" "PSTART=$(proc_start $$)" "PORT=$PORT" "REPO=$REPO" "ID=$ID" "MODE=$MODE" \
    "NO_WORKER=$NO_WORKER" "MASTER=$MASTER_SEED" "STARTED=$(date '+%b %e %H:%M')" "LOG=$LOG_FILE" >"$1/meta.tmp"
  mv "$1/meta.tmp" "$1/meta"
}

adopt() {
  local port=$1 pid p args top="" root="" rootargs="" cwd id mode=unbundled nw=0 master="$MAIN/tmp/seed.json" m d pst
  pid=$(port_pid "$port"); [ -n "$pid" ] || return 0
  p=$pid
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    args=$(proc_args "$p")
    case "$args" in
      # A tmux server's arguments may name this script, but the server is outside the preview's process tree.
      tmux*|*/tmux\ *) break;;
      *start-preview.sh*) root=$p; rootargs=$args;;
      *vite*|*pnpm*) top=$p;;
      *) break;;
    esac
    p=$(proc_ppid "$p")
  done
  # Often no process names the script any more: in HMR mode it execs into pnpm,
  # and `sh -c` / `bash -c` exec a lone command. The listener still runs the
  # preview config; the id is then taken for the default.
  if [ -z "$root" ]; then
    case "$(proc_args "$pid")" in *vite.preview.config*) root=$top;; *) return 0;; esac
  fi
  cwd=$(proc_cwd "$pid"); [ -n "$cwd" ] || return 0
  id=$(printf '%s\n' "$rootargs" | sed -n 's/.*--id[= ]\([^ ;|&]*\).*/\1/p')
  [ -n "$id" ] || id=$(basename "$cwd")
  case "$(proc_args "$pid")" in
    *' preview '*) case "$rootargs" in *--watch*) mode=watch;; *) mode=static;; esac;;
  esac
  # a dev server's run execs into vite, so only the flag it hands vite is left to see
  case "$(proc_args "$pid")" in *--experimentalBundle*) mode=hmr;; esac
  case "$rootargs" in *--no-worker*) nw=1;; esac
  m=$(printf '%s\n' "$rootargs" | sed -n 's/.*TWEB_MASTER_SEED=\([^ ;|&]*\).*/\1/p')
  case "$m" in '') ;; /*) master=$m;; *) master="$MAIN/tmp/$m";; esac
  proc_cache_clear
  pst=$(proc_start "$root")
  d="$REG/$port"; mkdir -p "$d/leases"
  printf '%s\n' "PID=$root" "PSTART=$pst" "PORT=$port" "REPO=$cwd" "ID=$(sanitize "$id")" "MODE=$mode" \
    "NO_WORKER=$nw" "MASTER=$master" "STARTED=$(date -d "$pst UTC" '+%b %e %H:%M' 2>/dev/null || echo "$pst UTC")" \
    "LOG=" >"$d/meta"
  printf '%s\n' "PID=$root" "PSTART=$pst" "WHO=its own foreground run, pid $root (started outside the registry)" \
    "SINCE=$(date +%s)" "EXPIRES=0" >"$d/leases/pid-$root"
}

read_epoch() {
  local v
  v=$(cat "$1" 2>/dev/null || echo 0)
  [[ "$v" =~ ^[0-9]+$ ]] && echo "$v" || echo 0
}

reg_sync() {
  local d f p exp prev now
  proc_cache_load
  now=$(date +%s)
  for d in "$REG"/[0-9]*/; do
    d=${d%/}; [ -d "$d" ] || continue
    if ! entry_alive "$d"; then rm -rf "$d"; continue; fi
    for f in "$d"/leases/*; do
      [ -f "$f" ] && ! lease_alive "$f" || continue
      exp=$(kv "$f" EXPIRES)
      # Record when the last lease actually lapsed so --prune does not reset idle age when reg_sync removes the file.
      if [ -z "$exp" ] || [ "$exp" = 0 ] || [ "$exp" -gt "$now" ]; then exp=$now; fi
      prev=$(read_epoch "$d/last-held")
      [ "$exp" -le "$prev" ] || printf '%s\n' "$exp" >"$d/last-held"
      rm -f "$f"
    done
  done
  for p in $(listening_ports); do
    [ -d "$REG/$p" ] || adopt "$p"
  done
  return 0
}

find_match() {
  local d score best=-1
  MATCH=""
  for d in "$REG"/[0-9]*/; do
    d=${d%/}; [ -f "$d/meta" ] || continue
    [ "$(kv "$d/meta" REPO)" = "$REPO" ] && [ "$(kv "$d/meta" MODE)" = "$MODE" ] &&
      [ "$(kv "$d/meta" NO_WORKER)" = "$NO_WORKER" ] || continue
    if [ "$ID_GIVEN" = 1 ]; then [ "$(kv "$d/meta" ID)" = "$ID" ] || continue
    else
      [ "$(kv "$d/meta" MASTER)" = "$MASTER_SEED" ] || continue
      # ui-check.mjs --app signs its own browser in there: a person's beside it would log both out
      [ "$(kv "$d/meta" ID)" != "$ID-check" ] || continue
    fi
    score=0
    [ "$(kv "$d/meta" PORT)" = "$PORT" ] && score=2
    [ "$(kv "$d/meta" ID)" = "$ID" ] && score=$((score + 1))
    [ "$score" -gt "$best" ] && { best=$score; MATCH=$d; }
  done
  return 0
}

stop_tree() {
  local pids p i alive
  pids=$(tree_pids "$1")
  # shellcheck disable=SC2086
  kill -TERM $pids 2>/dev/null || true
  for i in $(seq 1 50); do
    alive=""
    for p in $pids; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done
    [ -n "$alive" ] || return 0
    sleep 0.2
  done
  # shellcheck disable=SC2086
  kill -KILL $alive 2>/dev/null || true
}

stop_entry() {
  proc_cache_clear
  local pid
  pid=$(kv "$1/meta" PID)
  # Remove meta before signalling so a foreground preview's EXIT trap does not deadlock on reg_lock we hold.
  rm -f "$1/meta"
  stop_tree "$pid"
  rm -rf "$1"
}

if [ "$ACTION" = list ]; then
  find_holder
  reg_lock; reg_sync; reg_unlock
  n=0
  for d in "$REG"/[0-9]*/; do
    d=${d%/}; [ -f "$d/meta" ] || continue
    n=$((n + 1))
    describe "$d"
    print_holders "$d" '    '
    log=$(kv "$d/meta" LOG); [ -z "$log" ] || echo "    log: $log"
  done
  [ "$n" -gt 0 ] || echo "no previews running"
  for p in $(listening_ports); do
    [ -d "$REG/$p" ] || echo ":$p is taken by something that is not a preview"
  done
  exit 0
fi

if [ "$ACTION" = stop ]; then
  find_holder
  reg_lock; reg_sync
  TARGETS=()
  if [ -n "$PORT" ]; then
    if [ ! -d "$REG/$PORT" ]; then
      if port_busy "$PORT"; then die ":$PORT is not a preview started by this script — leaving it alone"; fi
      die "nothing runs on :$PORT"
    fi
    TARGETS=("$REG/$PORT")
  else
    for d in "$REG"/[0-9]*/; do
      d=${d%/}; [ -f "$d/leases/$HOLDER_KEY" ] && TARGETS+=("$d")
    done
    if [ "${#TARGETS[@]}" = 0 ]; then say "you hold no preview (see --list)"; exit 0; fi
  fi
  RC=0
  for d in "${TARGETS[@]}"; do
    port=$(kv "$d/meta" PORT)
    if [ -f "$d/leases/$HOLDER_KEY" ]; then had=1; else had=0; fi
    rm -f "$d/leases/$HOLDER_KEY"
    if [ -n "$(holders "$d")" ] && [ "$FORCE" = 0 ]; then
      if [ "$had" = 1 ]; then say ":$port — your lease is dropped; it stays up for:"
      else say ":$port is not yours — left running for:"; RC=1; fi
      print_holders "$d" '    '
      continue
    fi
    # Still under the lock: until the port is free, a concurrent run must not
    # adopt the dying server again and hand it out.
    stop_entry "$d"
    say ":$port stopped"
  done
  reg_unlock
  exit "$RC"
fi

if [ "$ACTION" = prune ]; then
  [ -z "$PORT" ] || die "--prune does not take --port (use --stop --port $PORT)"
  mtime_epoch() { stat -c '%Y' "$1" 2>/dev/null || stat -f '%m' "$1" 2>/dev/null || echo 0; }
  reg_lock; reg_sync
  now=$(date +%s)
  cutoff=$((PRUNE_HOURS * 3600))
  pruned=0
  for d in "$REG"/[0-9]*/; do
    d=${d%/}; [ -f "$d/meta" ] || continue
    port=$(kv "$d/meta" PORT)
    [ "$port" != "$MAIN_PORT" ] || continue
    # --share serves an external link with vite.share.config.ts (no activity tracker): stop explicitly via --stop.
    [ "$(kv "$d/meta" MODE)" != share ] || continue
    [ -z "$(holders "$d")" ] || continue
    latest=$(mtime_epoch "$d/meta")
    for ts in "$(read_epoch "$d/last-held")" "$(read_epoch "$d/last-used")"; do
      [ "$ts" -le "$latest" ] || latest=$ts
    done
    repo=$(kv "$d/meta" REPO)
    id=$(kv "$d/meta" ID)
    for probe in "$repo/tmp/preview-dist/$id/.builds"/*.open "$repo/tmp/preview-dist/$id/.builds"/*.kept; do
      [ -e "$probe" ] || continue
      m=$(mtime_epoch "$probe")
      [ "$m" -le "$latest" ] || latest=$m
    done
    idle=$((now - latest))
    if [ "$idle" -ge "$cutoff" ]; then
      stop_entry "$d"
      say ":$port pruned (unheld, idle $((idle / 3600))h)"
      pruned=$((pruned + 1))
    fi
  done
  reg_unlock
  [ "$pruned" -gt 0 ] || say "no unheld previews idle >= ${PRUNE_HOURS}h"
  exit 0
fi

if [ "$LABEL_GIVEN" = 1 ]; then
  LABEL=$(printf '%s' "$LABEL" | tr -s '[:space:]' ' ' | sed 's/^ //;s/ $//')
  [ "$(printf '%s' "$LABEL" | wc -w)" -le 2 ] || die "--label is a word or two about the task, not '$LABEL'"
  mkdir -p "$REPO/tmp"
  if [ -n "$LABEL" ]; then printf '%s\n' "$LABEL" >"$REPO/tmp/preview-label"
  else rm -f "$REPO/tmp/preview-label"; fi
fi

LOG_FILE=""
SEED="$REPO/tmp/preview-sessions/$ID.json"
# * in a folder of its own: an id may end in -2 and name another preview's own seed
SEED_2="$REPO/tmp/preview-sessions/account-2/$ID.json"

if [ "$SERVE" = 1 ]; then
  [ -n "$PORT" ] || die "--serve needs --port"
  LOG_FILE="$REG/$PORT.log"
  reg_lock; entry_write "$REG/$PORT"; reg_unlock
  OWN_ENTRY="$REG/$PORT"
else
  if [ "$DETACH" = 1 ]; then find_holder; else self_holder; fi
  reg_lock; reg_sync; find_match

  if [ -n "$MATCH" ]; then
    port=$(kv "$MATCH/meta" PORT); log=$(kv "$MATCH/meta" LOG)
    [ "$REMINT" = 0 ] || die "--remint: the preview on :$port runs on this id's auth — stop it first"
    # A foreground caller that names its port waits for THAT port (a preview
    # pane does): attaching to another one would leave it waiting forever.
    if [ "$DETACH" = 0 ] && [ -n "$PORT" ] && [ "$PORT" != "$port" ]; then
      say "this checkout's preview already runs, on :$port rather than :$PORT:" >&2
      describe "$MATCH" | sed 's/^/[start-preview]   /' >&2
      die "use that one (--detach hands it out), or give this one its own --id"
    fi
    if [ "$DETACH" = 1 ]; then lease_take "$MATCH" "$LEASE_TTL"
    else lease_take "$MATCH" 0; OWN_LEASE="$MATCH/leases/$HOLDER_KEY"; fi
    reg_unlock
    say "this checkout's preview is already running — reusing it, not starting another"
    [ -z "$PORT" ] || [ "$PORT" = "$port" ] ||
      say "(you asked for :$PORT; it runs on :$port — a separate preview needs its own --id)"
    describe "$MATCH" | sed 's/^/[start-preview]   /'
    print_holders "$MATCH" '[start-preview]   '
    if ! port_open "$port"; then
      say "it is still starting (minting or building) — waiting for it to answer${log:+, log: $log}"
      for i in $(seq 1 900); do
        port_open "$port" && break
        proc_cache_clear
        entry_alive "$MATCH" || die "it died while starting${log:+ — see $log}"
        sleep 1
      done
      port_open "$port" || die "it did not answer within 15 minutes${log:+ — see $log}"
    fi
    print_url "$port"
    if [ "$DETACH" = 1 ]; then lease_note "$port"; exit 0; fi
    say "attached: this run holds it until Ctrl-C"
    while entry_alive "$MATCH"; do sleep 5; done
    say "the preview on :$port has stopped"
    exit 0
  fi

  # Two previews on one id would share its auth and log each other out. A shared one has no auth.
  for d in "$REG"/[0-9]*/; do
    d=${d%/}; [ -f "$d/meta" ] || continue
    [ "$SHARE" = 0 ] && [ "$(kv "$d/meta" MODE)" != share ] || continue
    if [ "$(kv "$d/meta" REPO)" = "$REPO" ] && [ "$(kv "$d/meta" ID)" = "$ID" ]; then
      say "id '$ID' is in use by the preview on :$(kv "$d/meta" PORT) ($(kv "$d/meta" MODE)$([ "$(kv "$d/meta" NO_WORKER)" = 1 ] && echo ', no-worker')), which this request cannot reuse:" >&2
      print_holders "$d" '[start-preview]   ' >&2
      die "a second preview on the same id would share its auth and log both out — use that one, or pass another --id"
    fi
  done

  if [ "$SHARE" = 1 ]; then
    if [ -n "$PORT" ] && ! is_share_port "$PORT"; then die "--share runs on one of the share ports: $SHARE_PORTS"; fi
    CANDIDATES=${PORT:-$SHARE_PORTS}
    # shellcheck disable=SC2086
    PORT=$(first_free_port $CANDIDATES)
    [ -n "$PORT" ] || die "no free share port of $CANDIDATES (see --list)"
  elif [ -n "$PORT" ]; then
    if is_share_port "$PORT"; then die "port $PORT is published with no sign-in in front of it: only --share runs there"; fi
    if [ "$PORT" = "$MAIN_PORT" ] && [ "$IS_MAIN_PREVIEW" = 0 ]; then
      die "port $MAIN_PORT is kept for the main checkout's own preview — pick another port, or none"
    fi
    if [ -d "$REG/$PORT" ]; then
      say "port $PORT is taken by another preview:" >&2
      describe "$REG/$PORT" | sed 's/^/[start-preview]   /' >&2
      die "pick another port, or none"
    fi
    if port_busy "$PORT"; then die "port $PORT is taken by something that is not a preview"; fi
  else
    if [ "$IS_MAIN_PREVIEW" = 1 ]; then
      if [ -d "$REG/$MAIN_PORT" ]; then
        say "warning: :$MAIN_PORT, kept for this preview, is taken by another one — using the next free port:" >&2
        describe "$REG/$MAIN_PORT" | sed 's/^/[start-preview]   /' >&2
        say "to get :$MAIN_PORT back, stop that one and this one, then start this again" >&2
      elif port_busy "$MAIN_PORT"; then
        say "warning: :$MAIN_PORT, kept for this preview, is taken by something that is not a preview — using the next free port" >&2
      else
        PORT=$MAIN_PORT
      fi
    fi
    # shellcheck disable=SC2046
    [ -n "$PORT" ] || PORT=$(first_free_port $(seq $((MAIN_PORT + 1)) 9099))
    [ -n "$PORT" ] || die "no free port in 9001-9099"
  fi

  [ "$DETACH" = 0 ] || LOG_FILE="$REG/$PORT.log"
  entry_write "$REG/$PORT"
  OWN_ENTRY="$REG/$PORT"
  if [ "$DETACH" = 1 ]; then lease_take "$OWN_ENTRY" "$LEASE_TTL"; else lease_take "$OWN_ENTRY" 0; fi
  reg_unlock

  if [ "$DETACH" = 1 ]; then
    : >"$LOG_FILE"
    CMD=(env PATH="$PATH" TWEB_MASTER_SEED="$MASTER_SEED" TWEB_SECOND_SEED="$SECOND_SEED")
    [ -z "${TWEB_PREVIEW_REMOTE:-}" ] || CMD+=(TWEB_PREVIEW_REMOTE="$TWEB_PREVIEW_REMOTE")
    [ -z "${TWEB_PREVIEW_BUILDER_IDLE_MS:-}" ] || CMD+=(TWEB_PREVIEW_BUILDER_IDLE_MS="$TWEB_PREVIEW_BUILDER_IDLE_MS")
    CMD+=(bash "$SCRIPT_REPO/scripts/start-preview.sh" --serve --id "$ID" --port "$PORT")
    [ "$SCRIPT_REPO" = "$REPO" ] || CMD+=(--checkout "$REPO")
    [ "$NO_WORKER" = 0 ] || CMD+=(--no-worker)
    [ "$REMINT" = 0 ] || CMD+=(--remint)
    case "$MODE" in static) CMD+=(--static);; watch) CMD+=(--watch);; unbundled) CMD+=(--unbundled);; share) CMD+=(--share);; esac
    TMUX_NAME=""; CHILD_PID=""
    if command -v tmux >/dev/null 2>&1; then
      # tmux's DEFAULT server, explicitly: a caller nested in another tmux server
      # (TMUX set) would otherwise open the window there, and the preview would
      # live and die with that server.
      TMUX_NAME="preview-$PORT"
      if tmux -L default has-session -t "=$TMUX_NAME" 2>/dev/null; then TMUX_NAME="$TMUX_NAME-$$"; fi
      TMUX_NEW=(tmux -L default new-session -d -s "$TMUX_NAME" -c "$REPO"
        "exec $(printf '%q ' "${CMD[@]}")>>$(printf '%q' "$LOG_FILE") 2>&1")
      # With no default server yet this call forks one, into the caller's
      # cgroup — under systemd that can be a service's, and the server (every
      # preview with it) would die when that service stops. A scope of its own
      # keeps it apart.
      if ! tmux -L default has-session 2>/dev/null && command -v systemd-run >/dev/null 2>&1; then
        systemd-run --user --scope --quiet "${TMUX_NEW[@]}" 2>/dev/null || true
      fi
      tmux -L default has-session -t "=$TMUX_NAME" 2>/dev/null || "${TMUX_NEW[@]}"
    else
      (exec nohup "${CMD[@]}" >>"$LOG_FILE" 2>&1 </dev/null) &
      CHILD_PID=$!
    fi
    child_running() {
      if [ -n "$TMUX_NAME" ]; then tmux -L default has-session -t "=$TMUX_NAME" 2>/dev/null
      else kill -0 "$CHILD_PID" 2>/dev/null; fi
    }
    say "starting a preview of $REPO on :$PORT in the background (log: $LOG_FILE)"
    READY=0
    for i in $(seq 1 4500); do
      pid=$(kv "$OWN_ENTRY/meta" PID); pst=$(kv "$OWN_ENTRY/meta" PSTART)
      if [ -n "$pid" ] && [ "$pid" != "$$" ]; then
        if port_open "$PORT"; then READY=1; break; fi
        if [ $((i % 5)) -eq 1 ]; then proc_alive "$pid" "$pst" || break; fi
      elif [ $((i % 5)) -eq 1 ] && { ! child_running || [ "$i" -gt 300 ]; }; then
        break
      fi
      sleep 0.2
    done
    if [ "$READY" = 0 ]; then
      echo "[start-preview] the preview did not come up — tail of $LOG_FILE:" >&2
      tail -40 "$LOG_FILE" >&2 || true
      reg_lock
      if [ "$(kv "$OWN_ENTRY/meta" PID)" != "$$" ] && ! entry_alive "$OWN_ENTRY"; then rm -rf "$OWN_ENTRY"; fi
      reg_unlock
      exit 1
    fi
    print_url "$PORT"
    [ -z "$TMUX_NAME" ] || say "its window: tmux -L default attach -t $TMUX_NAME"
    lease_note "$PORT"
    exit 0
  fi
fi

# --- serve (a foreground run, or the background half of --detach) -------------
# Invoke local binaries directly when available (skips pnpm startup overhead and avoids pnpm's
# verify-deps-before-run check aborting on a worktree's symlinked node_modules).
bin_cmd() {
  local name=$1
  if [ -x "$REPO/node_modules/.bin/$name" ]; then BIN_CMD=("$REPO/node_modules/.bin/$name")
  elif [ -x "$MAIN/node_modules/.bin/$name" ]; then BIN_CMD=("$MAIN/node_modules/.bin/$name")
  else BIN_CMD=(pnpm --config.verify-deps-before-run=false exec "$name"); fi
}

lock_tag() {
  if command -v sha1sum >/dev/null 2>&1; then printf '%s' "$1" | sha1sum | awk '{print substr($1, 1, 12)}'
  elif command -v shasum >/dev/null 2>&1; then printf '%s' "$1" | shasum | awk '{print substr($1, 1, 12)}'
  else printf '%s' "$1" | cksum | awk '{print $1 "-" $2}'; fi
}

bin_cmd vite
VITE_CMD=("${BIN_CMD[@]}")

if [ "$SHARE" = 1 ]; then
  print_url "$PORT"
  echo "[start-preview] share: the dev server with no account in the page, serving only what the app loads (vite.share.config.ts)"
  # TWEB_PREVIEW keeps it on plain http, which is what the proxy in front speaks; `exec` keeps this
  # pid, the one the registry knows the preview by; --host as below. From the checkout served: the
  # watchers its vite.config.ts starts (lang pack, SCSS types) work in the current directory.
  cd "$REPO"
  exec env TWEB_PREVIEW=1 TWEB_SHARE_PORT="$PORT" TWEB_SHARE_CHECKOUT="$REPO" \
    "${VITE_CMD[@]}" --config "$SCRIPT_REPO/vite.share.config.ts" \
    --host 127.0.0.1 --port "$PORT" --strictPort
fi

mkdir -p "$REPO/tmp/preview-sessions/account-2"
[ "$REMINT" = 1 ] && rm -f "$SEED" "$SEED_2"

mint() {
  [ ! -f "$2" ] || return 0
  if [ ! -f "$1" ]; then
    echo "[start-preview] master seed not found: $1" >&2
    echo "[start-preview] set TWEB_MASTER_SEED or place tmp/seed.json in the main repo" >&2
    exit 1
  fi
  local out_tag use_flock=0 i
  out_tag=$(lock_tag "$2")
  # Per-output lock prevents duplicate writes to the same seed file; serialization of the probe
  # master-key / 777000 login-code window (including with older worktrees) happens inside
  # previewAuth.test.ts via .preview-mint.lock under PREVIEW_MINT_CODE_LOCK_DIR.
  if command -v flock >/dev/null 2>&1; then
    exec 8>"$MAIN/tmp/.preview-mint-out-$out_tag.lock"
    flock -w 180 8 || { exec 8>&-; echo "[start-preview] timed out waiting for mint lock" >&2; exit 1; }
    use_flock=1
  else
    MINT_LOCK="$MAIN/tmp/.preview-mint-out-$out_tag.lock.d"
    for i in $(seq 1 900); do
      if mkdir "$MINT_LOCK" 2>/dev/null; then MINT_LOCKED=1; break; fi
      if [ "$i" = 900 ]; then echo "[start-preview] timed out waiting for mint lock" >&2; exit 1; fi
      sleep 0.2
    done
  fi
  if [ ! -f "$2" ]; then
    echo "[start-preview] minting a fresh authorization: $(basename "$2")..."
    # vitest can exit non-zero on a harmless transport-teardown race even when the
    # test passed; the real success signal is whether the seed file was written.
    bin_cmd vitest
    TG_API_TEST=1 TG_API_PROD_DC=1 TG_API_SEED="$1" PREVIEW_SEED_OUT="$2" PREVIEW_MINT_CODE_LOCK_DIR="$MAIN/tmp" \
      "${BIN_CMD[@]}" run src/tests/api/previewAuth 8>&- || true
  fi
  if [ "$use_flock" = 1 ]; then
    flock -u 8
    exec 8>&-
  else
    rmdir "$MINT_LOCK" 2>/dev/null || true
    MINT_LOCKED=0
  fi
  if [ ! -f "$2" ]; then echo "[start-preview] mint failed — $2 not produced" >&2; exit 1; fi
}
mint "$MASTER_SEED" "$SEED"
[ -z "$SECOND_SEED" ] || mint "$SECOND_SEED" "$SEED_2"

if [ "$UNBUNDLED" = 1 ]; then MODE_TEXT="dev server, module by module + static for remotes";
elif [ "$HMR" = 1 ]; then MODE_TEXT="dev server + static for remotes";
elif [ "$WATCH" = 1 ]; then MODE_TEXT="static + watch";
else MODE_TEXT="static"; fi
echo "[start-preview] id=$ID  port=$PORT  seed=$SEED  no-worker=$NO_WORKER  mode=$MODE_TEXT"
print_url "$PORT"
# `--host 127.0.0.1` pins the bind to IPv4 loopback. Vite's default (`localhost`)
# binds [::1] ONLY on macOS, which made every preview unreachable to anything
# that dialled the IPv4 literal — a proxy in front of it, for one. Keep the flag
# and a preview answers whichever form the caller uses, by name or by literal.
# Still loopback: not exposed to the LAN.
VITE=(env PREVIEW_SEED="$SEED" PREVIEW_SEED_2="${SECOND_SEED:+$SEED_2}" TWEB_PREVIEW=1 TWEB_NO_WORKER="$NO_WORKER"
      "${VITE_CMD[@]}" --config vite.preview.config.ts)

if [ "$HMR" = 1 ]; then
  echo "[start-preview] hot reload on localhost; remote requests get a built bundle unless TWEB_PREVIEW_REMOTE=dev (?static=1 forces it, ?static=0 skips it)"
  VITE+=(--host 127.0.0.1 --port "$PORT" --strictPort)
  # Read as rolldown is loaded, so too late for the config to set. By default it starts ~80 threads on 32 cores, each
  # keeping memory of its own: 4 GB a server, against 2.5 with these, and the bundle comes no sooner.
  [ "$UNBUNDLED" = 1 ] || VITE=(env ROLLDOWN_WORKER_THREADS=4 RAYON_NUM_THREADS=4 MIMALLOC_PURGE_DELAY=0 "${VITE[@]}" --experimentalBundle)
  exec env TWEB_PREVIEW_STATIC_DIR="$REPO/tmp/preview-dist/$ID" "${VITE[@]}"
fi

echo "[start-preview] no hot reload here: re-run with --watch to rebuild on edit, or --hmr for the dev server"
OUT="$REPO/tmp/preview-dist/$ID"
mkdir -p "$OUT"

if [ "$WATCH" = 1 ]; then
  LOG="$REPO/tmp/preview-dist/$ID.build.log"
  # A watched build writes into $OUT/.staging and is moved into $OUT once it is
  # all on disk, beside the builds before it: a phone that loaded index.html
  # seconds ago is still pulling their chunks (vite.preview.config.ts).
  "${VITE[@]}" build --outDir "$OUT" --watch >"$LOG" 2>&1 &
  BUILD_PID=$!
  echo "[start-preview] building (watch) -> $OUT   log: $LOG"
  for i in $(seq 1 3000); do
    if grep -q 'built in' "$LOG" 2>/dev/null; then break; fi
    if ! kill -0 "$BUILD_PID" 2>/dev/null; then
      echo "[start-preview] build failed — tail of $LOG:" >&2; tail -30 "$LOG" >&2; exit 1
    fi
    if [ "$i" = 3000 ]; then echo "[start-preview] build timed out — see $LOG" >&2; exit 1; fi
    sleep 0.2
  done
  echo "[start-preview] first build done — every rebuild reloads the open pages (?autoreload=0 keeps a tab as it is)"
else
  echo "[start-preview] building -> $OUT"
  "${VITE[@]}" build --outDir "$OUT"
fi

# The build does NOT copy public/ (build.copyPublicDir is false: the production
# deploy target IS public/, which carries its own copy). The dev server serves it
# as Vite's publicDir, and `node server.js --dist` layers it under dist/ — a bare
# `vite preview` would serve neither, and the app would boot without its 38 MB of
# runtime assets (chat pattern, fonts, tgs, emoji). Symlink, don't copy: per-id
# copies of the same 38 MB add up, and sirv resolves through the link. Instant View's
# HTML embeds load public/embed.html (components/telegramWebView.ts), and dictation's
# engine public/tinyasr-engine.html (lib/dictation/tinyasr/engineFrameDocument.ts), which no build emits.
ln -sfn "$REPO/public/assets" "$OUT/assets"
ln -sfn "$REPO/public/embed.html" "$OUT/embed.html"
ln -sfn "$REPO/public/tinyasr-engine.html" "$OUT/tinyasr-engine.html"

"${VITE[@]}" preview --outDir "$OUT" --host 127.0.0.1 --port "$PORT" --strictPort

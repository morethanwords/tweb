#!/bin/bash
#
# One queue for the heavy test runs of every checkout on this machine.
#
# A Playwright suite takes 75% of the CPUs and a full vitest run about as many
# forks: sized for a machine that runs one of them at a time. When several
# agents run suites at once, one per worktree, the CPU is oversubscribed a few
# times over, every test runs that much slower, and the runs fail on their own
# timeouts — a retry only adds to the load. So a heavy run first takes its
# workers out of one budget for the whole machine (90% of the CPUs: a full run
# and a narrowed one beside it) and waits until they are free: the runs go one
# after another, each at full speed.
#
# A budget held is not a machine busy, though: a full run keeps its workers for
# its whole life, and spends much of it waiting on animations and timers, or on
# a few slow tests at its end, with most of the CPUs idle. (A full test:popups
# here, 2026-12: 14 minutes, the first 4 with 1-4 of 32 CPUs idle and a load of
# 70-110, the other 10 with 12-21 idle.) So a small run — of at most
# TWEB_TEST_QUEUE_NARROWED workers, what a narrowed run gets — may start beside
# the budget, out of turn, while the machine is measured idle: see "Beside the
# budget" below.
#
# The runs join on their own (scripts/testQueue.ts): a Playwright run waits in
# its config's globalSetup for the workers it resolved to, a full vitest run
# while vite.config.ts loads. So `pnpm test:popups`, a bare `playwright test -c
# …` and a full `vitest run` all queue — `pnpm test` too, when it runs without a
# terminal as an agent's does; in a terminal it is a watch session and does not.
# A vitest run of a few files does not queue, it is cheap. A Playwright run
# narrowed to some files or tests gets at most 4 workers
# (TWEB_TEST_QUEUE_NARROWED) unless --workers says otherwise, so a few of them
# share the machine. The queue is off on CI, on machines without flock(1)
# (macOS), and with TWEB_TEST_QUEUE=0.
#
# A Playwright run's servers are up before it asks for its turn: Playwright
# starts its webServers before the globalSetup that waits. So the ~25 s the
# sandbox suites' server takes to build its bundle are never spent holding
# workers — but a waiting run keeps that server (6-7 GB) for as long as it waits.
#
# How the runs agree on the order, with no daemon:
#   * The queue is a directory, tmp/test-queue/ of the main checkout, shared by
#     every worktree (TWEB_TEST_QUEUE_DIR sets another, for trying the queue
#     out; the tests also make up the machine's /proc and /sys under
#     TWEB_TEST_QUEUE_ROOT). A run has one ticket file there: its number, how
#     many workers it needs, what it is, and whether it waits or runs.
#   * A small holder process keeps the ticket locked (flock) for exactly as long
#     as the run lives. The kernel drops the lock when the holder dies, so a
#     ticket nobody holds belongs to a run that is gone — finished, crashed,
#     killed — and whoever looks next deletes it. A dead run never keeps its
#     place.
#   * Every read or change of the queue happens under one lock (.lock), and the
#     numbers come from a counter under it: no two runs get the same number, and
#     no two decide at once that it is their turn.
#   * A run starts when it is the lowest-numbered waiting ticket and its workers
#     fit in what the running ones leave. Strictly in order — but for the small
#     runs beside the budget, below: quick runs never overtake a big one in the
#     budget, so a full sweep is not starved.
#   * A run started with TWEB_TEST_QUEUE_PRIORITY=1 — the full vitest run of a
#     release build (build.js) — goes ahead of every waiting run, never ahead of
#     a running one: it is next as soon as they leave its workers free. It takes
#     a number below every ticket in the queue, so the script of every checkout,
#     whatever its version, puts it first.
#
# Beside the budget (backfill). A waiting run of at most NARROWED workers starts
# out of turn, its ticket marked BACKFILL=yes, when all of these hold:
#   * the run at the head of the queue cannot start anyway: the runs in the
#     budget leave it too few workers. A head that could start is never delayed
#     by a run that has not started yet. A head whose checkout counts another
#     budget (its ticket's OWN_BUDGET) keeps every run in turn: its slack is
#     not this one's to tell. So does a head of an older copy, whose ticket
#     names no budget, for a checkout that counts one other than the machine's
#     default;
#   * no priority run waits, and no small run ahead of this one waits to start
#     beside the budget too (they go in order among themselves);
#   * fewer than TWEB_TEST_QUEUE_BACKFILL (2) runs are beside the budget already,
#     and the workers beside it, this run's with them, stay within a slack: the
#     CPUs the budget leaves, 10% (TWEB_TEST_QUEUE_SLACK may take fewer) — never
#     more workers than CPUs, and never a worker of the budget's own — nor, all
#     the runs counted, more than the machine's CPUs (a checkout of a bigger
#     budget may have taken more). A run is small by the workers it asked for:
#     one that asked for more than the budget holds less than it runs, so it
#     never goes beside it;
#   * the CPUs, averaged over the last 6 s of /proc/stat, have two CPUs idle for
#     each of this run's workers, plus a margin of an eighth of the CPUs, and
#     /proc/meminfo has a GiB for each of its browsers available above a floor of
#     15% of the memory. (A narrowed test:popups of 4 workers took 8-9 CPUs here,
#     its servers with it — up before it waits, see above. A full run's busy
#     phase never has a 6 s lull of that much; its idle tail has it all along.)
#     A run started in the last 30 s does not show its load yet, so its workers
#     count as taken too. The memory available is also what the limits of the
#     run's cgroup and those above it leave (cgroup v2). A run that may use
#     fewer CPUs than /proc/stat lists (an affinity or a cpuset in its
#     /proc/<pid>/status, a cgroup's cpu.max) never goes beside the budget: the
#     idle ones may not be its.
# A run beside the budget does not count against it: when the runs in the
# budget leave, the head starts at once, the runs beside it within the slack
# (all the workers out within the machine's CPUs).
# That is why the head never starves — no new run goes beside it once the head
# could start, and those already there fit in the slack. A copy of this script
# from before the backfill counts them as runs in the budget, so its head waits
# for them to end too: a few minutes at most, as they are small.
#
# The tickets are lines of KEY=value; a field this script added is a line at the
# end that an older copy of it skips: BACKFILL=can (waiting, may start beside
# the budget), BACKFILL=yes (started beside it), OWN_BUDGET (the budget of the
# copy that made it: no run goes beside the budget ahead of a head of another).
#
# Usage:
#   bash scripts/test-queue.sh       what runs and what waits, in order
# The runs call it themselves:
#   bash scripts/test-queue.sh hold <id> <run-pid> <workers> <label>
#   bash scripts/test-queue.sh wait <id> <run-pid>    (prints the workers granted)
#   bash scripts/test-queue.sh limits                 (prints the budget and NARROWED)
#
# TWEB_TEST_QUEUE_BUDGET sets the budget: workers for the whole machine.
# TWEB_TEST_QUEUE_BACKFILL=0 turns the backfill off for the runs this copy starts.
#
set -uo pipefail

die() { echo "[test-queue] $*" >&2; exit 2; }
command -v flock >/dev/null || die "flock(1) is not installed"
if [ -n "${TWEB_TEST_QUEUE_DIR:-}" ]; then
  Q=$TWEB_TEST_QUEUE_DIR
else
  COMMON=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || die "not inside a git checkout"
  Q="$(dirname "$COMMON")/tmp/test-queue"
fi
mkdir -p "$Q" || die "cannot create $Q"
# /proc and the cgroup mount — of a machine the tests make up, under TWEB_TEST_QUEUE_ROOT
ROOT=${TWEB_TEST_QUEUE_ROOT:-} PROC=${TWEB_TEST_QUEUE_ROOT:-}/proc
# whose CPUs and cgroup count: the run's, once wait_turn() knows its pid — it may be moved while it waits
WHO=self
# $1 = the count $2 from the environment, in decimal (08 is 8), or $3 when $2 is not one
count() { if [[ ${2:-} =~ ^[0-9]+$ ]]; then printf -v "$1" '%d' $((10#$2)); else printf -v "$1" '%s' "$3"; fi; }
# The budget counts nproc's CPUs, as it always has (OMP_NUM_THREADS sways it); what goes beside the budget counts
# the machine's own, those /proc/stat lists.
CPUS=$(nproc)
NCPU=0
while read -r k _; do [[ $k != cpu[0-9]* ]] || NCPU=$((NCPU + 1)); done 2>/dev/null <"$PROC/stat"
[ "$NCPU" -gt 0 ] || NCPU=$CPUS
count BUDGET "${TWEB_TEST_QUEUE_BUDGET:-}" $(( CPUS * 9 / 10 ))
[ "$BUDGET" -ge 1 ] || BUDGET=1
count NARROWED "${TWEB_TEST_QUEUE_NARROWED:-}" 4
[ "$NARROWED" -ge 1 ] || NARROWED=4
# runs beside the budget at once, and the workers they may take past it
count BACKFILL_MAX "${TWEB_TEST_QUEUE_BACKFILL:-}" 2
# the CPUs the budget leaves: TWEB_TEST_QUEUE_SLACK may take fewer, never more
SLACK=$(( NCPU - BUDGET ))
[ "$SLACK" -ge 0 ] || SLACK=0
count SLACK_ASKED "${TWEB_TEST_QUEUE_SLACK:-}" "$SLACK"
[ "$SLACK_ASKED" -gt "$SLACK" ] || SLACK=$SLACK_ASKED
# what a worker of a run beside the budget is taken to need, see "Beside the budget" above
CPU_PER_WORKER10=20 # tenths of a CPU
MEM_PER_WORKER=1024 # MiB
WINDOW=6            # seconds of CPU time the idle CPUs are averaged over
RAMP=30             # seconds a run that started takes to show its load
POLL=${TWEB_TEST_QUEUE_POLL:-2}

# Every queue operation is short, so a lock held this long belongs to a stopped process (Ctrl-Z): give up
# instead of hanging every run on the machine — the run then goes without the queue.
lock() { exec 9>>"$Q/.lock" && flock -w 30 9; }
unlock() { exec 9>&-; }
tick() { printf -v NOW '%(%s)T' -1; }
# AGE = how long ago $1 (epoch seconds) was
age() { local s=$(( NOW - $1 )); printf -v AGE '%dm%02ds' $((s / 60)) $((s % 60)); }

# a ticket's fields as a new one has them
fresh() { NEED=1 LABEL='?' CHECKOUT='?' SINCE=$NOW STATE=waiting STARTED='' PRIORITY='' BACKFILL='' OWN_BUDGET=''; }

# A ticket's fields into globals, and DESC = "#12 popups · rtl, 12 workers". Builtins only: every waiting
# run reads the whole queue every 2 s, on a machine that is short of CPU by definition.
load() {
  local k v
  fresh
  while IFS='=' read -r k v; do
    case $k in NEED|LABEL|CHECKOUT|SINCE|STATE|STARTED|PRIORITY|BACKFILL|OWN_BUDGET) printf -v "$k" '%s' "$v" ;; esac
  done <"$1"
  NUM=${1##*/t-}; NUM=$((10#${NUM%%-*}))
  local s=s; [ "$NEED" != 1 ] || s=''
  printf -v DESC '#%d %s · %s, %s worker%s' "$NUM" "$LABEL" "$CHECKOUT" "$NEED" "$s"
  [ -z "$PRIORITY" ] || DESC+=', priority'
  [ "$BACKFILL" != yes ] || DESC+=', beside the budget'
}
# the loaded fields back into ticket $1 — in place: the holder's lock is on this very file. The fields an older
# copy of this script does not know go last.
store() {
  printf '%s\n' "NEED=$NEED" "LABEL=$LABEL" "CHECKOUT=$CHECKOUT" "SINCE=$SINCE" "STATE=$STATE" ${STARTED:+"STARTED=$STARTED"} ${PRIORITY:+"PRIORITY=$PRIORITY"} ${BACKFILL:+"BACKFILL=$BACKFILL"} ${OWN_BUDGET:+"OWN_BUDGET=$OWN_BUDGET"} >"$1"
}

# The loaded ticket, a running one, counted: its workers into RESERVED (in the budget) or FILLED (beside it,
# FILLED_RUNS runs), and AGE = how long it has run.
count_running() {
  if [ "$BACKFILL" = yes ]; then
    FILLED=$(( FILLED + NEED )) FILLED_RUNS=$(( FILLED_RUNS + 1 ))
  else
    RESERVED=$(( RESERVED + NEED ))
  fi
  age "${STARTED:-$NOW}"
}

# Delete the tickets whose holder is gone. Under the lock.
reap() {
  local t
  for t in "$Q"/t-*; do
    [ -e "$t" ] && flock -n "$t" true 2>/dev/null && rm -f "$t"
  done
}

hold() {
  local id=$1 pid=$2 top branch seq n x t low=''
  tick
  fresh
  NEED=$3 LABEL=$4 OWN_BUDGET=$BUDGET
  [ "${TWEB_TEST_QUEUE_PRIORITY:-}" != 1 ] || PRIORITY=1
  [ "$NEED" -ge 1 ] 2>/dev/null || NEED=1
  # Small enough to go beside the budget: by the workers the run asked for — none past the budget, which would
  # cut them to what it holds while the run runs them all (--workers) — and few enough for the slack.
  [ "$NEED" -gt "$NARROWED" ] || [ "$NEED" -gt "$SLACK" ] || [ "$NEED" -gt "$BUDGET" ] || [ "$BACKFILL_MAX" = 0 ] ||
    [ -n "$PRIORITY" ] || BACKFILL=can
  [ "$NEED" -le "$BUDGET" ] || NEED=$BUDGET
  top=$(git rev-parse --show-toplevel 2>/dev/null); CHECKOUT=${top##*/}
  branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)
  [ -z "$branch" ] || [ "$branch" = "$CHECKOUT" ] || CHECKOUT="$CHECKOUT ($branch)"
  lock || exit 1
  seq=$(cat "$Q/seq" 2>/dev/null)
  [[ $seq =~ ^[0-9]+$ ]] || seq=0
  # never below a ticket still in the queue, should the counter have been deleted under it
  for x in "$Q"/t-*; do
    [ -e "$x" ] || continue
    n=${x##*/t-}; n=$((10#${n%%-*}))
    [ "$n" -le "$seq" ] || seq=$n
    [ -n "$low" ] && [ "$low" -le "$n" ] || low=$n
  done
  seq=$((seq + 1))
  echo "$seq" >"$Q/seq"
  # a priority run, below every ticket: the queue goes by the numbers, here and in the older copies of this
  # script in the other checkouts alike
  [ -z "$PRIORITY" ] || [ "${low:-0}" -lt 1 ] || seq=$((low - 1))
  printf -v t '%s/t-%08d-%s' "$Q" "$seq" "$id"
  store "$t"
  # Taken before the queue lock is dropped, so nobody ever sees this ticket unheld while the run lives.
  exec 8<"$t"
  flock -n 8 || { rm -f "$t"; exit 1; }
  unlock
  # without fd 8: the lock must go with this process, not with a tail that outlives a killed holder
  tail --pid="$pid" -f /dev/null 8<&- 2>/dev/null
  lock && rm -f "$t"
}

# IDLE10 = the idle CPUs, in tenths, over the last WINDOW seconds of /proc/stat; -1 until it has a sample that
# old. Called once a poll: the samples are kept in SAMPLE_T (all the CPU time) and SAMPLE_I (the idle part),
# oldest first, back to the newest one a window old. The time is the counters' own — 100 ticks a second a CPU.
SAMPLE_T=() SAMPLE_I=() SAMPLE_W=0
sample() {
  local k u n s i w q sq st total idle span
  IDLE10=-1
  read -r k u n s i w q sq st _ 2>/dev/null <"$PROC/stat" && [ "$k" = cpu ] || return
  # iowait is not idle: those CPUs wait on a disk under load, which a run beside the budget would only add to
  total=$((u + n + s + i + w + q + sq + st)) idle=$i
  # Linux may count iowait backwards now and then, which would shrink the time measured: measured anew
  if [ "$w" -lt "$SAMPLE_W" ]; then SAMPLE_T=() SAMPLE_I=(); fi
  SAMPLE_W=$w
  SAMPLE_T+=("$total"); SAMPLE_I+=("$idle")
  span=$((WINDOW * 100 * NCPU))
  while [ ${#SAMPLE_T[@]} -gt 2 ] && [ $((total - SAMPLE_T[1])) -ge "$span" ]; do
    SAMPLE_T=("${SAMPLE_T[@]:1}"); SAMPLE_I=("${SAMPLE_I[@]:1}")
  done
  # a sample from before a pause of this run (the lock, a stopped process) would average the pause in: measured anew
  if [ $((total - SAMPLE_T[0])) -gt $((2 * span)) ]; then
    SAMPLE_T=("$total") SAMPLE_I=("$idle")
    return
  fi
  [ $((total - SAMPLE_T[0])) -ge "$span" ] || return
  IDLE10=$(( (idle - SAMPLE_I[0]) * NCPU * 10 / (total - SAMPLE_T[0]) ))
}

# CG_DIR = this process's cgroup v2 directory, found through the mount table — a hybrid host mounts the hierarchy
# at /sys/fs/cgroup/unified, a container's mount may start below the root /proc/self/cgroup counts from — and
# CG_TOP, the mount's own directory; empty when there is none. Found again when the process has moved to another
# cgroup (CG_REL, its path in /proc/self/cgroup), or its directory is gone.
CG_REL=-
cgroup_dir() {
  local line rel='' f root point best=''
  local -a m
  while IFS= read -r line; do [[ $line != 0::/* ]] || { rel=${line#0::}; break; }; done 2>/dev/null <"$PROC/$WHO/cgroup"
  # A membership not to be read, or one outside what this process sees of the hierarchy (0::/..): a cgroup not
  # found, whose limits are not taken for none — unlike no cgroup v2 at all (no 0:: line).
  [ -r "$PROC/$WHO/cgroup" ] || rel='?'
  case $rel/ in */../*) rel='?' ;; esac
  # found already, and still there
  [ "$rel" != "$CG_REL" ] || [ -z "$CG_DIR" ] || [ ! -d "$CG_DIR" ] || return 0
  CG_REL=$rel CG_DIR='' CG_TOP=''
  [ -n "$rel" ] || return 0
  # mountinfo: id, parent, device, the mount's root, its mount point, options, optional fields, -, type, …; the
  # paths with their spaces and backslashes escaped (\040). Of the mounts that hold the cgroup, the one of the
  # shallowest root shows the most of the limits above it.
  while read -ra m; do
    for (( f = 6; f < ${#m[@]}; ++f )); do [ "${m[f]}" != - ] || break; done
    [ "${m[f + 1]:-}" = cgroup2 ] || continue
    printf -v root '%b' "${m[3]%/}"; printf -v point '%b' "${m[4]%/}"
    [[ $rel/ == "$root"/* ]] && [ -d "$ROOT$point" ] || continue
    [ -z "$CG_TOP" ] || [ ${#root} -lt ${#best} ] || continue
    best=$root CG_TOP=$ROOT$point
  done 2>/dev/null <"$PROC/$WHO/mountinfo"
  [ -z "$CG_TOP" ] || { CG_DIR=$CG_TOP${rel#"$best"}; CG_DIR=${CG_DIR%/}; }
  # A mount of a subtree only (no cgroup namespace of its own) hides the limits above it: not found either.
  [ -z "$best" ] || CG_DIR=''
  # a directory that is not there is a cgroup not found: its limits are not taken for none
  [ -d "$CG_DIR" ] || CG_DIR=''
  return 0
}

# The limits of this process's cgroup and of those above it, up to the mount's root (cgroup v2): CG_MEM = the
# least memory they leave before a kill (memory.max) or throttling (memory.high), MiB, CG_CPUS = the fewest CPUs a
# quota of theirs gives; -1 for none. CG_UNREAD = 1 when a limit is there but cannot be read: not taken for none.
cgroup_limits() {
  local path max cur f
  CG_MEM=-1 CG_CPUS=-1 CG_UNREAD=0
  cgroup_dir
  path=$CG_DIR
  [ -n "$path" ] || return
  while :; do
    # a directory this process may not look into hides whatever limits it has
    [ -x "$path" ] || CG_UNREAD=1
    # memory.max kills past it, memory.high throttles: either is the end of the room
    for f in memory.max memory.high; do
      [ -e "$path/$f" ] || continue
      read -r max 2>/dev/null <"$path/$f" || { CG_UNREAD=1; continue; }
      [ "$max" != max ] || continue
      read -r cur 2>/dev/null <"$path/memory.current" || { CG_UNREAD=1; continue; }
      cur=$(( (max - cur) / 1048576 )); [ "$cur" -ge 0 ] || cur=0
      [ "$CG_MEM" -ge 0 ] && [ "$CG_MEM" -le "$cur" ] || CG_MEM=$cur
    done
    if [ -e "$path/cpu.max" ]; then
      if ! read -r max cur 2>/dev/null <"$path/cpu.max"; then
        CG_UNREAD=1
      elif [ "$max" != max ] && [ "${cur:-0}" -gt 0 ]; then
        max=$(( max / cur )); [ "$CG_CPUS" -ge 0 ] && [ "$CG_CPUS" -le "$max" ] || CG_CPUS=$max
      fi
    fi
    [[ $path == "$CG_TOP"/* ]] || break
    path=${path%/*}
  done
}

# Whether this process — and the run it stands for, whose processes it shares the CPUs and the cgroup with — may
# use fewer CPUs than /proc/stat counts: an affinity or a cpuset (Cpus_allowed_list), a cgroup's quota. The idle
# CPUs measured are then not its, so it never goes beside the budget. WHY says how. Asked at every poll: a waiting
# run may be moved, or its quota lowered.
confined() {
  local k v r list='' allowed=0
  local -a ranges
  while read -r k v; do [ "$k" != Cpus_allowed_list: ] || { list=$v; break; }; done 2>/dev/null <"$PROC/$WHO/status"
  IFS=, read -ra ranges <<<"$list"
  for r in "${ranges[@]}"; do allowed=$(( allowed + ${r#*-} - ${r%-*} + 1 )); done
  cgroup_limits
  if [ "$allowed" -lt "$NCPU" ]; then
    WHY="it may run on $allowed of the $NCPU CPUs"
  elif [ -n "$CG_REL" ] && { [ -z "$CG_DIR" ] || [ "$CG_UNREAD" = 1 ]; }; then
    # in a cgroup v2 whose directory no mount shows (a namespace of its own over its parent's mount), or one with a
    # limit it cannot read: its limits are not taken for none
    WHY="its cgroup's limits cannot be read"
  elif [ "$CG_CPUS" -ge 0 ] && [ "$CG_CPUS" -lt "$NCPU" ]; then
    WHY="its cgroup's quota gives it $CG_CPUS of the $NCPU CPUs"
  else
    return 1
  fi
}

# MEM_AVAIL and MEM_TOTAL, MiB, from /proc/meminfo; MEM_AVAIL no more than the memory limits of this process's
# cgroups leave: a container's or a scope's limit comes long before the machine's. With `known`, the limits
# cgroup_limits() read last: one decision weighs the CPUs and the memory of one reading.
memory() {
  local k v
  MEM_AVAIL=0 MEM_TOTAL=0
  [ -r "$PROC/meminfo" ] || return
  while read -r k v _; do
    case $k in
      MemTotal:) MEM_TOTAL=$((v / 1024)) ;;
      MemAvailable:) MEM_AVAIL=$((v / 1024)); break ;;
    esac
  done <"$PROC/meminfo"
  [ "${1:-}" = known ] || cgroup_limits
  [ "$CG_MEM" -lt 0 ] || [ "$CG_MEM" -ge "$MEM_AVAIL" ] || MEM_AVAIL=$CG_MEM
}

# Whether a run of the budget $1 may go beside the budget ahead of the run at the head of the queue: when the head
# counts the same budget — or, its ticket made by an older copy, which names none, what such a copy counts: 3/4 of
# the CPUs, the default before it was 9/10.
head_admits() {
  if [ -n "$first_budget" ]; then [ "$1" = "$first_budget" ]; else [ "$1" = $(( NCPU * 3 / 4 )) ]; fi
}

# Whether the loaded ticket may start beside the budget, out of turn, with the queue as wait_turn() counted it;
# if not, WHY says why. Under the lock.
backfill_ok() {
  local cpus mem
  WHY=''
  if confined; then
    # it waits in its turn from now on, and holds no one up
    BACKFILL=''
    store "$t"
  elif [ -n "$prio" ]; then
    WHY="a priority run, #$prio, waits"
  elif [ -n "$filler" ]; then
    WHY="#$filler, ahead of it, goes beside the budget first"
  elif [ "$first" != "$t" ] && ! head_admits "$BUDGET"; then
    # Of another budget, the head would count another slack: what this run takes of this one's might keep it
    # waiting once it could start. Of the same budget, the slack leaves it its CPUs.
    WHY="the run at the head of the queue counts a budget of $first_budget, this checkout $BUDGET"
    [ -n "$first_budget" ] || WHY="an older copy of this script made the head's ticket, and this checkout counts a budget of its own"
  elif [ "$first" != "$t" ] && [ $((RESERVED + (first_need < BUDGET ? first_need : BUDGET))) -le "$BUDGET" ]; then
    WHY="the run at the head of the queue can start"
  elif [ "$FILLED_RUNS" -ge "$BACKFILL_MAX" ]; then
    WHY="$FILLED_RUNS runs are beside the budget already"
  elif [ $((FILLED + NEED)) -gt "$SLACK" ]; then
    # never more than the slack, not even out of the budget's free workers: the head would wait for them
    WHY="the slack of $SLACK workers past the budget is taken"
  elif [ $((RESERVED + FILLED + NEED)) -gt "$NCPU" ]; then
    # a checkout of a bigger budget may have taken more of the machine than this one's leaves
    WHY="all $NCPU CPUs are given out"
  elif [ "$IDLE10" -lt 0 ]; then
    WHY="the CPUs are being measured"
  else
    # the workers of this run and of those that started too recently to show their load, plus a margin
    cpus=$(( (NEED + ramp) * CPU_PER_WORKER10 + NCPU * 10 / 8 ))
    # the cgroup as confined() read it, at the start of this decision
    memory known
    mem=$(( MEM_TOTAL * 15 / 100 + (NEED + ramp) * MEM_PER_WORKER ))
    if [ "$IDLE10" -lt "$cpus" ]; then
      WHY="$((IDLE10 / 10)) of $NCPU CPUs are idle, it needs $(( (cpus + 9) / 10 ))"
    elif [ "$MEM_AVAIL" -lt "$mem" ]; then
      WHY="$((MEM_AVAIL / 1024)) GiB of memory are available, it needs $(( (mem + 1023) / 1024 ))"
    fi
  fi
  [ -z "$WHY" ]
}

wait_turn() {
  local id=$1 pid=$2 start t x first first_need first_budget first_num ramp prio filler how seen=0 key said="" said_at=0
  local -a ahead keys cand_num cand_need cand_budget
  tick; start=$NOW
  WHO=$pid
  while kill -0 "$pid" 2>/dev/null; do
    lock || die "the queue's lock has been held for 30 s"
    # after the lock, which may have kept this run waiting: the idle CPUs as they are now
    sample
    reap
    tick
    t=""; for x in "$Q"/t-*-"$id"; do [ -e "$x" ] && t=$x; done
    if [ -z "$t" ]; then
      unlock
      [ "$seen" = 0 ] || die "this run's ticket is gone: its holder died"
      [ $(( NOW - start )) -lt 60 ] || die "the holder never put this run in the queue"
      sleep 0.2; continue
    fi
    seen=1; RESERVED=0 FILLED=0 FILLED_RUNS=0 ramp=0 first="" first_need=0 first_budget="" first_num="" prio="" filler=""
    ahead=(); keys=(); cand_num=(); cand_need=(); cand_budget=()
    for x in "$Q"/t-*; do
      [ -e "$x" ] || continue
      load "$x"
      if [ "$STATE" = running ]; then
        count_running
        [ $(( NOW - ${STARTED:-0} )) -ge "$RAMP" ] || ramp=$(( ramp + NEED ))
        ahead+=("running $DESC — for $AGE"); keys+=("r$NUM")
      else
        [ -n "$first" ] || { first=$x; first_need=$NEED; first_budget=$OWN_BUDGET; first_num=$NUM; }
        [ "$x" = "$t" ] || [ -z "$PRIORITY" ] || prio=$NUM
        if [[ "$x" < "$t" ]]; then
          ahead+=("waiting $DESC"); keys+=("w$NUM")
          [ "$BACKFILL" != can ] || { cand_num+=("$NUM"); cand_need+=("$NEED"); cand_budget+=("$OWN_BUDGET"); }
        fi
      fi
    done
    # The first small run ahead that may go beside the budget: in what is left of the slack and of the machine's
    # CPUs, and of the budget the head counts (unless it is the head) — one that cannot holds the others up no more.
    for x in "${!cand_num[@]}"; do
      [ $(( FILLED + cand_need[x] )) -le "$SLACK" ] && [ $(( RESERVED + FILLED + cand_need[x] )) -le "$NCPU" ] || continue
      [ "$first_num" = "${cand_num[x]}" ] || head_admits "${cand_budget[x]:-$BUDGET}" || continue
      filler=${cand_num[x]}
      break
    done
    load "$t"
    how=''
    # In its turn: by the budget, as ever — and, while runs are beside it, within the machine's CPUs. (Only then:
    # a budget set past the CPUs must still let its runs start.)
    if [ "$first" = "$t" ] && [ $(( RESERVED + NEED )) -le "$BUDGET" ] &&
      { [ "$FILLED" = 0 ] || [ $(( RESERVED + FILLED + NEED )) -le "$NCPU" ]; }; then
      how=turn BACKFILL=''
    elif [ "$BACKFILL" = can ] && backfill_ok; then
      how=backfill BACKFILL=yes
    fi
    if [ -n "$how" ]; then
      STATE=running STARTED=$NOW
      store "$t"
      unlock
      age "$start"
      if [ "$how" = backfill ]; then
        echo "[test-queue] $DESC starts beside the budget after waiting $AGE: $((IDLE10 / 10)) of $NCPU CPUs are idle, $((MEM_AVAIL / 1024)) GiB of memory available" >&2
      elif [ -n "$said" ]; then
        echo "[test-queue] $DESC starts after waiting $AGE" >&2
      fi
      echo "$NEED"
      return 0
    fi
    unlock
    # said again when the queue ahead changes, or why this run cannot go beside the budget (its numbers aside)
    key="${keys[*]}"
    [ "$BACKFILL" != can ] || key+=" ${WHY//[0-9]/}"
    if [ "$key" != "$said" ] || [ $(( NOW - said_at )) -ge 60 ]; then
      [ -n "$said" ] || echo "[test-queue] $DESC waits for its turn: the machine runs one budget of $BUDGET workers for all checkouts. If you cannot wait in the foreground, run it in the background. The queue: bash scripts/test-queue.sh" >&2
      age "$start"
      echo "[test-queue] waiting $AGE, $(( BUDGET - RESERVED )) of $BUDGET workers free, ahead:" >&2
      [ ${#ahead[@]} = 0 ] || printf '  %s\n' "${ahead[@]}" >&2
      [ "$BACKFILL" != can ] || echo "  it starts beside the budget once the machine is idle; not yet: $WHY" >&2
      said=$key; said_at=$NOW
    fi
    sleep "$POLL"
  done
  exit 1
}

status() {
  local x load1
  local -a lines=()
  lock || die "the queue's lock has been held for 30 s"
  reap
  tick
  RESERVED=0 FILLED=0 FILLED_RUNS=0
  for x in "$Q"/t-*; do
    [ -e "$x" ] || continue
    load "$x"
    if [ "$STATE" = running ]; then
      count_running
      lines+=("running $DESC — for $AGE")
    else
      age "$SINCE"
      lines+=("waiting $DESC — for $AGE")
    fi
  done
  unlock
  memory
  read -r load1 _ 2>/dev/null <"$PROC/loadavg" || load1='?'
  echo "[test-queue] $RESERVED of $BUDGET workers in use, and $FILLED beside the budget (up to $SLACK while the machine is idle); ${#lines[@]} run(s) in the queue ($Q)"
  echo "[test-queue] the machine: load $load1 on $NCPU CPUs, $((MEM_AVAIL / 1024)) of $((MEM_TOTAL / 1024)) GiB of memory available"
  [ ${#lines[@]} = 0 ] || printf '  %s\n' "${lines[@]}"
}

case "${1:-status}" in
  hold) shift; hold "$@" ;;
  wait) shift; wait_turn "$@" ;;
  status) status ;;
  limits) echo "$BUDGET $NARROWED" ;;
  *) die "unknown command '$1' — see the header of $0" ;;
# On the line of `esac`, so read with it: a run's processes live as long as the run, and a copy of this file edited
# in place under them would have them read on from where they stopped, in the middle of another text.
esac; exit
